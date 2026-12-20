'use client'

import { type Ref, useEffect, useImperativeHandle, useMemo, useState } from 'react'
import { Download, Plus, Settings } from 'lucide-react'
import { apiErrorMessage } from '@/core/api-error'
import AccessibleModal from '@/components/AccessibleModal'
import { getStudentInitials } from '@/core/profile-photo'
import ComponentSettings, { type Component } from './ComponentSettings'
import styles from './assessment.module.css'

export type AssessmentGuard = { leave: (next: () => void) => void }
type Student = { id: string; full_name: string; department: string; register_number?: string; cap_application_number?: string; photoUrl?: string }
function register(student: Student) {
  return student.register_number || (student.cap_application_number ? 'CAP ' + student.cap_application_number : '—')
}
function Profile({ student }: { student: Student }) {
  const [failed, setFailed] = useState(false)
  return <span className={styles.avatar}>{student.photoUrl && !failed
    ? <img src={student.photoUrl} alt="" loading="lazy" onError={() => setFailed(true)} />
    : getStudentInitials(student.full_name)}</span>
}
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
  const rows = [['Course', 'Student ID', 'Register number / CAP', 'Student name', 'Department', 'Selected components', 'Internal mark / 50'],
    ...results.map(r => [code, r.student.id, register(r.student), r.student.full_name, r.student.department,
      r.components.join(' • '), r.final.toFixed(2)])]
  const csv = rows.map(row => row.map(quote).join(',')).join('\r\n')
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }))
  link.download = code + '-internal-marks.csv'
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}

