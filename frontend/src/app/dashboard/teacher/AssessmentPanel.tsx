'use client'

import { useEffect, useState } from 'react'
import { ClipboardList, Download, Plus } from 'lucide-react'
import { apiErrorMessage } from '@/core/api-error'
import styles from './assessment.module.css'

type Student = { id: string; full_name: string; department: string }
type Component = { id: string; name: string; type: string; maximum_marks: number }
type Mark = { student_id: string; component_id: string; marks_obtained: number }
type Book = { components: Component[]; students: Student[]; marks: Mark[] }
type Group = { mode: 'best' | 'mandatory' | 'alternative'; ids: string[]; count: number }
type Result = { student: Student; components: string[]; final: number }
const emptyGroup = (): Group => ({ mode: 'best', count: 1, ids: [] })

function download(code: string, results: Result[]) {
  const quote = (value: string) => {
    const safe = /^\s*[=+@-]/.test(value) ? "'" + value : value
    return '"' + safe.replaceAll('"', '""') + '"'
  }
  const rows = [['Course', 'Student ID', 'Student name', 'Department', 'Selected components', 'Internal mark / 50'],
    ...results.map(r => [code, r.student.id, r.student.full_name, r.student.department,
      r.components.join(' • '), r.final.toFixed(2)])]
  const csv = rows.map(row => row.map(quote).join(',')).join('\r\n')
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }))
  link.download = code + '-internal-marks.csv'
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}

