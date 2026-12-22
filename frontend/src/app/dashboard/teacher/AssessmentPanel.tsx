'use client'
import photoStyles from '@/components/profile-photo.module.css'

import { type ReactNode, type Ref, useEffect, useId, useImperativeHandle, useMemo, useRef, useState } from 'react'
import { currentDataScope, dataClient } from '@/core/data-cache'
import { Focus, AlertCircle, CheckCircle2, Download, LoaderCircle, Plus, RefreshCw, Save, Search, Settings, TableProperties, Users } from 'lucide-react'
import { apiErrorMessage } from '@/core/api-error'
import AccessibleModal from '@/components/AccessibleModal'
import { getStudentInitials } from '@/core/profile-photo'
import ComponentSettings, { type Component } from './ComponentSettings'
import styles from './assessment.module.css'

export type AssessmentGuard = { leave: (next: () => void) => void }
type Student = { id: string; full_name: string; department: string; register_number: string; photoUrl?: string }
function register(student: Student) {
  return student.register_number
}
function Profile({ student }: { student: Student }) {
  const [failed, setFailed] = useState(false)
  return <span className={styles.avatar}>{student.photoUrl && !failed
    ? <img className={photoStyles.avatar} src={student.photoUrl} alt="" loading="lazy" onError={() => setFailed(true)} />
    : getStudentInitials(student.full_name)}</span>
}
type Scale = { enabled: boolean; outOf: string }
function ScaleBar({ enabled, locked, children }: { enabled: boolean; locked: boolean; children: ReactNode }) {
  const id = useId()
  const tip = useRef<HTMLSpanElement>(null)
  function hide() {
    tip.current?.hidePopover()
  }
  function show(x: number, y: number) {
    const el = tip.current
    if (!el) return
    // The top layer keeps the hint above sticky headers and inside the focus dialog.
    if (!el.matches(':popover-open')) el.showPopover()
    const left = Math.min(x + 12, window.innerWidth - el.offsetWidth - 8)
    const top = y + 18 + el.offsetHeight > window.innerHeight - 8 ? y - el.offsetHeight - 12 : y + 18
    el.style.left = Math.max(8, left) + 'px'
    el.style.top = Math.max(8, top) + 'px'
  }
  return <div className={styles.scaleBar} data-enabled={enabled} data-locked={locked}
    tabIndex={locked ? 0 : undefined} role="group" aria-label="Mark scaling" aria-describedby={locked ? id : undefined}
    onPointerMove={event => { if (locked && event.pointerType !== 'touch') show(event.clientX, event.clientY) }}
    onPointerLeave={hide} onBlur={hide}
    onFocus={event => {
      if (!locked) return
      const rect = event.currentTarget.getBoundingClientRect()
      show(rect.left, rect.bottom)
    }}
    onKeyDown={event => {
      if (event.key === 'Escape' && tip.current?.matches(':popover-open')) {
        event.preventDefault()
        hide()
      }
    }}>
    {children}
    {locked && <span ref={tip} id={id} role="tooltip" popover="manual" className={styles.scaleTip}>
      This column has unsaved marks. Save or discard your edits to change the scale.
    </span>}
  </div>
}

type Scales = Record<string, Scale>
const validMaximum = (text: string) => /^\d{1,6}$/.test(text) && Number(text) > 0

// Scale once, rounding only to the database's hundredths precision.
function convert(raw: number, outOf: number, maximum: number) {
  return Math.round(raw * maximum * 100 / outOf) / 100
}

function readScales(key: string, components: Component[]): Scales {
  const stored = JSON.parse(localStorage.getItem(key) ?? '{}')
  const scales: Scales = {}
  for (const { id } of components) {
    const scale = stored?.[id]
    if (typeof scale?.enabled === 'boolean' && typeof scale.outOf === 'string' && validMaximum(scale.outOf)) {
      scales[id] = scale
    }
  }
  return scales
}

type Mark = { student_id: string; component_id: string; marks_obtained: number }
type Book = { teacherId: string; aiEnabled: boolean; components: Component[]; students: Student[]; marks: Mark[] }
type Interpretation = { aiExplanation: string; explanation: string[] }
type Sheet = Interpretation & {
  columns: { id: string; name: string }[]
  results: { student: Student; components: string[]; selected: string[]; scores: (number | null)[]; final: number }[]
}