export default function AssessmentPanel({ course, delivery, code, title, settings, onSettings, ref }: {
  course: string; delivery: string; code: string; title: string; ref: Ref<AssessmentGuard>
  settings: boolean; onSettings: (open: boolean) => void
}) {
  const [book, setBook] = useState<Book>()
  const [components, setComponents] = useState<Component[]>([])
  const [pending, setPending] = useState<(() => void) | null>(null)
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
        setComponents(data.components)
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

  const saved = useMemo(() => new Map(book?.marks.map(m => [m.student_id + '/' + m.component_id, m.marks_obtained])), [book])
  const componentIds = new Set(components.map(c => c.id))
  const removed = book?.components.filter(c => !componentIds.has(c.id)) ?? []
  const dirty = !!book && (Object.keys(changes).length > 0 || JSON.stringify(components) !== JSON.stringify(book.components))
  useImperativeHandle(ref, () => ({
    leave(next) {
      if (busy && book) return
      if (dirty) setPending(() => next)
      else next()
    },
  }))
  useEffect(() => {
    if (!dirty) return
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = true }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  function go(next: number) {
    setStep(next)
    setError('')
    setNotice('')
    setResults(undefined)
  }
  function valueAt(key: string) {
    return changes[key] ?? String(saved.get(key) ?? '')
  }
  function invalid(value: string, maximum: number) {
    return value !== '' && (!/^(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(value) || Number(value) > maximum)
  }
  function save(next?: () => void) {
    if (!book) return
    setPending(null)
    const marks = []
    const updated: Mark[] = []
    for (const s of book.students) {
      for (const c of components) {
        const key = s.id + '/' + c.id
        const value = valueAt(key)
        if (invalid(value, c.maximum_marks)) {
          setError('Check ' + c.name + ' for ' + s.full_name + '. Enter 0 to ' + c.maximum_marks + ' with up to two decimal places.')
          return
        }
        const ids = { student_id: s.id, component_id: c.id }
        if (key in changes) marks.push({ ...ids, marks_obtained: value === '' ? null : Number(value) })
        if (value !== '') updated.push({ ...ids, marks_obtained: Number(value) })
      }
    }
    submit<{ revisions: Record<string, number> }>('Saving all changes…', {
      action: 'batch', marks, components: [
        ...components.map(c => ({ ...c, deleted: false })),
        ...removed.map(({ id, revision }) => ({ id, revision, deleted: true })),
      ],
    }, data => {
      const committed = components.map(c => ({ ...c, revision: data.revisions[c.id] }))
      setBook({ ...book, components: committed, marks: updated })
      setComponents(committed)
      setChanges({})
      setNotice('All changes saved.')
      next?.()
    })
  }

  return <section className={styles.panel} aria-label="Internal assessment">
    <div className={styles.row}>
      <div><h3>{code} · {title}</h3>{book && <p>{book.students.length} students · {components.length} components</p>}</div>
      <button disabled={!book || !!busy} onClick={() => onSettings(true)}><Settings size={16} /> Components</button>
    </div>
    {settings && book && <ComponentSettings code={code} components={components} onClose={() => onSettings(false)}
      onApply={next => {
        setComponents(next)
        setChanges(Object.fromEntries(Object.entries(changes).filter(([k]) => next.some(c => c.id === k.split('/')[1]))))
        setGroups([emptyGroup()])
        onSettings(false)
        go(1)
      }} />}
    {pending && <AccessibleModal className={styles.overlay} label="Unsaved changes" onClose={() => setPending(null)}>
      <div className={styles.dialog}>
        <h3>Unsaved changes in {code}</h3>
        <p>Save your component and mark edits before leaving this paper?</p>
        <div className={styles.row}>
          <button onClick={() => setPending(null)}>Stay</button>
          <button onClick={() => { setPending(null); pending() }}>Discard and leave</button>
          <button className={styles.primary} onClick={() => save(pending)}>Save and leave</button>
        </div>
      </div>
    </AccessibleModal>}
    {(busy || notice) && <p role="status">{busy || notice}</p>}
    {error && <p role="alert">{error}</p>}
    {book && <fieldset disabled={!!busy}>
      <div className={styles.row}>
        <button aria-pressed={step === 1} onClick={() => go(1)}>1 · Marks</button>
        <button aria-pressed={step === 2} disabled={dirty || !components.length || !book.students.length}
          onClick={() => go(2)}>2 · Selection rules</button>
        <span aria-current={step === 3 ? 'step' : undefined}>3 · Final sheet</span>
      </div>
      {step === 1 && <>
        <div className={styles.row}>
          <p>{dirty ? 'Unsaved changes' : 'Blank means unmarked. Enter 0 for a zero score.'}</p>
          {dirty && <button onClick={() => { setComponents(book.components); setChanges({}); go(1) }}>Discard edits</button>}
          <button className={styles.primary} disabled={!dirty} onClick={() => save()}>Save all changes</button>
        </div>
        {!!removed.length && <p role="alert">Saving deletes these components and all their marks: {removed.map(c => c.name).join(', ')}</p>}
        {!components.length && <p>Open Components to add the first assessment column.</p>}
        {!book.students.length && <p>No students are enrolled for this paper.</p>}
        <div className={styles.scroll}><table className={styles.grid}>
          <thead><tr><th scope="col">Profile</th><th scope="col">Name</th><th scope="col">Register number</th>
            {components.map(c => <th scope="col" key={c.id}>{c.name}<small>{c.type} · / {c.maximum_marks}</small></th>)}
          </tr></thead>
          <tbody>{book.students.map(s => <tr key={s.id}>
            <td><Profile student={s} /></td><td>{s.full_name}</td><td>{register(s)}</td>
            {components.map(c => {
              const key = s.id + '/' + c.id
              const value = valueAt(key)
              return <td key={c.id}><input inputMode="decimal" aria-label={c.name + ' for ' + s.full_name}
                data-edited={key in changes} aria-invalid={invalid(value, c.maximum_marks)}
                placeholder="—" value={value} onChange={e => {
                  const text = e.target.value
                  setChanges(previous => {
                    const next = { ...previous, [key]: text }
                    if (text === String(saved.get(key) ?? '')) delete next[key]
                    return next
                  })
                  setNotice('')
                  setError('')
                }} /></td>
            })}
          </tr>)}</tbody>
        </table></div>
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
          <tbody>{results.map(r => <tr key={r.student.id}><td>{r.student.full_name}<small>{r.student.department} · {register(r.student)}</small></td>
            <td>{r.components.join(', ')}</td><td><strong>{r.final.toFixed(2)}</strong></td></tr>)}</tbody>
        </table></div>
      </>}
    </fieldset>}
  </section>
}
