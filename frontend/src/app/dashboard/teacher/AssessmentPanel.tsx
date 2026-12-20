'use client'

import { type Ref, useEffect, useImperativeHandle, useMemo, useState } from 'react'
import { AlertCircle, CheckCircle2, Download, LoaderCircle, Plus, RefreshCw, Save, Search, Settings, TableProperties, Users } from 'lucide-react'
import { apiErrorMessage } from '@/core/api-error'
import AccessibleModal from '@/components/AccessibleModal'
import { getStudentInitials } from '@/core/profile-photo'
import ComponentSettings, { type Component } from './ComponentSettings'
import styles from './assessment.module.css'

export type AssessmentGuard = { leave: (next: () => void) => void }
type Student = { id: string; full_name: string; department: string; cap_application_number: string; photoUrl?: string }
function register(student: Student) {
  return student.cap_application_number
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
  const rows = [['Course', 'Student ID', 'Register number', 'Student name', 'Department', 'Selected components', 'Internal mark / 50'],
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
  const [reload, setReload] = useState(0)
  const [query, setQuery] = useState('')
  const [missingFilter, setMissingFilter] = useState<'all' | 'selected' | null>(null)
  const endpoint = '/api/assessments/' + course + '/' + delivery

  useEffect(() => {
    const controller = new AbortController()
    async function load() {
      try {
        const response = await fetch(endpoint, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'load' }), signal: controller.signal,
        })
        const data = await response.json().catch(() => null)
        if (!response.ok) throw new Error(apiErrorMessage(data, 'Unable to load marks.', response.status))
        if (!Array.isArray(data?.components) || !Array.isArray(data.students) || !Array.isArray(data.marks)) {
          throw new Error('The mark book did not load completely. Try again.')
        }
        setBook(data)
        setComponents(data.components)
      } catch (err) {
        if (!controller.signal.aborted) setError(err instanceof Error && !(err instanceof TypeError) ? err.message : 'Could not reach the mark book. Check your connection and try again.')
      } finally {
        if (!controller.signal.aborted) setBusy('')
      }
    }
    void load()
    return () => controller.abort()
  }, [endpoint, reload])

  function retryLoad() {
    setError('')
    setNotice('')
    setBusy('Loading marks…')
    setReload(n => n + 1)
  }

  async function submit<T>(label: string, payload: object, done: (data: T) => void) {
    setBusy(label)
    setError('')
    setNotice('')
    try {
      const response = await fetch(endpoint, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
      })
      const data = await response.json().catch(() => null)
      const generating = 'groups' in payload
      if (!response.ok || !data) {
        setError(response.status === 413 ? 'This batch is too large. Save fewer edits at a time.'
          : generating && response.status === 502 ? 'AI selection failed validation or was unavailable. No sheet generated. Try again.'
          : generating && response.status === 503 ? 'Assessment service unavailable. Ask the administrator to check AI configuration.'
          : apiErrorMessage(data, generating ? 'Could not generate the sheet. Your selection rules are still here. Try again.'
            : 'Could not save changes. Your edits are still here. Try saving again.', response.status))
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
  const students = book?.students ?? []
  const search = query.trim().toLowerCase()
  const selectedIds = groups.flatMap(g => g.ids)
  const incomplete = useMemo(() => new Map(components.map(c => [c.id,
    book?.students.filter(s => !saved.has(s.id + '/' + c.id)).length ?? 0])), [book, components, saved])
  const columns = missingFilter === 'selected'
    ? components.filter(c => selectedIds.includes(c.id) && incomplete.get(c.id))
    : components
  // Keep rows in place during entry, even after the last empty cell is filled.
  const visible = students.filter(s =>
    (!search || (s.full_name + ' ' + register(s)).toLowerCase().includes(search)) &&
    (!missingFilter || columns.some(c => !saved.has(s.id + '/' + c.id))))
  const missing = selectedIds.reduce((sum, id) => sum + (incomplete.get(id) ?? 0), 0)
  const invalidGroups = groups.some(g => g.ids.length < (g.mode === 'alternative' ? 2 : 1) ||
    g.count < 1 || g.count > g.ids.length || !Number.isInteger(g.count))
  const editedCount = Object.keys(changes).length
  function resetFilter() {
    setQuery('')
    setMissingFilter(null)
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
          resetFilter()
          requestAnimationFrame(() => document.getElementById('mark-' + key)?.focus())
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
      resetFilter()
      next?.()
    })
  }

  return <section className={styles.panel} aria-label="Internal assessment">
    <div className={styles.row}>
      <div className={styles.title}><small>{code}</small><h3>{title}</h3>
        {book && <p>{students.length} {students.length === 1 ? 'student' : 'students'} · {components.length} {components.length === 1 ? 'component' : 'components'}</p>}
      </div>
      <button className={styles.settingsButton} disabled={!book || !!busy} onClick={() => onSettings(true)}><Settings size={16} /> Components</button>
    </div>
    {settings && book && <ComponentSettings code={code} components={components} onClose={() => onSettings(false)}
      onApply={next => {
        if (JSON.stringify(next) === JSON.stringify(components)) return onSettings(false)
        resetFilter()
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
    {(busy || notice) && <div role="status" className={busy ? styles.loading : styles.success}>
      {busy ? <LoaderCircle size={18} /> : <CheckCircle2 size={18} />}{busy || notice}
    </div>}
    {error && <div role="alert" className={styles.message}>
      <AlertCircle size={18} /><span>{error}</span>
      {!book && <button onClick={retryLoad}><RefreshCw size={15} /> Retry</button>}
    </div>}
    {book && <fieldset disabled={!!busy}>
      <div className={styles.steps}>
        <button aria-pressed={step === 1} onClick={() => go(1)}>1 · Marks</button>
        <button aria-pressed={step === 2} disabled={dirty || !components.length || !book.students.length}
          onClick={() => go(2)}>2 · Selection rules</button>
        <span aria-current={step === 3 ? 'step' : undefined}>3 · Final sheet</span>
      </div>
      {step === 1 && <>
        {(!!components.length || dirty) && <div className={styles.toolbar}>
          <div className={styles.hint}>
            {dirty ? <><strong>Unsaved changes{editedCount ? ' · ' + editedCount + (editedCount === 1 ? ' mark edited' : ' marks edited') : ''}</strong>
              <small>Save before choosing selection rules.</small></> :
              <span>Leave unmarked scores blank. Enter 0 for a zero score.</span>}
          </div>
          {dirty && <button onClick={() => { setComponents(book.components); setChanges({}); resetFilter(); go(1) }}>Discard edits</button>}
          <button className={styles.primary} disabled={!dirty} onClick={() => save()}><Save size={16} /> Save all changes</button>
        </div>}
        {!!removed.length && <div role="alert" className={styles.message}>Saving will permanently delete these components and their marks: {removed.map(c => c.name).join(', ')}</div>}
        {!components.length && <div className={styles.empty}>
          <TableProperties size={31} /><h4>No components yet</h4>
          <p>Create a column for each exam, assignment or activity you want to assess.</p>
          <button className={styles.primary} onClick={() => onSettings(true)}><Plus size={16} /> Add components</button>
        </div>}
        {!students.length && <div className={styles.empty}>
          <Users size={30} /><h4>No students enrolled</h4>
          <p>Students will appear here when they register for this paper.</p>
          {!dirty && <button onClick={retryLoad}><RefreshCw size={15} /> Refresh students</button>}
        </div>}
        {!!students.length && <>
          <div className={styles.tools}>
            <label className={styles.search}><Search size={17} />
              <input type="search" placeholder="Name or register number" aria-label="Find a student"
                value={query} onChange={e => setQuery(e.target.value)} />
            </label>
            {!!components.length && <button aria-pressed={!!missingFilter} onClick={() => setMissingFilter(missingFilter ? null : 'all')}>
              {missingFilter === 'selected' ? 'Show all components' : 'Missing marks'}
            </button>}
            <small>{visible.length} of {students.length} shown</small>
          </div>
          {!visible.length && <div className={styles.empty}>
            <Search size={24} /><h4>{missingFilter && !search ? 'All marks saved' : 'No matching students'}</h4>
            <button onClick={resetFilter}>Show all students</button>
          </div>}
        </>}
        {!!visible.length && <div className={styles.scroll} tabIndex={0} role="region" aria-label="Student marks"><table className={styles.grid}>
          <thead><tr><th scope="col">Profile</th><th scope="col">Name</th><th scope="col">Register number</th>
            {columns.map(c => <th scope="col" key={c.id}>{c.name}<small>{c.type} · Max {c.maximum_marks}</small></th>)}
          </tr></thead>
          <tbody>{visible.map(s => <tr key={s.id}>
            <td><Profile student={s} /></td><td>{s.full_name}<small className={styles.mobileNumber}>{register(s)}</small></td><td>{register(s)}</td>
            {columns.map(c => {
              const key = s.id + '/' + c.id
              const value = valueAt(key)
              const bad = invalid(value, c.maximum_marks)
              return <td key={c.id}><input id={'mark-' + key} inputMode="decimal" aria-label={c.name + ' for ' + s.full_name}
                data-edited={key in changes} aria-invalid={bad} aria-describedby={bad ? 'invalid-' + key : undefined}
                placeholder="—" value={value} onChange={e => {
                  const text = e.target.value
                  setChanges(previous => {
                    const next = { ...previous, [key]: text }
                    if (text === String(saved.get(key) ?? '')) delete next[key]
                    return next
                  })
                  setNotice('')
                  setError('')
                }} />{bad && <small className={styles.invalid} id={'invalid-' + key}>0–{c.maximum_marks}, up to 2 decimals</small>}</td>
            })}
          </tr>)}</tbody>
        </table></div>}
      </>}
      {step === 2 && <form onSubmit={event => {
        event.preventDefault()
        submit<{ results: Result[] }>('Checking selections and calculating…', { action: 'generate', groups },
          data => { setResults(data.results); setStep(3) })
      }}>
        <div className={styles.ruleIntro}>
          <h4>Choose what counts</h4>
          <p>Best scores use percentages. Select components in tie-break order. These rules apply only to this calculation.</p>
        </div>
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
            <p>{g.mode === 'alternative' ? 'Choose at least two. Only the highest score counts.' :
              g.mode === 'mandatory' ? 'Every selected component counts.' : 'Choose the scores to compare.'}</p>
            <div className={styles.choices}>{book.components.map(c => {
              const other = groups.findIndex(group => group !== g && group.ids.includes(c.id))
              const order = g.ids.indexOf(c.id) + 1
              const blanks = incomplete.get(c.id)
              return <label key={c.id} className={styles.choice}>
                <input type="checkbox" checked={g.ids.includes(c.id)}
                  disabled={other >= 0}
                  onChange={e => update({ ids: e.target.checked ? [...g.ids, c.id] : g.ids.filter(id => id !== c.id) })} />
                <span>{c.name} / {c.maximum_marks}
                  <small>{other >= 0 ? 'Used in group ' + (other + 1) : blanks ? blanks + ' unmarked' : c.type}</small>
                </span>
                {order > 0 && <b>{order}</b>}
              </label>
            })}</div>
            {!g.ids.length && <small>Choose at least {g.mode === 'alternative' ? 'two components' : 'one component'}.</small>}
            {g.mode === 'best' && !!g.ids.length && (!Number.isInteger(g.count) || g.count < 1 || g.count > g.ids.length) &&
              <small className={styles.invalid}>Enter a whole number from 1 to {g.ids.length}.</small>}
          </div>
        })}
        {missing > 0 && <div className={styles.warning}>
          <span>{missing} {missing === 1 ? 'mark is' : 'marks are'} missing from the selected components.</span>
          <button type="button" onClick={() => { setQuery(''); setMissingFilter('selected'); go(1) }}>Review missing marks</button>
        </div>}
        <div className={styles.toolbar}>
          <button type="button" disabled={selectedIds.length === components.length || groups.length >= components.length}
            onClick={() => setGroups([...groups, emptyGroup()])}><Plus size={16} /> Add group</button>
          <button className={styles.primary} disabled={invalidGroups || missing > 0}>
            Generate marks out of 50</button>
        </div>
      </form>}
      {results && <>
        <div className={styles.toolbar}><strong>Final marks · {results.length} {results.length === 1 ? 'student' : 'students'}</strong>
          <button className={styles.primary} onClick={() => download(code, results)}><Download size={16} /> Download CSV</button></div>
        <div className={styles.scroll}><table>
          <thead><tr><th>Student</th><th>Selected components</th><th>Mark / 50</th></tr></thead>
          <tbody>{results.map(r => <tr key={r.student.id}><td>{r.student.full_name}<small>{r.student.department} · {register(r.student)}</small></td>
            <td>{r.components.join(', ')}</td><td><strong className={styles.score}>{r.final.toFixed(2)}</strong></td></tr>)}</tbody>
        </table></div>
      </>}
    </fieldset>}
  </section>
}
