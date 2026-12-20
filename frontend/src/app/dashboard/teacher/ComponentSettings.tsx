import { Plus, Trash2, X } from 'lucide-react'
import { useState } from 'react'
import AccessibleModal from '@/components/AccessibleModal'
import styles from './assessment.module.css'

export type Component = {
  id: string
  name: string
  type: string
  maximum_marks: number
  revision: number | null
}

export default function ComponentSettings({ code, components, onApply, onClose }: {
  code: string
  components: Component[]
  onApply: (next: Component[]) => void
  onClose: () => void
}) {
  const [rows, setRows] = useState(() => components.map(c => ({ ...c, maximum_marks: String(c.maximum_marks) })))
  const [error, setError] = useState('')
  function edit(id: string, field: 'name' | 'type' | 'maximum_marks', value: string) {
    setRows(rows.map(c => c.id === id ? { ...c, [field]: value } : c))
    setError('')
  }
  return <AccessibleModal className={styles.overlay} label="Manage components" onClose={onClose}>
    <form className={styles.dialog} onSubmit={event => {
      event.preventDefault()
      const next = rows.map(c => ({ ...c, name: c.name.trim(), type: c.type.trim(), maximum_marks: Number(c.maximum_marks) }))
      if (next.some(c => !c.name || !c.type) || new Set(next.map(c => c.name.toLowerCase())).size !== next.length) {
        setError('Give each component a unique name and a type.')
        return
      }
      onApply(next)
    }}>
      <div className={styles.row}>
        <h3>{code} · Manage components</h3>
        <button type="button" aria-label="Close settings" onClick={onClose}><X size={18} /></button>
      </div>
      <p>Each component becomes a column. Apply your edits here, then save the mark book.</p>
      <datalist id="assessment-types">
        {['Exam', 'Assignment', 'Seminar', 'Viva', 'Debate'].map(t => <option key={t} value={t} />)}
      </datalist>
      {rows.map((c, index) => <section className={styles.componentCard} key={c.id}>
        <div className={styles.row}>
          <strong>{index + 1} · {c.name || 'New component'}</strong>
          <button type="button" aria-label={'Delete ' + (c.name || 'new component')} onClick={() => {
            if (c.revision !== null && !window.confirm('Remove ' + c.name + '? Saving will permanently delete its marks for every student.')) return
            setRows(rows.filter(row => row.id !== c.id))
          }}><Trash2 size={16} /> Delete</button>
        </div>
        <div className={styles.fields}>
          <label>Component name<input required maxLength={100} value={c.name} placeholder="Exam 1"
            onChange={e => edit(c.id, 'name', e.target.value)} /></label>
          <label>Type<input required maxLength={60} value={c.type} list="assessment-types" placeholder="Choose or enter"
            onChange={e => edit(c.id, 'type', e.target.value)} /></label>
          <label>Maximum<input type="number" required min="0.01" max="999999.99" step="0.01" value={c.maximum_marks}
            onChange={e => edit(c.id, 'maximum_marks', e.target.value)} /></label>
        </div>
      </section>)}
      <button type="button" onClick={() => setRows([...rows, {
        id: crypto.randomUUID(), name: '', type: '', maximum_marks: '', revision: null,
      }])}><Plus size={16} /> Add component</button>
      {error && <p role="alert">{error}</p>}
      <div className={styles.row}>
        <button type="button" onClick={onClose}>Cancel</button>
        <button className={styles.primary}>Apply changes</button>
      </div>
    </form>
  </AccessibleModal>
}