export default function AssessmentPanel({ course, delivery, code, title, onClose }: {
  course: string; delivery: string; code: string; title: string; onClose: () => void
}) {
  const [book, setBook] = useState<Book>()
  const [current, setCurrent] = useState('')
  const [changes, setChanges] = useState<Record<string, string>>({})
  const [groups, setGroups] = useState<Group[]>([emptyGroup()])
  const [results, setResults] = useState<Result[]>()
  const [busy, setBusy] = useState('Loading marks…')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [step, setStep] = useState(1)
  const endpoint = '/api/assessments/' + course + '/' + delivery

  useEffect(() => {
    const controller = new AbortController()
    async function load() {
      try {
        const response = await fetch(endpoint, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'load' }), signal: controller.signal,
        })
        const data = await response.json()
        if (!response.ok) throw new Error(apiErrorMessage(data, 'Unable to load marks.', response.status))
        setBook(data)
        setCurrent(data.components[0]?.id ?? '')
      } catch (err) {
        if (!controller.signal.aborted) setError(err instanceof Error ? err.message : 'Unable to load marks.')
      } finally {
        if (!controller.signal.aborted) setBusy('')
      }
    }
    void load()
    return () => controller.abort()
  }, [endpoint])

  async function submit<T>(label: string, payload: object, done: (data: T) => void) {
    setBusy(label)
    setError('')
    setNotice('')
    try {
      const response = await fetch(endpoint, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
      })
      const data = await response.json()
      if (!response.ok) {
        setError(response.status === 502 ? 'AI selection failed validation or was unavailable. No sheet generated. Try again.'
          : response.status === 503 ? 'Assessment service unavailable. Ask the administrator to check AI configuration.'
          : apiErrorMessage(data, 'Could not complete this request. Please retry.', response.status))
        return
      }
      done(data)
    } catch {
      setError('Connection interrupted. Check your connection and retry.')
    } finally {
      setBusy('')
    }
  }

  const component = book?.components.find(c => c.id === current)
  const saved = new Map(book?.marks.filter(m => m.component_id === current).map(m => [m.student_id, m.marks_obtained]))
  const dirty = Object.keys(changes).length > 0
  function go(next: number) {
    setStep(next)
    setError('')
    setNotice('')
    setResults(undefined)
  }

  return <section className={styles.panel} aria-label="Internal assessment">
    <div className={styles.row}>
      <h3><ClipboardList size={19} /> {code} · {title}</h3>
      <button type="button" disabled={(!!book && !!busy) || dirty} onClick={onClose}>Back to papers</button>
    </div>
    {book && <fieldset disabled={!!busy}>
      <div className={styles.row}>
        <button aria-pressed={step === 1} onClick={() => go(1)}>1 · Components &amp; marks</button>
        <button aria-pressed={step === 2} disabled={dirty || !component || !book.students.length}
          onClick={() => go(2)}>2 · Selection rules</button>
        <span aria-current={step === 3 ? 'step' : undefined}>3 · Final sheet</span>
      </div>
      {step === 1 && <>
        <form className={styles.row} onSubmit={event => {
          event.preventDefault()
          const form = event.currentTarget
          const fields = new FormData(form)
          submit<{ component: Component }>('Adding component…', {
            action: 'create', name: fields.get('name'), type: fields.get('type'), maximum_marks: Number(fields.get('max')),
          }, ({ component }) => {
            setBook({ ...book, components: [...book.components, component] })
            setCurrent(component.id)
            form.reset()
          })
        }}>
          <label>Component name<input name="name" required maxLength={100} placeholder="Exam 1" /></label>
          <label>Type<input name="type" list="assessment-types" required maxLength={60} placeholder="Choose or enter type" /></label>
          <datalist id="assessment-types">{['Exam', 'Assignment', 'Seminar', 'Viva', 'Debate'].map(t => <option key={t}>{t}</option>)}</datalist>
          <label>Maximum<input name="max" type="number" required min="0.01" max="999999.99" step="0.01" /></label>
          <button disabled={dirty}><Plus size={16} /> Add component</button>
        </form>
        {component && <>
          <label>Enter marks for<select disabled={dirty} value={current} onChange={e => {
            setCurrent(e.target.value)
            setNotice('')
          }}>{book.components.map(c => <option key={c.id} value={c.id}>{c.name} · {c.type} / {c.maximum_marks}</option>)}</select></label>
          <p>{saved.size} of {book.students.length} saved. A blank means unmarked. Enter 0 for a zero score.</p>
          <form onSubmit={event => {
            event.preventDefault()
            const marks = Object.entries(changes).map(([student_id, value]) => ({
              student_id, marks_obtained: Number(value), component_id: current,
            }))
            submit('Saving marks…', { action: 'save', component_id: current,
              marks: marks.map(({ student_id, marks_obtained }) => ({ student_id, marks_obtained })) }, () => {
              setBook({ ...book, marks: [...book.marks.filter(m => m.component_id !== current || !(m.student_id in changes)), ...marks] })
              setChanges({})
              setNotice('Marks saved for ' + component.name + '.')
            })
          }}>
            <div className={styles.scroll}><table>
              <thead><tr><th>Student</th><th>Department</th><th>Mark / {component.maximum_marks}</th></tr></thead>
              <tbody>{book.students.map(s => <tr key={s.id}>
                <td>{s.full_name}<small>{s.id}</small></td><td>{s.department}</td>
                <td><input type="number" min="0" step="0.01" max={component.maximum_marks} aria-label={'Mark for ' + s.full_name}
                  required={s.id in changes} value={changes[s.id] ?? saved.get(s.id) ?? ''}
                  onChange={e => {
                    const next = { ...changes, [s.id]: e.target.value }
                    if (e.target.value === String(saved.get(s.id) ?? '')) delete next[s.id]
                    setChanges(next)
                    setNotice('')
                  }} /></td>
              </tr>)}</tbody>
            </table></div>
            <div className={styles.row}>
              <button className={styles.primary} disabled={!dirty}>Save marks</button>
              {dirty && <button type="button" onClick={() => setChanges({})}>Discard edits</button>}
              <button type="button" disabled={dirty || !book.students.length} onClick={() => go(2)}>Choose selection rules →</button>
            </div>
          </form>
        </>}
      </>}
      {step === 2 && <form onSubmit={event => {
        event.preventDefault()
        submit<{ results: Result[] }>('Checking selections and calculating…', { action: 'generate', groups },
          data => { setResults(data.results); setStep(3) })
      }}>
        <p>Combine groups to build the sheet. Best scores use percentages. Earlier choices in each group win ties.
          Unchecked components are excluded. Rules are temporary.</p>
        {groups.map((g, index) => {
          const update = (patch: Partial<Group>) => {
            const next = { ...g, ...patch }
            if (next.mode === 'mandatory') next.count = next.ids.length
            if (next.mode === 'alternative') next.count = 1
            setGroups(groups.map((item, i) => i === index ? next : item))
          }
          return <div className={styles.group} key={index}>
            <div className={styles.row}>
              <label>Group {index + 1} · What counts?
                <select value={g.mode} onChange={e => update({ mode: e.target.value as Group['mode'], count: 1 })}>
                  <option value="best">Best N scores</option><option value="mandatory">All mandatory</option>
                  <option value="alternative">One best alternative</option>
                </select>
              </label>
              {g.mode === 'best' && <label>How many?<input type="number" required min={1} max={g.ids.length || 1}
                value={g.count || ''} onChange={e => update({ count: Number(e.target.value) })} /></label>}
              {groups.length > 1 && <button type="button" onClick={() => setGroups(groups.filter(item => item !== g))}>Remove group</button>}
            </div>
            <p>Which components? {g.mode === 'alternative' && 'Choose at least two.'}</p>
            <div className={styles.row}>{book.components.map(c =>
              <label key={c.id} className={styles.choice}>
                <input type="checkbox" checked={g.ids.includes(c.id)}
                  disabled={groups.some(other => other !== g && other.ids.includes(c.id))}
                  onChange={e => update({ ids: e.target.checked ? [...g.ids, c.id] : g.ids.filter(id => id !== c.id) })} />
                {g.ids.includes(c.id) && (g.ids.indexOf(c.id) + 1) + '. '}{c.name} / {c.maximum_marks}
              </label>)}</div>
          </div>
        })}
        <div className={styles.row}>
          <button type="button" onClick={() => setGroups([...groups, emptyGroup()])}><Plus size={16} /> Add group</button>
          <button className={styles.primary} disabled={groups.some(g => g.ids.length < (g.mode === 'alternative' ? 2 : 1))}>
            Generate marks out of 50</button>
        </div>
      </form>}
      {results && <>
        <div className={styles.row}><strong>{code} · {results.length} students</strong>
          <button className={styles.primary} onClick={() => download(code, results)}><Download size={16} /> Download CSV</button></div>
        <div className={styles.scroll}><table>
          <thead><tr><th>Student</th><th>Selected components</th><th>Mark / 50</th></tr></thead>
          <tbody>{results.map(r => <tr key={r.student.id}><td>{r.student.full_name}<small>{r.student.department} · {r.student.id}</small></td>
            <td>{r.components.join(', ')}</td><td><strong>{r.final.toFixed(2)}</strong></td></tr>)}</tbody>
        </table></div>
      </>}
    </fieldset>}
    {(busy || notice) && <p role="status">{busy || notice}</p>}
    {error && <p role="alert">{error}</p>}
  </section>
}
