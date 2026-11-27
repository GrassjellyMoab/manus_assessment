import { type AdvisorOutput, type Adjustment, type Baseline, type Conditions, type Estimate, type Ms, type Trip, MIN } from './types'
import { computeBaseline } from './baseline'

export const ADJ_MIN = -10
export const ADJ_MAX = 25

export interface AdvisorInput {
  trip: Trip
  baseline: Baseline
  cond: Conditions
  arriveBy: Ms
}

const hhmm = (ms: Ms) => new Date(ms).toLocaleTimeString('en-SG', { hour: '2-digit', minute: '2-digit', hour12: false })

export function minutesOfDay(hm: string): number {
  const [h, m] = hm.split(':').map(Number)
  return h * 60 + m
}

export function destinationWarnings(trip: Trip, cond: Conditions, arriveAt: Ms): string[] {
  const out: string[] = []
  if (!cond.destOpen) out.push(`${trip.destination} is closed today`)
  if (trip.hours) {
    const d = new Date(arriveAt)
    const mod = d.getHours() * 60 + d.getMinutes()
    const close = minutesOfDay(trip.hours.close)
    const open = minutesOfDay(trip.hours.open)
    if (mod < open) out.push(`${trip.destination} opens ${trip.hours.open}, you'd arrive ${hhmm(arriveAt)}`)
    else if (mod >= close) out.push(`${trip.destination} closed at ${trip.hours.close}, you'd arrive ${hhmm(arriveAt)}`)
    else if (close - mod <= 20) out.push(`${trip.destination} closes ${trip.hours.close}, you'd arrive ${hhmm(arriveAt)}`)
  }
  return out
}

/** Deterministic fallback: fixed buffers per condition. Always available. */
export function rulesAdvisor({ trip, baseline, cond }: AdvisorInput): AdvisorOutput {
  const adjustments: Adjustment[] = []
  const warnings = destinationWarnings(trip, cond, baseline.arriveAt)
  const lines = new Set(trip.legs.flatMap((l) => (l.kind === 'mrt' ? [l.line] : [])))

  for (const a of cond.mrtAlerts) {
    if (!lines.has(a.line)) continue
    const min = a.severity === 'major' ? 12 : 6
    adjustments.push({ min, trigger: 'mrt', reason: `${a.line} ${a.severity === 'major' ? 'disruption' : 'slow-down'}: ${a.text}` })
  }
  if (cond.rain !== 'none') {
    const walking = trip.legs.some((l) => l.kind === 'walk')
    adjustments.push({
      min: cond.rain === 'heavy' ? 6 : 3,
      trigger: 'rain',
      reason: `${cond.rain === 'heavy' ? 'Heavy' : 'Light'} rain along your route${walking ? ', slower walking' : ''}`,
    })
  }
  if (baseline.bus?.headwayAfterMin != null && baseline.bus.headwayAfterMin >= 15) {
    adjustments.push({ min: 3, trigger: 'bus', reason: `Bus ${baseline.bus.service} is bunched, next one after is ${baseline.bus.headwayAfterMin} min later` })
  }
  if (baseline.busDataMissing) {
    adjustments.push({ min: 4, trigger: 'buffer', reason: 'No live bus data, assuming a longer wait' })
  }
  if (cond.holiday) {
    adjustments.push({ min: 3, trigger: 'holiday', reason: `${cond.holiday}: reduced frequencies` })
    warnings.push(`Public holiday: ${cond.holiday}`)
  }
  adjustments.push({ min: 2, trigger: 'buffer', reason: 'Fixed safety buffer' })

  return { adjustments, warnings, summary: summarise(adjustments, warnings) }
}

function summarise(adj: Adjustment[], warnings: string[]): string {
  const real = adj.filter((a) => a.trigger !== 'buffer')
  if (warnings.length) return warnings[0]
  if (real.length === 0) return 'Conditions look normal.'
  const top = real.slice().sort((a, b) => Math.abs(b.min) - Math.abs(a.min))[0]
  return top.reason
}

/** Boundary: AI output is untrusted. Clamp and reshape, never throw. */
export function parseAdvisorOutput(raw: unknown): AdvisorOutput | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  if (!Array.isArray(r.adjustments) || typeof r.summary !== 'string') return null
  const triggers = ['rain', 'mrt', 'bus', 'holiday', 'buffer', 'destination', 'ai']
  const adjustments: Adjustment[] = []
  for (const a of r.adjustments) {
    if (!a || typeof a !== 'object') return null
    const { min, reason, trigger } = a as Record<string, unknown>
    if (typeof min !== 'number' || !Number.isFinite(min) || typeof reason !== 'string') return null
    adjustments.push({
      min: Math.round(Math.min(ADJ_MAX, Math.max(ADJ_MIN, min))),
      reason: reason.slice(0, 120),
      trigger: triggers.includes(trigger as string) ? (trigger as Adjustment['trigger']) : 'ai',
    })
  }
  const warnings = Array.isArray(r.warnings) ? r.warnings.filter((w): w is string => typeof w === 'string').slice(0, 4) : []
  return { adjustments, warnings, summary: r.summary.slice(0, 140) }
}

