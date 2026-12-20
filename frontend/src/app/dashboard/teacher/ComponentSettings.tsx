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

export default function ComponentSettings({ code, components, busy, onApply, onClose }: {
  code: string
  components: Component[]
  busy: boolean
  onApply: (next: Component[], fail: (message: string) => void) => void
  onClose: () => void
}) {
  const [rows, setRows] = useState(() => components.map(c => ({ ...c, maximum_marks: String(c.maximum_marks) })))
  const [error, setError] = useState('')
  const [deleting, setDeleting] = useState('')
  const [confirmClose, setConfirmClose] = useState(false)
  const dirty = JSON.stringify(rows) !== JSON.stringify(components.map(c => ({ ...c, maximum_marks: String(c.maximum_marks) })))
  function close() {
    if (dirty) setConfirmClose(true)
    else onClose()
  }
  function remove(id: string) {
    setRows(rows.filter(c => c.id !== id))
    setDeleting('')
    setError('')
  }
  function add() {
    const id = crypto.randomUUID()
    setRows([...rows, { id, name: '', type: '', maximum_marks: '', revision: null }])
    setError('')
    requestAnimationFrame(() => document.getElementById('component-' + id)?.focus())
  }
  function edit(id: string, field: 'name' | 'type' | 'maximum_marks', value: string) {
    setRows(rows.map(c => c.id === id ? { ...c, [field]: value } : c))
    setError('')
  }
  return <AccessibleModal className={styles.overlay} label="Manage components" busy={busy} onClose={close}>
    <form className={styles.dialog} inert={busy} onSubmit={event => {
      event.preventDefault()
      if (confirmClose || deleting) return
      const next = rows.map(c => ({ ...c, name: c.name.trim(), type: c.type.trim(), maximum_marks: Number(c.maximum_marks) }))
      const duplicate = next.find((c, i) => next.some((other, j) => j < i && c.name.toLowerCase() === other.name.toLowerCase()))
      const blank = next.find(c => !c.name || !c.type)
      if (blank || duplicate) {
        setError(blank ? 'Enter a name and type for every component.' : '“' + duplicate?.name + '” is already used. Give each column a unique name.')
        document.getElementById('component-' + (blank || duplicate)?.id)?.focus()
        return
      }
      setError('')
      onApply(next, setError)
    }}>
      <div className={styles.row}>
        <h3>{code} · Manage components</h3>
        <button type="button" aria-label="Close settings" onClick={close}><X size={18} /></button>
      </div>
      <p>Apply changes to save components immediately. Student marks are saved separately.</p>
      <datalist id="assessment-types">
        {['Exam', 'Assignment', 'Seminar', 'Viva', 'Debate'].map(t => <option key={t} value={t} />)}
      </datalist>
      {!rows.length && <div className={styles.empty}>
        <h4>No components</h4>
        <p>Add an exam, assignment or another activity. You can set a different maximum for each one.</p>
      </div>}
      {rows.map((c, index) => <section className={styles.componentCard} key={c.id}>
        <div className={styles.row}>
          <strong>{index + 1} · {c.name || 'New component'}</strong>
          <button type="button" aria-label={'Delete ' + (c.name || 'new component')}
            onClick={() => c.revision !== null ? setDeleting(c.id) : remove(c.id)}><Trash2 size={16} /> Delete</button>
        </div>
        {deleting === c.id && <div className={styles.warning}>
          <span>Applying changes will permanently delete {c.name}, its saved marks and any unsaved edits in this column.</span>
          <button type="button" onClick={() => setDeleting('')}>Keep component</button>
          <button type="button" onClick={() => remove(c.id)}>Remove component</button>
        </div>}
        <div className={styles.fields}>
          <label>Component name<input id={'component-' + c.id} required maxLength={100} value={c.name} placeholder="Exam 1"
            onChange={e => edit(c.id, 'name', e.target.value)} /></label>
          <label>Type<input required maxLength={60} value={c.type} list="assessment-types" placeholder="Choose or enter"
            onChange={e => edit(c.id, 'type', e.target.value)} /></label>
          <label>Maximum<input inputMode="numeric" required pattern="[1-9][0-9]{0,5}" title="Enter a positive whole number up to 999999" value={c.maximum_marks}
            onChange={e => { if (/^\d{0,6}$/.test(e.target.value)) edit(c.id, 'maximum_marks', e.target.value) }} /></label>
        </div>
      </section>)}
      <button type="button" onClick={add}><Plus size={16} /> Add component</button>
      <div className={styles.dialogFooter}>
        {error && <div className={styles.message} role="alert">{error}</div>}
        {confirmClose ? <div className={styles.warning}>
          <strong>Discard unapplied component edits?</strong>
          <button type="button" onClick={() => setConfirmClose(false)}>Keep editing</button>
          <button type="button" onClick={onClose}>Discard</button>
        </div> : <div className={styles.row}>
          <button type="button" onClick={close}>Cancel</button>
          <button disabled={busy || !!deleting || !dirty} className={styles.primary}>{busy ? 'Saving components…' : 'Apply changes'}</button>
        </div>}
      </div>
    </form>
  </AccessibleModal>
}
