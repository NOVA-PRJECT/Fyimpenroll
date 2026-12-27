'use client'

import { semestersForParity, type SemesterParity } from '@fyimp/contracts'
import styles from './SemesterFilterButtons.module.css'

type SemesterFilterButtonsProps<AllowAll extends boolean = false> = {
  parity?: SemesterParity | null
  value: AllowAll extends true ? number | 'all' : number
  onChange: (value: AllowAll extends true ? number | 'all' : number) => void
  includeAll?: AllowAll
  allLabel?: string
  label?: string
  disabled?: boolean
  compact?: boolean
  className?: string
}

export default function SemesterFilterButtons<AllowAll extends boolean = false>({
  parity = 'odd',
  value,
  onChange,
  includeAll,
  allLabel = 'All',
  label = 'Semester',
  disabled = false,
  compact = false,
  className = '',
}: SemesterFilterButtonsProps<AllowAll>) {
  const semesters = semestersForParity(parity)
  return (
    <div
      className={`${styles.group} ${compact ? styles.compact : ''} ${className}`.trim()}
      role="group"
      aria-label={label}
    >
      {includeAll && (
        <button
          type="button"
          className={`${styles.btn} ${styles.allBtn} ${value === 'all' ? styles.active : ''}`}
          aria-pressed={value === 'all'}
          disabled={disabled}
          onClick={() => onChange('all' as AllowAll extends true ? number | 'all' : number)}
        >
          {allLabel}
        </button>
      )}
      {semesters.map((sem) => {
        const isActive = value === sem
        return (
          <button
            key={sem}
            type="button"
            className={`${styles.btn} ${isActive ? styles.active : ''}`}
            aria-label={`Semester ${sem}`}
            aria-pressed={isActive}
            disabled={disabled}
            onClick={() => onChange(sem as AllowAll extends true ? number | 'all' : number)}
          >
            {sem}
          </button>
        )
      })}
    </div>
  )
}