async function download(code: string, { columns, results }: Sheet) {
  const { default: ExcelJS } = await import('exceljs/dist/exceljs.min.js')
  const workbook = new ExcelJS.Workbook()
  const sheet = workbook.addWorksheet('Internal marks', {
    views: [{ state: 'frozen', xSplit: 3, ySplit: 1 }],
    pageSetup: { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, printTitlesRow: '1:1' },
  })
  sheet.columns = [
    { header: 'Sl. No.', width: 10 }, { header: 'Name', width: 34 }, { header: 'Register number', width: 23 },
    ...columns.map(c => ({ header: c.name, width: Math.max(15, Math.min(32, c.name.length + 4)) })),
    { header: 'Total / 50', width: 16 },
  ]
  const header = sheet.getRow(1)
  header.height = 22 * Math.max(2, ...columns.map(c => Math.ceil(c.name.length / 25)))
  header.eachCell(cell => {
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' } }
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF17365D' } }
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }
  })
  const edge = { style: 'medium' as const, color: { argb: 'FF008568' } }
  results.forEach(({ student, selected, scores, final }, index) => {
    const row = sheet.addRow([index + 1, student.full_name, register(student), ...scores, final])
    row.height = 22 * Math.max(1, Math.ceil(student.full_name.length / 30))
    row.alignment = { vertical: 'middle', horizontal: 'center' }
    row.getCell(2).alignment = { vertical: 'middle', wrapText: true }
    const taken = new Set(selected)
    columns.forEach(({ id }, i) => {
      if (!taken.has(id)) return
      const cell = row.getCell(i + 4)
      cell.border = { top: edge, bottom: edge, left: edge, right: edge }
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE1F6EF' } }
    })
    const total = row.getCell(columns.length + 4)
    total.numFmt = '0'
    total.font = { bold: true, color: { argb: 'FF17365D' } }
  })
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([await workbook.xlsx.writeBuffer()], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  }))
  link.download = code + '-internal-marks.xlsx'
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}

