import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads'
import { Writable } from 'node:stream'
import { setImmediate as yieldToRequests } from 'node:timers/promises'

type Rows = (string | number | boolean)[][]
type Job = { title: string; columns: string[]; count: number }

async function writeWorkbook(job: Job, batch: (offset: number) => Promise<Rows>) {
  const ExcelJS = await import('exceljs')
  const chunks: Buffer[] = []
  // Retain only the compressed archive, so a failed report never sends a partial download.
  const stream = new Writable({
    write(chunk, _encoding, done) { chunks.push(chunk); done() },
  })
  const book = new ExcelJS.stream.xlsx.WorkbookWriter({ stream, useStyles: true, useSharedStrings: false })
  const sheet = book.addWorksheet(job.title, { views: [{ state: 'frozen', ySplit: 1 }] })
  if (job.columns.length) {
    sheet.columns = job.columns.map(() => ({ width: 24 }))
    const header = sheet.addRow(job.columns)
    header.font = { bold: true }
    header.commit()
  }
  for (let offset = 0; offset < job.count; offset += 250) {
    for (const row of await batch(offset)) sheet.addRow(row).commit()
    await yieldToRequests()
  }
  sheet.commit()
  await book.commit()
  return Buffer.concat(chunks)
}

if (!isMainThread && workerData?.kind === 'report') {
  const port = parentPort!
  function listen() {
    port.once('message', (job: Job) => {
      writeWorkbook(job, offset => new Promise<Rows>(resolve => {
        port.once('message', resolve)
        port.postMessage(offset)
      })).then(file => {
        // A new workbook, stream and buffers are allocated for each request.
        const data = new Uint8Array(file.length)
        data.set(file)
        port.postMessage(data, [data.buffer])
        listen()
      }).catch(() => { throw new Error('Workbook generation failed') })
    })
  }
  listen()
}

// Retain at most one idle worker briefly to amortize the Excel library startup.
// Failed or incomplete jobs never return to the idle slot.
let idle: { worker: Worker; timer: NodeJS.Timeout } | undefined
function acquire() {
  if (!idle) return new Worker(__filename, { workerData: { kind: 'report' } })
  const { worker, timer } = idle
  clearTimeout(timer)
  idle = undefined
  worker.ref()
  return worker
}
function release(worker: Worker) {
  if (idle) { void worker.terminate(); return }
  worker.unref()
  const timer = setTimeout(() => {
    idle = undefined
    void worker.terminate()
  }, 30000)
  timer.unref()
  idle = { worker, timer }
}

export async function renderWorkbook(title: string, columns: string[], count: number, batch: (offset: number) => Rows) {
  const job = { title, columns, count }
  if (count * columns.length < 25000) return writeWorkbook(job, async offset => batch(offset))

  // Keep the framework out of the worker. The export interceptor bounds active jobs.
  const { ServiceUnavailableException } = await import('@nestjs/common')
  const worker = acquire()
  let deadline: NodeJS.Timeout | undefined
  let complete = false
  try {
    const result = await new Promise<Buffer>((resolve, reject) => {
      const fail = () => reject(new ServiceUnavailableException('Excel export unavailable. Try a smaller range or CSV.'))
      deadline = setTimeout(fail, 60000)
      worker.once('error', fail)
      worker.once('exit', fail)
      worker.on('message', (message: number | Uint8Array) => {
        try {
          if (typeof message === 'number') worker.postMessage(batch(message))
          else resolve(Buffer.from(message.buffer, message.byteOffset, message.byteLength))
        } catch (error) { reject(error) }
      })
      worker.postMessage(job)
    })
    complete = true
    return result
  } finally {
    if (deadline) clearTimeout(deadline)
    for (const event of ['error', 'exit', 'message']) worker.removeAllListeners(event)
    if (complete) release(worker)
    else await worker.terminate()
  }
}
