/**
 * Pagination Utility for Complete-Cohort Operations (R36)
 *
 * Provides batch traversal using PostgREST .range(from, to) to prevent
 * silent truncation when cohort sizes exceed default API response caps (1,000 rows).
 */

export async function fetchAllPaginated<T>(
  fetchPageOrQuery: any,
  pageSize = 1000,
  maxRecords = 100000,
  knownMaximum?: number,
): Promise<T[]> {
  if (!fetchPageOrQuery) return []

  const factory = typeof fetchPageOrQuery === 'function'
  const ranged = factory || typeof fetchPageOrQuery.range === 'function'
  const rows: T[] = []
  if (!Number.isSafeInteger(pageSize) || pageSize < 1 || !Number.isSafeInteger(maxRecords) || maxRecords < 0) {
    throw new RangeError('Invalid pagination limits')
  }
  while (true) {
    // An exact fit needs a one-row probe unless the provider supplied a count.
    const from = rows.length
    const to = Math.min(from + pageSize - 1, maxRecords)
    const res = await (factory ? fetchPageOrQuery(from, to)
      : ranged ? fetchPageOrQuery.range(from, to) : fetchPageOrQuery)
    if (res?.error) throw new Error(`Failed to fetch paginated records: ${res.error.message}`)
    const data: T[] = res?.data ?? []
    if (from + data.length > maxRecords || res?.count > maxRecords) throw new RecordLimitError()
    for (const record of data) rows.push(record)
    if (!ranged || !data.length || (res?.count != null && rows.length >= res.count) ||
        (knownMaximum != null && rows.length >= knownMaximum)) return rows
  }
}

export class RecordLimitError extends Error {
  constructor() { super('Record safety limit exceeded. Select a narrower term, class or date range.') }
}

/** Run bounded-concurrency async work while preserving deterministic input order. */
export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  if (items.length === 0) return []
  const concurrency = Math.max(1, Math.min(limit, items.length))
  const results = new Array<R>(items.length)
  let nextIndex = 0
  let failed = false
  const runners = Array.from({ length: concurrency }, async () => {
    while (!failed) {
      const idx = nextIndex++
      if (idx >= items.length) return
      try {
        results[idx] = await worker(items[idx], idx)
      } catch (err) {
        failed = true
        throw err
      }
    }
  })
  await Promise.all(runners)
  return results
}

/** Keep PostgREST URLs bounded when resolving a complete set of UUIDs. */
export async function fetchByIdChunks<T>(
  ids: string[],
  query: (chunk: string[]) => any,
  oneRowPerId = false,
  concurrency = 4,
): Promise<T[]> {
  const unique = [...new Set(ids)]
  const chunks: string[][] = []
  for (let i = 0; i < unique.length; i += 100) {
    chunks.push(unique.slice(i, i + 100))
  }
  const batches = await mapWithConcurrency(chunks, concurrency, chunk =>
    fetchAllPaginated<T>(query(chunk), 1000, 100000, oneRowPerId ? chunk.length : undefined),
  )
  return batches.flat()
}
