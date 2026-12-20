import { BadGatewayException, BadRequestException, ServiceUnavailableException } from '@nestjs/common'
import { z } from 'zod'
import { mapWithConcurrency } from '../../core/database/pagination.util'

export const points = z.number().min(0).max(999999.99).multipleOf(0.01)
export const rulesSchema = z.array(z.strictObject({
  mode: z.enum(['mandatory', 'best', 'alternative']),
  ids: z.array(z.uuid()).min(1),
  count: z.number().int().positive(),
})).min(1)

export type Component = { id: string; name: string; type: string; maximum_marks: number }
export type Mark = { student_id: string; component_id: string; marks_obtained: number }
type Rule = z.infer<typeof rulesSchema>[number]
type Score = { id: string; obtained: bigint; maximum: bigint }
type Student = { id: string; full_name: string }

const hundredths = (n: number) => BigInt(Math.round(n * 100))
const invalid = () => new BadGatewayException('Incomplete or invalid AI selection. No sheet generated.')

async function requestIds(groups: Rule[], rows: Record<string, unknown>) {
  const { ASSESSMENT_AI_URL: url, ASSESSMENT_AI_MODEL: model, ASSESSMENT_AI_KEY: key } = process.env
  if (!url || !model) throw new ServiceUnavailableException('Assessment AI is not configured.')
  try {
    const response = await fetch(url, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(25000),
      headers: { 'Content-Type': 'application/json', ...(key ? { Authorization: 'Bearer ' + key } : {}) },
      body: JSON.stringify({
        model, store: false, response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: [
            'Return one JSON object mapping every row key to a single array of selected component UUIDs only.',
            'Independently apply every group to each row. Include all mandatory IDs.',
            'For best choose count highest percentages. For alternative choose one highest percentage.',
            'Break ties by earlier position in group ids. Percentages are supplied. Do no arithmetic.',
            'No other fields, scores, totals or explanations.',
          ].join(' ') },
          { role: 'user', content: JSON.stringify({ groups, rows }) },
        ],
      }),
    })
    if (!response.ok) throw invalid()
    const body = await response.json()
    const choice = body.choices[0]
    if (choice.finish_reason !== 'stop' || choice.message.refusal) throw invalid()
    return z.record(z.string(), z.array(z.uuid())).parse(JSON.parse(choice.message.content))
  } catch {
    throw invalid()
  }
}

export async function selectComponents(students: Student[], components: Component[], marks: Mark[], groups: Rule[]) {
  const byId = new Map(components.map(c => [c.id, c]))
  const ids = groups.flatMap(g => g.ids)
  if (!students.length || new Set(ids).size !== ids.length || ids.some(id => !byId.has(id)) ||
    groups.some(g => g.count > g.ids.length || (g.mode === 'mandatory' && g.count !== g.ids.length) ||
      (g.mode === 'alternative' && (g.count !== 1 || g.ids.length < 2)))) {
    throw new BadRequestException('Check the roster, group sizes and component choices. Each component can appear once.')
  }
  const values = new Map(marks.map(m => [m.student_id + m.component_id, m.marks_obtained]))
  const prepared = students.map(student => {
    const scores = new Map<string, Score>()
    for (const id of ids) {
      const component = byId.get(id)!
      const mark = values.get(student.id + id)
      if (mark == null || mark < 0 || mark > component.maximum_marks) {
        throw new BadRequestException('Check the mark for ' + student.full_name + ' in ' + component.name + '.')
      }
      scores.set(id, { id, obtained: hundredths(mark), maximum: hundredths(component.maximum_marks) })
    }
    return { student, scores }
  })

  const batchSize = Math.max(1, Math.min(20, Math.floor(200 / ids.length)))
  const batches: (typeof prepared)[] = []
  for (let i = 0; i < prepared.length; i += batchSize) batches.push(prepared.slice(i, i + batchSize))
  const results = await mapWithConcurrency(batches, 3, async batch => {
    // Only temporary row aliases, component IDs and normalized scores leave FYIMP.
    const rows = Object.fromEntries(batch.map(({ scores }, index) => ['row' + index,
      Object.fromEntries([...scores.values()].map(s => [s.id, Number(s.obtained) / Number(s.maximum) * 100]))]))
    const answer = await requestIds(groups, rows)
    if (Object.keys(answer).length !== batch.length) throw invalid()
    return batch.map(({ student, scores }, index) => {
      const selected = answer['row' + index]
      if (!selected || new Set(selected).size !== selected.length || selected.some(id => !scores.has(id))) throw invalid()
      const chosen = new Set(selected)
      for (const group of groups) {
        // Stable sort preserves the displayed order on exact ties.
        const ranked = group.ids.map(id => scores.get(id)!).sort((a, b) =>
          Number(b.obtained * a.maximum - a.obtained * b.maximum))
        if (ranked.some((s, i) => chosen.has(s.id) !== (i < group.count))) throw invalid()
      }
      return { student, selected }
    })
  })
  return results.flat()
}

// Called only after re-reading and checking the authoritative snapshot.
export function calculateSheet(selections: { student: Student; selected: string[] }[], components: Component[], marks: Mark[]) {
  const byId = new Map(components.map(c => [c.id, c]))
  const values = new Map(marks.map(m => [m.student_id + m.component_id, m.marks_obtained]))
  return selections.map(({ student, selected }) => {
    let obtained = 0n, maximum = 0n
    const names = selected.map(id => {
      const component = byId.get(id)!
      obtained += hundredths(values.get(student.id + id)!)
      maximum += hundredths(component.maximum_marks)
      return component.name
    })
    const final = Number((obtained * 5000n + maximum / 2n) / maximum) / 100
    return { student, components: names, final }
  })
}