export default function AssessmentPanel({ course, delivery, code, title, settings, onSettings, ref }: {
  course: string; delivery: string; code: string; title: string; ref: Ref<AssessmentGuard>
  settings: boolean; onSettings: (open: boolean) => void
}) {
  const [book, setBook] = useState<Book>()
  const components = book?.components ?? []
  const [pending, setPending] = useState<(() => void) | null>(null)
  const [changes, setChanges] = useState<Record<string, string>>({})
  const [scales, setScales] = useState<Scales>({})
  const [scaleStorageError, setScaleStorageError] = useState(false)
  const [focusId, setFocusId] = useState('')
  const [storageError, setStorageError] = useState(false)
  const [prompt, setPrompt] = useState('')
  const [feedback, setFeedback] = useState<Partial<Interpretation> & { question?: string; missing?: string[] }>({})
  const [sheet, setSheet] = useState<Sheet>()
  const results = sheet?.results
  const missingIds = feedback.missing ?? []
  const { explanation, aiExplanation } = sheet ?? feedback
  const [busy, setBusy] = useState('Loading marks…')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [step, setStep] = useState(1)
  const [reload, setReload] = useState(0)
  const [query, setQuery] = useState('')
  const [missingFilter, setMissingFilter] = useState<'all' | 'selected' | null>(null)
  const endpoint = '/api/assessments/' + course + '/' + delivery

  const scope = currentDataScope()
  const cacheKey = useMemo(() => ['assessment-book', scope, endpoint], [scope, endpoint])
  const promptKey = (teacher: string) => 'fyimp:assessment:prompt:' + teacher + ':' + endpoint

  const scaleKey = (teacher: string) => 'fyimp:assessment:scales:' + teacher + ':' + endpoint

  function storeScales(next: Scales) {
    setScales(next)
    if (!book?.teacherId) return
    try {
      localStorage.setItem(scaleKey(book.teacherId), JSON.stringify(next))
      setScaleStorageError(false)
    } catch { setScaleStorageError(true) }
  }

  function commitBook(next: Book) {
    if (currentDataScope() !== scope) return
    dataClient.setQueryData(cacheKey, next)
    setBook(next)
  }

  function updatePrompt(text: string) {
    setPrompt(text)
    setSheet(undefined)
    setFeedback({})
    setError('')
    if (!book?.teacherId) return
    try {
      if (text) sessionStorage.setItem(promptKey(book.teacherId), text)
      else sessionStorage.removeItem(promptKey(book.teacherId))
      setStorageError(false)
    } catch { setStorageError(true) }
  }

  useEffect(() => {
    let active = true
    async function load() {
      try {
        const data = await dataClient.fetchQuery<Book>({
          queryKey: cacheKey, staleTime: Infinity, gcTime: Infinity,
          meta: { domains: ['people', 'enrollment', 'assignments'] },
          queryFn: async ({ signal }) => {
            const response = await fetch(endpoint, {
              method: 'POST', headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ action: 'load' }), signal,
            })
            const result = await response.json().catch(() => null)
            if (!response.ok) throw new Error(apiErrorMessage(result, 'Unable to load marks.', response.status))
            if (!Array.isArray(result?.components) || !Array.isArray(result.students) || !Array.isArray(result.marks)) {
              throw new Error('The mark book did not load completely. Try again.')
            }
            return result
          },
        })
        if (!active) return
        setBook(data)
        if (data.teacherId) {
          try {
            setScales(readScales(scaleKey(data.teacherId), data.components))
            setScaleStorageError(false)
          } catch { setScaleStorageError(true) }
          setPrompt('')
          try {
            setPrompt(sessionStorage.getItem(promptKey(data.teacherId)) ?? '')
            setStorageError(false)
          } catch { setStorageError(true) }
        }
      } catch (err) {
        if (active) setError(err instanceof Error && !(err instanceof TypeError) ? err.message : 'Could not reach the mark book. Check your connection and try again.')
      } finally {
        if (active) setBusy('')
      }
    }
    void load()
    return () => { active = false }
  }, [cacheKey, endpoint, reload])

  function retryLoad() {
    dataClient.removeQueries({ queryKey: cacheKey, exact: true })
    setFeedback({})
    setSheet(undefined)
    resetFilter()
    setError('')
    setNotice('')
    setBusy('Loading marks…')
    setReload(n => n + 1)
  }

  async function submit<T>(label: string, payload: object, done: (data: T) => void, fail: (message: string) => void = setError) {
    setBusy(label)
    setError('')
    setNotice('')
    try {
      const response = await fetch(endpoint, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
      })
      const data = await response.json().catch(() => null)
      const generating = 'prompt' in payload
      if (!response.ok || !data) {
        if (generating && response.status === 400 && data?.clarification && typeof data.message === 'string') {
          setFeedback({ question: data.message })
          return
        }
        if (generating && Array.isArray(data?.missing)) {
          setFeedback({ missing: data.missing, explanation: data.explanation, aiExplanation: data.aiExplanation })
        }
        fail(response.status === 413 ? 'This batch is too large. Save fewer edits at a time.'
          : generating && response.status === 502 ? 'AI interpretation failed validation or was unavailable. No sheet generated. Try again.'
          : generating && response.status === 503 ? 'Assessment service unavailable. Ask the administrator to check AI configuration.'
          : apiErrorMessage(data, generating ? 'Could not generate the sheet. Your instructions are still here. Try again.'
            : 'Could not save changes. Your edits are still here. Try saving again.', response.status))
        return
      }
      done(data)
    } catch {
      fail('Connection interrupted. Check your connection and retry.')
    } finally {
      setBusy('')
    }
  }

  const saved = useMemo(() => new Map(book?.marks.map(m => [m.student_id + '/' + m.component_id, m.marks_obtained])), [book])
  const editedCount = Object.keys(changes).length
  const dirty = editedCount > 0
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
  }
  const editedColumns = new Set(Object.keys(changes).map(key => key.split('/')[1]))
  function scaleControl(c: Component) {
    const scale = scales[c.id] ?? { enabled: false, outOf: String(c.maximum_marks) }
    const locked = editedColumns.has(c.id)
    const update = (next: Scale) => storeScales({ ...scales, [c.id]: next })
    return <div className={styles.scaleControl}>
      <ScaleBar enabled={scale.enabled} locked={locked}>
        <button type="button" role="switch" aria-checked={scale.enabled} disabled={locked}
          aria-label={'Scale marks for ' + c.name}
          title={locked ? undefined : scale.enabled ? 'Turn scaling off' : 'Enter a different test maximum'}
          onClick={event => {
            const bar = event.currentTarget.parentElement
            update({ enabled: !scale.enabled, outOf: validMaximum(scale.outOf) ? scale.outOf : String(c.maximum_marks) })
            if (!scale.enabled) requestAnimationFrame(() => bar?.querySelector('input')?.focus())
          }}>
          {scale.enabled ? 'On' : 'Scale off'}
        </button>
        {scale.enabled && <input type="text" inputMode="numeric" autoComplete="off" maxLength={6} disabled={locked}
          title="Test out of" aria-label={'Conducted maximum for ' + c.name} aria-invalid={!validMaximum(scale.outOf)}
          value={scale.outOf} onFocus={e => e.target.select()}
          onChange={e => {
            if (/^\d{0,6}$/.test(e.target.value)) update({ ...scale, outOf: e.target.value })
          }} />}
      </ScaleBar>
      {scale.enabled && !validMaximum(scale.outOf) && <small className={styles.invalid}>Enter 1 to 999999</small>}
    </div>
  }

  function entryMaximum(c: Component) {
    const scale = scales[c.id]
    return scale?.enabled ? Number(scale.outOf) : c.maximum_marks
  }

  // A previously saved score may not have an exact whole-number equivalent on a new scale.
  function savedEntry(key: string, c: Component) {
    const mark = saved.get(key)
    if (mark == null) return ''
    if (!scales[c.id]?.enabled) return String(mark)
    const outOf = entryMaximum(c)
    const raw = Math.round(mark * outOf / c.maximum_marks)
    return outOf && convert(raw, outOf, c.maximum_marks) === mark ? String(raw) : ''
  }

  function invalid(value: string, maximum: number) {
    return value !== '' && (!/^\d+$/.test(value) || Number(value) > maximum)
  }
  const students = book?.students ?? []
  const search = query.trim().toLowerCase()
  const incomplete = useMemo(() => new Map(components.map(c => [c.id,
    book?.students.filter(s => !saved.has(s.id + '/' + c.id)).length ?? 0])), [book, components, saved])
  const columns = missingFilter === 'selected'
    ? components.filter(c => missingIds.includes(c.id) && incomplete.get(c.id))
    : components
  // Keep rows in place during entry, even after the last empty cell is filled.
  const visible = students.filter(s =>
    (!search || (s.full_name + ' ' + register(s)).toLowerCase().includes(search)) &&
    (!missingFilter || columns.some(c => !saved.has(s.id + '/' + c.id))))
  const focused = columns.find(c => c.id === focusId)
  function markCell(student: Student, component: Component, index: number, inDialog = false) {
    const key = student.id + '/' + component.id
    const prefix = inDialog ? 'focus-mark-' : 'mark-'
    const scaled = scales[component.id]?.enabled
    const maximum = entryMaximum(component)
    const original = savedEntry(key, component)
    const value = changes[key] ?? original
    const bad = key in changes && invalid(value, maximum)
    const preview = key in changes
      ? (scaled && value && !bad ? convert(Number(value), maximum, component.maximum_marks) : null)
      : saved.get(key)
    const hintId = prefix + 'hint-' + key
    return <td key={component.id}>
      <input id={prefix + key} inputMode="numeric" enterKeyHint="next" autoComplete="off"
        aria-label={component.name + ' for ' + student.full_name}
        data-edited={key in changes} aria-invalid={bad} disabled={!maximum} aria-describedby={bad || (scaled && preview != null) ? hintId : undefined}
        placeholder="—" value={value}
        onFocus={event => { if (value.includes('.')) event.target.select() }}
        onKeyDown={event => {
          if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
          event.preventDefault()
          const next = visible[index + 1]
          if (!next || bad) return
          const input = document.getElementById(prefix + next.id + '/' + component.id) as HTMLInputElement | null
          input?.focus()
          input?.select()
        }}
        onChange={event => {
          const text = event.target.value
          if (!/^\d*$/.test(text)) return
          setSheet(undefined)
          setChanges(previous => {
            const next = { ...previous, [key]: text }
            if (text === original && (original || !saved.has(key))) delete next[key]
            return next
          })
          setNotice('')
          setError('')
        }} />
      {bad && <small className={styles.invalid} id={hintId}>Whole numbers from 0 to {maximum}</small>}
      {scaled && preview != null && <small className={styles.converted} id={hintId}>
        {key in changes ? '→ ' : 'Saved '}{preview} / {component.maximum_marks}
      </small>}
      {scaled && maximum > 0 && !original && saved.has(key) && !(key in changes) &&
        <button type="button" className={styles.clearMark} aria-label={'Clear saved ' + component.name + ' for ' + student.full_name}
          onClick={() => { setChanges(previous => ({ ...previous, [key]: '' })); setSheet(undefined); setNotice('') }}>Clear</button>}
    </td>
  }
  function resetFilter() {
    setQuery('')
    setMissingFilter(null)
  }
  function applyComponents(next: Component[], fail: (message: string) => void) {
    if (!book || busy) return
    const kept = new Set(next.map(c => c.id))
    const removed = components.filter(c => !kept.has(c.id))
    for (const c of next) {
      if (scales[c.id]?.enabled && editedColumns.has(c.id) && components.find(item => item.id === c.id)?.maximum_marks !== c.maximum_marks) {
        fail('Save or discard the scaled marks for ' + c.name + ' before changing its maximum.')
        return
      }
      if (book.marks.some(m => m.component_id === c.id && m.marks_obtained > c.maximum_marks)) {
        fail('A saved mark exceeds the new maximum for ' + c.name + '. Adjust the saved marks first or raise the maximum.')
        return
      }
    }
    submit<{ revisions: Record<string, number> }>('Saving components…', {
      action: 'batch', marks: [], components: [
        ...next.map(c => ({ ...c, deleted: false })),
        ...removed.map(({ id, revision }) => ({ id, revision, deleted: true })),
      ],
    }, data => {
      const retained = Object.fromEntries(Object.entries(changes).filter(([key]) => kept.has(key.split('/')[1])))
      commitBook({
        ...book,
        components: next.map(c => ({ ...c, revision: data.revisions[c.id] })),
        marks: book.marks.filter(m => kept.has(m.component_id)),
      })
      if (removed.length) storeScales(Object.fromEntries(Object.entries(scales).filter(([id]) => kept.has(id))))
      setChanges(retained)
      setSheet(undefined)
      setFeedback({})
      resetFilter()
      onSettings(false)
      go(1)
      setNotice(Object.keys(retained).length ? 'Components saved. Your mark edits are still unsaved.' : 'Components saved.')
    }, fail)
  }
  function save(next?: () => void) {
    if (!book) return
    setPending(null)
    const marks = []
    const updated: Mark[] = []
    for (const s of book.students) {
      for (const c of components) {
        const key = s.id + '/' + c.id
        const ids = { student_id: s.id, component_id: c.id }
        if (!(key in changes)) {
          const score = saved.get(key)
          if (score != null) updated.push({ ...ids, marks_obtained: score })
          continue
        }
        const value = changes[key]
        const maximum = entryMaximum(c)
        if (!maximum || invalid(value, maximum)) {
          go(1)
          resetFilter()
          requestAnimationFrame(() => document.getElementById('mark-' + key)?.focus())
          setError('Check ' + c.name + ' for ' + s.full_name + '. Enter 0 to ' + maximum + ' using whole numbers.')
          return
        }
        const score = value === '' ? null : scales[c.id]?.enabled
          ? convert(Number(value), maximum, c.maximum_marks) : Number(value)
        marks.push({ ...ids, marks_obtained: score, ...(scales[c.id]?.enabled && score != null ? { scaled: true } : {}) })
        if (score != null) updated.push({ ...ids, marks_obtained: score })
      }
    }
    // The batch RPC checks the committed component snapshot for concurrent edits.
    submit<{ revisions: Record<string, number> }>('Saving marks…', {
      action: 'batch', marks, components: book.components.map(c => ({ ...c, deleted: false })),
    }, data => {
      const committed = components.map(c => ({ ...c, revision: data.revisions[c.id] }))
      commitBook({ ...book, components: committed, marks: updated })
      setChanges({})
      setFeedback({})
      setSheet(undefined)
      setNotice('Marks saved.')
      resetFilter()
      next?.()
    })
  }

  return <section className={styles.panel} aria-label="Internal assessment">
    <div className={styles.row}>
      <div className={styles.title}><small>{code}</small><h3>{title}</h3>
        {book && <p>{students.length} {students.length === 1 ? 'student' : 'students'} · {components.length} {components.length === 1 ? 'component' : 'components'}</p>}
      </div>
      {book && <button aria-label="Reload marks" title={dirty ? 'Save or discard your mark edits before reloading' : 'Reload marks'}
        disabled={!!busy || dirty} onClick={retryLoad}><RefreshCw size={16} /></button>}
      <button className={styles.settingsButton} disabled={!book || !!busy} onClick={() => onSettings(true)}><Settings size={16} /> Components</button>
    </div>
    {settings && book && <ComponentSettings code={code} components={components} busy={!!busy}
      onClose={() => onSettings(false)} onApply={applyComponents} />}
    {focused && <AccessibleModal className={styles.overlay} label={'Focus on ' + focused.name} onClose={() => setFocusId('')}>
      <div className={styles.dialog + ' ' + styles.focusDialog}>
        <div className={styles.toolbar}>
          <h3>{focused.name}</h3>
          <button type="button" className={styles.primary} onClick={() => setFocusId('')}>Done</button>
        </div>
        <p>Press Enter to move down. Use Save marks in the table to save your edits.</p>
        <div className={styles.scroll}><table>
          <thead><tr><th>Name</th><th>Mark / {focused.maximum_marks}{scaleControl(focused)}</th></tr></thead>
          <tbody>{visible.map((student, index) => <tr key={student.id}>
            <td>{student.full_name}</td>{markCell(student, focused, index, true)}
          </tr>)}</tbody>
        </table></div>
      </div>
    </AccessibleModal>}
    {pending && <AccessibleModal className={styles.overlay} label="Unsaved changes" onClose={() => setPending(null)}>
      <div className={styles.dialog}>
        <h3>Unsaved changes in {code}</h3>
        <p>Save your mark edits before leaving this paper?</p>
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
        <button aria-pressed={step === 1} onClick={() => go(1)}>Marks</button>
        <button aria-pressed={step === 2} onClick={() => go(2)}>Final Marksheet</button>
      </div>
      {step === 1 && <>
        {scaleStorageError && <p role="alert">Browser storage unavailable. Check each column’s scale before entering marks.</p>}
        {(!!components.length || dirty) && <div className={styles.toolbar}>
          <div className={styles.hint}>
            {dirty ? <><strong>Unsaved changes{editedCount ? ' · ' + editedCount + (editedCount === 1 ? ' mark edited' : ' marks edited') : ''}</strong>
              <small>Save or discard edits before changing the scale of an edited column.</small></> :
              <span>Enter whole marks. Press Enter to move down. Tap Scale off to enter a different test maximum.</span>}
          </div>
          {dirty && <button onClick={() => { setChanges({}); resetFilter(); go(1) }}>Discard edits</button>}
          <button className={styles.primary} disabled={!dirty} onClick={() => save()}><Save size={16} /> Save marks</button>
        </div>}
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
            {columns.map(c => <th scope="col" key={c.id} className={styles.componentHead}>
              <button type="button" aria-label={'Focus on ' + c.name} title={'Focus on ' + c.name}
                onClick={() => setFocusId(c.id)}><Focus size={16} /></button>
              {c.name}<small>{c.type} · Max {c.maximum_marks}</small>{scaleControl(c)}</th>)}
          </tr></thead>
          <tbody>{visible.map((s, index) => <tr key={s.id}>
            <td><Profile student={s} /></td><td>{s.full_name}<small className={styles.mobileNumber}>{register(s)}</small></td><td>{register(s)}</td>
            {columns.map(c => markCell(s, c, index))}
          </tr>)}</tbody>
        </table></div>}
      </>}
      {step === 2 && <form className={styles.instructions} onSubmit={event => {
        event.preventDefault()
        if (!book?.aiEnabled || dirty || !prompt.trim() || !students.length || !components.length) return
        setFeedback({})
        setSheet(undefined)
        submit<Sheet>('Reading your instructions and calculating marks...',
          { action: 'generate', prompt: prompt.trim() }, setSheet)
      }}>
        <div>
          <h4>How should the final mark be calculated?</h4>
          <p>Use component names to describe what counts. Component types are ignored. Final marks round up to the next whole mark. Best scores use percentages. Ties follow the component order below.</p>
        </div>
        {!!components.length && <div className={styles.catalogue} aria-label="Available components">
          {[...components].sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0).map(c => <span key={c.id}>{c.name} / {c.maximum_marks}
            {!!incomplete.get(c.id) && <small>{incomplete.get(c.id)} unmarked</small>}
          </span>)}
        </div>}
        <label>Instructions for AI
          <textarea disabled={!book?.aiEnabled} value={prompt} maxLength={1500} rows={4} autoComplete="off" spellCheck={false}
            aria-describedby="prompt-help"
            placeholder="Always include Test 1 and Lab Test. Take the better of Test 2 and Retest of Test 2."
            onChange={event => updatePrompt(event.target.value)} />
        </label>
        {!book?.aiEnabled && <p role="status">AI generation is disabled. You can still edit and save marks.</p>}
        <p id="prompt-help">When you generate a sheet, the AI provider receives your instructions and component names. FYIMP compares marks locally. Do not enter names of students, register numbers, marks or other private information. Draft instructions stay in this tab for this paper. Clear the box to remove them.</p>
        {storageError && <p role="alert">Browser storage is unavailable. Your instructions may not be restored.</p>}
        {feedback.question && <div role="alert" className={styles.warning}>
          <strong>AI needs clarification</strong><span>{feedback.question}</span>
        </div>}
        {!!explanation?.length && <section className={styles.interpretation} role="status" aria-label="AI interpretation">
          {aiExplanation && <div className={styles.aiResponse}>
            <h4>AI explanation</h4>
            <p>{aiExplanation}</p>
          </div>}
          <h4>Verified selection rules</h4>
          <ul>{explanation.map(line => <li key={line}>{line}</li>)}</ul>
        </section>}
        {dirty ? <div className={styles.warning}>
          Save your changes before generating a sheet.
          <button type="button" onClick={() => go(1)}>Return to marks</button>
        </div> : !components.length || !students.length ? <div className={styles.warning}>
          {!components.length ? 'Add at least one component to generate a sheet.' : 'No students are enrolled in this paper.'}
          {!components.length && <button type="button" onClick={() => onSettings(true)}>Add components</button>}
        </div> : !!missingIds.length && <div className={styles.warning}>
          <span>Complete the selected components before generating the sheet.</span>
          <button type="button" onClick={() => { setQuery(''); setMissingFilter('selected'); go(1) }}>Review missing marks</button>
        </div>}
        <div className={styles.toolbar}>
          <small>{prompt.length} / 1500 characters</small>
          <button type="submit" className={styles.primary}
            disabled={!book?.aiEnabled || !prompt.trim() || dirty || !students.length || !components.length || !!missingIds.length}>
            Generate final marks</button>
        </div>
      </form>}
      {step === 2 && sheet && results && <>
        <div className={styles.toolbar}><strong>Final marks · {results.length} {results.length === 1 ? 'student' : 'students'}</strong>
          <button className={styles.primary} onClick={async () => {
            setBusy('Preparing Excel workbook...')
            setError('')
            try {
              await download(code, sheet)
            } catch {
              setError('Could not prepare the Excel workbook. Retry the download.')
            } finally {
              setBusy('')
            }
          }}><Download size={16} /> Download Excel</button></div>
        <p>Green borders in Excel show which marks count toward each student’s total.</p>
        <div className={styles.scroll}><table>
          <thead><tr><th>Student</th><th>Selected components</th><th>Mark / 50</th></tr></thead>
          <tbody>{results.map(r => <tr key={r.student.id}><td>{r.student.full_name}<small>{r.student.department} · {register(r.student)}</small></td>
            <td>{r.components.join(', ')}</td><td><strong className={styles.score}>{r.final}</strong></td></tr>)}</tbody>
        </table></div>
      </>}
    </fieldset>}
  </section>
}
