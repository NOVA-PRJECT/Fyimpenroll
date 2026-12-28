const fs = require('node:fs')
const path = require('node:path')

const root = path.resolve(__dirname, '..')
const frontendSrc = path.join(root, 'frontend/src')
const backendSrc = path.join(root, 'backend/src')

const errors = []

function walk(dir) {
  const results = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) results.push(...walk(full))
    else if (/\.(ts|tsx)$/.test(entry.name)) results.push(full)
  }
  return results
}

// 1. Prevent regressions back to bespoke non-accessible successModalOverlay JSX outside SuccessStatusToast.
for (const file of walk(frontendSrc)) {
  const rel = path.relative(root, file).replace(/\\/g, '/')
  const content = fs.readFileSync(file, 'utf8')
  if (content.includes('className={styles.successModalOverlay}') || content.includes('className={styles.successModalContent}')) {
    errors.push(`${rel}: use shared <SuccessStatusToast /> instead of bespoke successModalOverlay markup`)
  }
}

// 2. Guard the Phase 3 keyboard-accessibility files against clickable <div> regressions.
const keyboardCheckedFiles = [
  'frontend/src/app/dashboard/hod/PeriodMarkingTab.tsx',
  'frontend/src/app/dashboard/hod/BlueprintTab.tsx',
  'frontend/src/app/dashboard/student/register/CourseSelect.tsx',
  'frontend/src/app/dashboard/student/register/page.tsx',
  'frontend/src/app/dashboard/teacher/page.tsx',
]
for (const rel of keyboardCheckedFiles) {
  const content = fs.readFileSync(path.join(root, rel), 'utf8')
  const tagRegex = /<div\b(?:=>|[^>])*>/g
  let match
  while ((match = tagRegex.exec(content)) !== null) {
    const tag = match[0]
    if (!/\bonClick=/.test(tag)) continue
    const hasKeyboard = /\bonKeyDown=/.test(tag) || /\bonKeyUp=/.test(tag)
    const hasRole = /\brole=/.test(tag)
    const isBackdropOnly = /Overlay|Backdrop|modalOverlay/.test(tag)
    const isStopPropOnly = /onClick=\{\(?[a-zA-Z_]*\)?\s*=>\s*[a-zA-Z_]+\.stopPropagation\(\)\}/.test(tag)
    if (!hasKeyboard && !hasRole && !isBackdropOnly && !isStopPropOnly) {
      const line = content.slice(0, match.index).split(/\r?\n/).length
      errors.push(`${rel}:${line}: clickable <div> missing role/onKeyDown (use <button type="button"> instead)`)
    }
  }
}

// 3. Keep production SQL manifest valid alongside static checks.
for (const rel of [
  'backend/src/modules/registrations/registrations.service.ts',
  'backend/src/modules/period-attendance/period-attendance.service.ts',
]) {
  const content = fs.readFileSync(path.join(root, rel), 'utf8')
  if (/offset\s*\+=\s*200\b/.test(content)) {
    errors.push(`${rel}: use shared RPC_BATCH_SIZE constant from @fyimp/contracts instead of literal 200`)
  }
}

// 4. Prevent raw provider error leakage regressions in Phase 2 hardened services.
for (const rel of ['backend/src/modules/director/director.service.ts']) {
  const content = fs.readFileSync(path.join(root, rel), 'utf8')
  if (/InternalServerErrorException\([^)]*error\.message/.test(content)) {
    errors.push(`${rel}: do not return raw provider error.message in HTTP exceptions`)
  }
}

if (errors.length > 0) {
  console.error('Static quality checks failed:')
  for (const err of errors) console.error(`  - ${err}`)
  process.exit(1)
}

console.log(`Static quality checks passed (${walk(frontendSrc).length} frontend, ${walk(backendSrc).length} backend TS/TSX files scanned).`)
