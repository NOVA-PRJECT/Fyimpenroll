'use client'

import { useDataRevision } from '@/core/hooks/useDataRevision'
import { refreshDatasets } from '@/core/data-cache'
import LoadingState, { LoadingIndicator } from '@/components/LoadingState'

import { useCallback, useEffect, useState } from 'react'
import styles from './director-dashboard.module.css'

type Candidate = { id: string; full_name: string; cap_application_number: string; departments?: { name: string } | null }

export default function GraduationPanel() {
  const dataRevision = useDataRevision(["people","enrollment"])
  const [candidates, setCandidates] = useState<Candidate[]>([])
  const [selected, setSelected] = useState<string[]>([])
  const [loading, setLoading] = useState(true)
  const [deleting, setDeleting] = useState(false)
  const [review, setReview] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const refresh = useCallback(async (force = false) => {
    setLoading(true)
    try {
      const response = await fetch('/api/admin/campus/graduation-candidates', { cache: 'no-store', headers: force ? { 'X-Refresh-Data': '1' } : {} })
      const data = await response.json()
      if (!response.ok) throw new Error(data.message || 'Unable to load graduating students.')
      if (!Array.isArray(data.candidates)) throw new Error('Unable to load graduating students.')
      setCandidates(data.candidates)
      setSelected(previous => previous.filter(id => data.candidates.some((c: Candidate) => c.id === id)))
    } catch (err) { setError(err instanceof Error ? err.message : 'Unable to load graduating students.') }
    finally { setLoading(false) }
  }, [])
  useEffect(() => { void refresh() }, [refresh, dataRevision])

  async function deleteSelected() {
    let committed = false
    setDeleting(true); setError(''); setSuccess('')
    try {
      const response = await fetch('/api/admin/campus/graduate-students', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ student_ids: selected }),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.message || 'Deletion was not completed.')
      committed = true
      setSuccess(`${data.deleted_count} graduating student account(s) deleted.`)
      setSelected([])
    } catch (err) {
      setError(`${err instanceof Error ? err.message : 'Connection lost.'} The list has been refreshed; verify the remaining accounts before retrying.`)
    } finally {
      if (!committed) await refresh(true)
      setReview(false); setDeleting(false)
    }
  }

  return <section className={styles.graduation} aria-labelledby="graduation-title">
    <div className={styles.sectionHeader}>
      <h1 id="graduation-title" className={styles.sectionTitle}>Graduation deletion</h1>
      <button className={styles.secondaryBtn} disabled={loading || deleting} onClick={() => { setError(''); void refreshDatasets(['/api/admin/campus/graduation-candidates'], () => refresh()) }}>Refresh list</button>
    </div>
    <p>Students in semester 11 have completed their programme. Review and delete their accounts separately from semester promotion.</p>
    {error && <div role="alert" className={styles.errorBanner}>{error}</div>}
    {success && <div role="status" className={styles.successBanner}>{success}</div>}

    {loading && !deleting ? <LoadingState layout="table" message="Loading graduating students…" /> : candidates.length === 0 ? error ? null : <p className={styles.empty} role="status">No semester-11 students are awaiting deletion.</p> : <>
      <div className={styles.selectionInfo}>
        <span>{candidates.length} eligible · Select up to 500</span>
        <strong role="status">{selected.length} selected</strong>
      </div>
      <div className={styles.candidateList}><table>
        <thead><tr><th>Select</th><th>Admission number</th><th>Student</th><th>Department</th></tr></thead>
        <tbody>{candidates.map(candidate => <tr key={candidate.id} data-selected={selected.includes(candidate.id)}>
          <td><input type="checkbox" aria-label={`Select ${candidate.full_name}`} disabled={deleting || review || (!selected.includes(candidate.id) && selected.length >= 500)} checked={selected.includes(candidate.id)} onChange={event => setSelected(previous => event.target.checked ? [...previous, candidate.id] : previous.filter(id => id !== candidate.id))} /></td>
          <td data-label="Admission number">{candidate.cap_application_number}</td><td data-label="Student">{candidate.full_name}</td><td data-label="Department">{candidate.departments?.name || '—'}</td>
        </tr>)}</tbody>
      </table></div>
      {review ? <div className={styles.review}>
        <p><strong>Permanently delete {selected.length} selected {selected.length === 1 ? 'account' : 'accounts'}?</strong></p>
        <p>This removes their login accounts, profiles and registration/credit-ledger records. Institutional timetable and teacher-assignment history is preserved. This action cannot be undone.</p>
        <button className={styles.dangerBtn} disabled={deleting} onClick={deleteSelected}>{deleting ? <LoadingIndicator message="Deleting…" /> : `Delete ${selected.length} ${selected.length === 1 ? 'account' : 'accounts'}`}</button>{' '}
        <button className={styles.secondaryBtn} disabled={deleting} onClick={() => setReview(false)}>Cancel</button>
      </div> : <button className={styles.primaryBtn} disabled={!selected.length || deleting} onClick={() => { setReview(true); setError(''); setSuccess('') }}>Review selected accounts</button>}
    </>}
  </section>
}
