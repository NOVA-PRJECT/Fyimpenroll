"""Check the deployed solver's JSON interface with synthetic course data."""
import json
from pathlib import Path
import re
import subprocess
import sys
import unittest

import ortools


SOLVER = Path(__file__).resolve().parents[1] / "backend/src/modules/timetable/solver/ortools_solver.py"
REQUIREMENTS = Path(__file__).resolve().parents[1] / "requirements.txt"


def log_runtime_versions():
    expected = None
    if REQUIREMENTS.exists():
        match = re.search(r"^ortools==([^\s]+)", REQUIREMENTS.read_text(encoding="utf-8"), re.MULTILINE)
        if match:
            expected = match.group(1)
    actual = ortools.__version__
    print(f"solver_smoke: Python {sys.version.split()[0]}, ortools {actual} (requirements.txt: {expected or 'unspecified'})")
    if expected and actual != expected:
        print(f"WARNING: local ortools {actual} differs from pinned {expected}; verify final results in pinned CI env.")


def solve(rules):
    shared = {"teacherId": "T", "studentIds": ["S"]}
    payload = {
        "courses": [
            {**shared, "courseId": "alpha", "theoryHours": 2, "practicalHours": 2},
            {**shared, "courseId": "beta", "theoryHours": 1, "practicalHours": 0},
        ],
        "rules": rules,
        "teacher_reservations": [{"teacherId": "T", "day": 1, "period": 1}],
        "config": {"num_workers": 1, "max_time_in_seconds": 5},
    }
    result = subprocess.run(
        [sys.executable, str(SOLVER)], input=json.dumps(payload),
        text=True, capture_output=True, check=True, timeout=30,
    )
    return json.loads(result.stdout)


class SolverSmoke(unittest.TestCase):
    def test_shared_teacher_and_lab(self):
        result = solve([])
        self.assertIn(result["status"], ("FEASIBLE", "OPTIMAL"))
        rows = result["assignments"]
        self.assertCountEqual([r["courseId"] for r in rows], ["alpha"] * 4 + ["beta"])
        slots = {(r["day"], r["period"]) for r in rows}
        self.assertEqual(len(slots), 5)
        self.assertNotIn((1, 1), slots)
        labs = sorted((r["day"], r["period"]) for r in rows if r["isLabBlock"])
        self.assertEqual(len(labs), 2)
        self.assertEqual(labs[1], (labs[0][0], labs[0][1] + 1))

    def test_insufficient_capacity(self):
        result = solve([{"kind": "CAMPUS_TIME_LIMIT", "parameters": {"days": [1], "periods": [2]}}])
        self.assertEqual(result["status"], "INFEASIBLE")
        self.assertEqual(result["assignments"], [])


if __name__ == "__main__":
    log_runtime_versions()
    unittest.main()
