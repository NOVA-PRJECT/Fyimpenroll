import Papa from 'papaparse'

const required = ['full_name', 'register_number', 'academic_year_joined', 'current_semester', 'email']
const maxRows = 100
const maxBytes = 256 * 1024

export async function readStudentCsv(file: Pick<File, 'name' | 'size' | 'text'>) {
  if (!/\.csv$/i.test(file.name)) throw new Error('Please upload a CSV file only.')
  if (file.size > maxBytes) throw new Error('CSV exceeds 256 KB. Please split larger files.')
  const content = await file.text().catch(() => { throw new Error('Failed to read CSV file.') })
  // Count parsed records. A line-based preview can silently cut off rows after blank lines.
  const rows: Record<string, string>[] = []
  Papa.parse<Record<string, string>>(content, {
    header: true,
    delimiter: ',',
    skipEmptyLines: 'greedy',
    step({ data, meta, errors }) {
      if (rows.length === maxRows) throw new Error('Maximum 100 students per upload. Please split larger files.')
      if (!rows.length) {
        const missing = required.filter(name => !meta.fields?.includes(name))
        if (missing.length) throw new Error('Invalid CSV headers. Missing required columns: ' + missing.join(', '))
      }
      if (errors.length || Object.keys(meta.renamedHeaders ?? {}).length) {
        throw new Error('Check the CSV for duplicate headers, missing fields or incorrectly quoted values.')
      }
      const rawYear = String(data.academic_year_joined ?? '').trim()
      const maxYear = new Date().getFullYear()
      if (!/^\d{4}$/.test(rawYear) || Number(rawYear) < 2024 || Number(rawYear) > maxYear) {
        throw new Error(`Invalid academic_year_joined "${rawYear}" in row ${rows.length + 1}. Expected a 4-digit year between 2024 and ${maxYear}.`)
      }
      rows.push(data)
    },
  })
  if (!rows.length) throw new Error('CSV file is empty.')
  return { name: file.name, size: file.size, rows }
}
