const fs = require('node:fs')
const path = require('node:path')

const root = path.resolve(__dirname, '..')
const baselineDir = path.join(root, 'supabase/baseline')
const manifestPath = path.join(baselineDir, 'manifest.json')
const bootstrapPath = path.join(baselineDir, 'bootstrap.psql')
const migrationsDir = path.join(root, 'supabase/migrations')

const errors = []

const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
if (!Array.isArray(manifest.bootstrapIncludes) || manifest.bootstrapIncludes.length === 0) {
  errors.push('manifest.json bootstrapIncludes must be a non-empty array')
}

const excluded = manifest.excludedMigrations || {}
for (const [name, reason] of Object.entries(excluded)) {
  if (typeof reason !== 'string' || reason.trim().length < 10) {
    errors.push(`Excluded migration ${name} must document a non-empty reason`)
  }
}

const bootstrapLines = fs.readFileSync(bootstrapPath, 'utf8').split(/\r?\n/)
const bootstrapIncludes = bootstrapLines
  .filter((line) => line.startsWith('\\ir '))
  .map((line) => line.slice(4).trim())

if (JSON.stringify(bootstrapIncludes) !== JSON.stringify(manifest.bootstrapIncludes)) {
  errors.push('bootstrap.psql \\ir sequence does not match supabase/baseline/manifest.json bootstrapIncludes')
}

const includedMigrationNames = []
for (const entry of manifest.bootstrapIncludes || []) {
  const resolved = path.resolve(baselineDir, entry)
  if (!fs.existsSync(resolved)) {
    errors.push(`Missing file referenced in manifest: ${entry}`)
  }
  if (entry.startsWith('../migrations/')) {
    const fileName = path.basename(entry)
    includedMigrationNames.push(fileName)
    if (Object.prototype.hasOwnProperty.call(excluded, fileName)) {
      errors.push(`Migration ${fileName} cannot appear in both bootstrapIncludes and excludedMigrations`)
    }
  }
}

for (let i = 1; i < includedMigrationNames.length; i += 1) {
  if (includedMigrationNames[i] <= includedMigrationNames[i - 1]) {
    errors.push(
      `Migrations in manifest are out of chronological order: ${includedMigrationNames[i - 1]} before ${includedMigrationNames[i]}`,
    )
  }
}

const snapshotThrough = manifest.historicalSnapshotThrough || ''
const diskMigrations = fs.readdirSync(migrationsDir).filter((file) => file.endsWith('.sql')).sort()
const includedSet = new Set(includedMigrationNames)

for (const fileName of diskMigrations) {
  const timestamp = fileName.slice(0, 14)
  if (snapshotThrough && timestamp <= snapshotThrough) continue
  if (!includedSet.has(fileName) && !Object.prototype.hasOwnProperty.call(excluded, fileName)) {
    errors.push(`Unregistered migration missing from manifest and excludedMigrations: ${fileName}`)
  }
}

for (const fileName of Object.keys(excluded)) {
  if (!diskMigrations.includes(fileName)) {
    errors.push(`Excluded migration does not exist on disk: ${fileName}`)
  }
}

if (errors.length > 0) {
  console.error('SQL manifest check failed:')
  for (const err of errors) console.error(`  - ${err}`)
  process.exit(1)
}

console.log(
  `SQL manifest valid: ${manifest.bootstrapIncludes.length} bootstrap entries (${includedMigrationNames.length} post-snapshot migrations, ${Object.keys(excluded).length} documented exclusion).`,
)
