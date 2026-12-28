'use client'

export default function TimetableExportModal({
  styles,
  exportType,
  semester,
  academicYear,
  departments,
  exportTargetDept,
  setExportTargetDept,
  onClose,
  onConfirm,
}: {
  styles: Record<string, string>
  exportType: 'excel' | 'pdf'
  semester: number
  academicYear: number
  departments: Array<{ id: string; name: string; code?: string }>
  exportTargetDept: string
  setExportTargetDept: (deptId: string) => void
  onClose: () => void
  onConfirm: () => void
}) {
  return (
    <div className={styles.modalOverlay}>
      <div className={styles.modal}>
        <h3 className={styles.modalTitle}>
          {exportType === 'excel' ? 'Export Excel (.xlsx)' : 'Export PDF'}
        </h3>
        <p className={styles.modalSubtitle}>
          Select which department schedule you want to export for Semester {semester} ({academicYear}):
        </p>

        <div className={styles.fieldGroup} style={{ marginTop: '1.25rem' }}>
          <label className={styles.label}>Select Export Scope</label>
          <select
            className={styles.select}
            style={{ width: '100%' }}
            value={exportTargetDept}
            onChange={(e) => setExportTargetDept(e.target.value)}
          >
            <option value="all">All Departments (Entire Campus)</option>
            {departments.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name} ({d.code || d.name})
              </option>
            ))}
          </select>
        </div>

        <div style={{ marginTop: '1.5rem', display: 'flex', justifyContent: 'flex-end', gap: '0.75rem' }}>
          <button
            type="button"
            className={styles.modalCancelBtn}
            style={{
              background: 'transparent',
              border: '1px solid var(--portal-strong-border,#cbd5e1)',
              padding: '0.5rem 1rem',
              borderRadius: '0.375rem',
              fontWeight: 600,
              fontSize: '0.85rem',
              cursor: 'pointer',
            }}
            onClick={onClose}
          >
            Cancel
          </button>
          <button
            type="button"
            style={{
              background: exportType === 'excel' ? '#166534' : '#dc2626',
              color: '#ffffff',
              border: 'none',
              padding: '0.5rem 1.25rem',
              borderRadius: '0.375rem',
              fontWeight: 600,
              fontSize: '0.85rem',
              cursor: 'pointer',
            }}
            onClick={onConfirm}
          >
            {exportType === 'excel' ? 'Download Excel →' : 'Print / Export PDF →'}
          </button>
        </div>
      </div>
    </div>
  )
}