export interface LlmConfig {
  apiKey: string
  baseUrl: string
  model: string
  fetchImpl?: typeof fetch
  timeoutMs?: number
}

export async function llmAdvisor(input: AdvisorInput, cfg: LlmConfig): Promise<AdvisorOutput> {
  const f = cfg.fetchImpl ?? fetch
  const payload = {
    trip: { name: input.trip.name, destination: input.trip.destination, arriveBy: hhmm(input.arriveBy), hours: input.trip.hours ?? null },
    baseline: {
      leaveAt: hhmm(input.baseline.leaveAt),
      arriveAt: hhmm(input.baseline.arriveAt),
      bus: input.baseline.bus && { service: input.baseline.bus.service, boardAt: hhmm(input.baseline.bus.boardAt), nextHeadwayMin: input.baseline.bus.headwayAfterMin },
      legs: input.baseline.segments.map((s) => ({ label: s.label, min: Math.round((s.endAt - s.startAt) / MIN) })),
    },
    conditions: { rain: input.cond.rain, mrtAlerts: input.cond.mrtAlerts, holiday: input.cond.holiday, destinationOpen: input.cond.destOpen },
  }
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), cfg.timeoutMs ?? 8000)
  try {
    const res = await f(`${cfg.baseUrl.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      signal: ctrl.signal,
      headers: { 'content-type': 'application/json', authorization: `Bearer ${cfg.apiKey}` },
      body: JSON.stringify({
        model: cfg.model,
        response_format: { type: 'json_object' },
        messages: [
          {
            role: 'system',
            content:
              'You adjust a Singapore commute leave-by time. The baseline is already computed. Return JSON only: {"adjustments":[{"min":number,"reason":string,"trigger":"rain|mrt|bus|holiday|buffer|destination|ai"}],"warnings":[string],"summary":string}. min is minutes to leave EARLIER (positive) or later (negative), between -10 and 25. Reasons under 80 characters. No MRT live arrival data exists, so add buffers only when alerts are active. summary is one line for a notification.',
          },
          { role: 'user', content: JSON.stringify(payload) },
        ],
      }),
    })
    if (!res.ok) throw new Error(`LLM HTTP ${res.status}`)
    const body = (await res.json()) as { choices?: { message?: { content?: string } }[] }
    const parsed = parseAdvisorOutput(JSON.parse(body.choices?.[0]?.message?.content ?? 'null'))
    if (!parsed) throw new Error('LLM output failed validation')
    return parsed
  } finally {
    clearTimeout(timer)
  }
}

export async function estimate(
  input: { trip: Trip; cond: Conditions; arriveBy: Ms; now: Ms },
  llm: LlmConfig | null,
): Promise<Estimate> {
  const baseline = computeBaseline(input.trip, input.cond, input.arriveBy, input.now)
  const ai: AdvisorInput = { trip: input.trip, baseline, cond: input.cond, arriveBy: input.arriveBy }
  let out: AdvisorOutput
  let source: Estimate['source'] = 'rules'
  let degraded: string | null = llm ? null : 'AI offline: baseline plus fixed buffers'
  if (llm) {
    try {
      out = await llmAdvisor(ai, llm)
      source = 'ai'
      out.warnings = [...new Set([...destinationWarnings(input.trip, input.cond, baseline.arriveAt), ...out.warnings])]
    } catch (e) {
      out = rulesAdvisor(ai)
      degraded = `AI unavailable (${(e as Error).message}): baseline plus fixed buffers`
    }
  } else {
    out = rulesAdvisor(ai)
  }
  if (input.cond.sources.buses === 'unavailable' && !degraded) degraded = 'Live bus data unavailable: using estimates'
  const total = Math.min(ADJ_MAX, Math.max(ADJ_MIN, out.adjustments.reduce((s, a) => s + a.min, 0)))
  const plan = total > 0 ? computeBaseline(input.trip, input.cond, input.arriveBy - total * MIN, input.now) : baseline
  return {
    tripId: input.trip.id,
    computedAt: input.now,
    arriveByAt: input.arriveBy,
    baseline,
    plan,
    adjustments: out.adjustments,
    warnings: out.warnings,
    summary: out.summary,
    finalLeaveAt: plan.leaveAt,
    source,
    degraded,
  }
}
