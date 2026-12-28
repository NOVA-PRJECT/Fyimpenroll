'use client'

import { X as UiX } from 'lucide-react'
import { LoadingIndicator } from '@/components/LoadingState'

export interface PdfDeptOption {
  key: string
  name: string
  code?: string
  count: number
}

export default function TeacherPdfExportModal({
  styles,
  courseTitle,
  courseCode,
  totalStudents,
  deptOptions,
  pdfDeptMode,
  setPdfDeptMode,
  selectedPdfDepts,
  setSelectedPdfDepts,
  includedCount,
  generatingPdf,
  onClose,
  onGenerate,
}: {
  styles: Record<string, string>
  courseTitle: string
  courseCode: string
  totalStudents: number
  deptOptions: PdfDeptOption[]
  pdfDeptMode: 'all' | 'custom'
  setPdfDeptMode: (mode: 'all' | 'custom') => void
  selectedPdfDepts: string[]
  setSelectedPdfDepts: (updater: string[] | ((prev: string[]) => string[])) => void
  includedCount: number
  generatingPdf: boolean
  onClose: () => void
  onGenerate: () => void
}) {
  return (
    <div className={styles.modalOverlay} onClick={onClose}>
      <div className={styles.modal} onClick={e => e.stopPropagation()}>
        <div className={styles.modalHeader}>
          <h3 className={styles.modalTitle}>Export Attendance Sheet (PDF)</h3>
          <button
            type="button"
            className={styles.modalCloseBtn}
            onClick={onClose}
            aria-label="Close modal"
          >
            <UiX size="1em" aria-hidden="true" className="inline-block shrink-0 align-[-0.125em]" />
          </button>
        </div>

        <p className={styles.modalSubtitle}>
          Select department(s) to include in the generated attendance sheet for{' '}
          <strong>{courseTitle}</strong> ({courseCode}).
        </p>

        <div className={styles.pdfOptionBlock}>
          <label className={`${styles.radioOption} ${pdfDeptMode === 'all' ? styles.radioOptionActive : ''}`}>
            <input
              type="radio"
              name="pdfDeptMode"
              checked={pdfDeptMode === 'all'}
              onChange={() => setPdfDeptMode('all')}
              className={styles.radioInput}
            />
            <div className={styles.radioOptionContent}>
              <span className={styles.radioOptionTitle}>All Departments</span>
              <span className={styles.radioOptionDesc}>Includes all {totalStudents} enrolled students</span>
            </div>
          </label>

          <label className={`${styles.radioOption} ${pdfDeptMode === 'custom' ? styles.radioOptionActive : ''}`}>
            <input
              type="radio"
              name="pdfDeptMode"
              checked={pdfDeptMode === 'custom'}
              onChange={() => {
                setPdfDeptMode('custom')
                if (selectedPdfDepts.length === 0) {
                  setSelectedPdfDepts(deptOptions.map(d => d.key))
                }
              }}
              className={styles.radioInput}
            />
            <div className={styles.radioOptionContent}>
              <span className={styles.radioOptionTitle}>Select Specific Departments</span>
              <span className={styles.radioOptionDesc}>Choose which department students to include</span>
            </div>
          </label>
        </div>

        {pdfDeptMode === 'custom' && (
          <div className={styles.customDeptContainer}>
            <div className={styles.deptQuickHeader}>
              <span className={styles.deptQuickTitle}>Select Departments ({selectedPdfDepts.length}/{deptOptions.length})</span>
              <div className={styles.deptQuickActions}>
                <button
                  type="button"
                  className={styles.quickActionBtn}
                  onClick={() => setSelectedPdfDepts(deptOptions.map(d => d.key))}
                >
                  Select All
                </button>
                <button
                  type="button"
                  className={styles.quickActionBtn}
                  onClick={() => setSelectedPdfDepts([])}
                >
                  Deselect All
                </button>
              </div>
            </div>

            <div className={styles.deptChecklist}>
              {deptOptions.map(dept => {
                const isChecked = selectedPdfDepts.includes(dept.key)
                return (
                  <label
                    key={dept.key}
                    className={`${styles.deptCheckItem} ${isChecked ? styles.deptCheckItemActive : ''}`}
                  >
                    <input
                      type="checkbox"
                      checked={isChecked}
                      onChange={e => {
                        if (e.target.checked) {
                          setSelectedPdfDepts(prev => [...prev, dept.key])
                        } else {
                          setSelectedPdfDepts(prev => prev.filter(k => k !== dept.key))
                        }
                      }}
                      className={styles.checkboxInput}
                    />
                    <div className={styles.deptCheckText}>
                      <span className={styles.deptCheckName}>{dept.name}</span>
                      {dept.code && dept.code !== dept.name && (
                        <span className={styles.deptCheckCodeBadge}>{dept.code}</span>
                      )}
                    </div>
                    <span className={styles.deptCheckCount}>
                      {dept.count} {dept.count === 1 ? 'student' : 'students'}
                    </span>
                  </label>
                )
              })}
            </div>
          </div>
        )}

        {pdfDeptMode === 'custom' && selectedPdfDepts.length === 0 && (
          <div className={styles.pdfWarningBanner}>
            Please select at least one department to export.
          </div>
        )}

        <div className={styles.pdfSummaryBox}>
          <span>Students included in PDF:</span>
          <strong className={styles.pdfSummaryCount}>
            {includedCount} of {totalStudents}
          </strong>
        </div>

        <div className={styles.modalActions}>
          <button
            type="button"
            className={styles.modalCancelBtn}
            onClick={onClose}
            disabled={generatingPdf}
          >
            Cancel
          </button>
          <button
            type="button"
            className={styles.modalConfirmBtn}
            onClick={onGenerate}
            disabled={generatingPdf || (pdfDeptMode === 'custom' && selectedPdfDepts.length === 0)}
          >
            {generatingPdf ? <LoadingIndicator message="Generating PDF…" /> : `Download PDF (${includedCount})`}
          </button>
        </div>
      </div>
    </div>
  )
}
