import type { InteractionSummary } from 'eigen-sdk/official'

/**
 * The computed attributes of People and Companies, from the core's interaction ledger
 * (`interactionsOf(ctx).summary`, one call per page of records). No model: arithmetic over
 * observations (who, when, which direction), never a judgment of the person.
 *
 * A record's addresses: a person's email addresses; a company's are the email addresses of the people
 * on its team (Companies.team). Per record the address summaries combine as:
 *  - last interaction: the latest of them; next meeting: the earliest upcoming one (exact);
 *  - interactions in the last 30 / 90 days, inbound / outbound / meetings: **touches**, summed per
 *    address — one exchange counts once per address of the record it reached (a mail to three people
 *    at Acme is three touches with Acme). For a person with one address this is the ledger's own
 *    exchange count;
 *  - who knows them best: per member, touches summed and the latest touch; most touches first, then
 *    the latest; at most three.
 *
 * Connection strength, 0–100 (deterministic; Affinity's recency × frequency × two-way):
 *   recency   r = 0.5 ^ (days since the last interaction / 30)         (half-life 30 days; 0 when never)
 *   frequency f = min(1, ln(1 + touches in 90 days) / ln(1 + 30))      (30 touches in 90 days = full)
 *   two-way   w = 1 when there was a meeting, or touches both inbound and outbound; else 0.5
 *   strength  = round(100 × (0.5 r + 0.5 f) × w)
 * Bands: none (0), weak (1–24), good (25–49), strong (50–74), very_strong (75–100).
 */

export const RECENCY_HALF_LIFE_DAYS = 30
export const FREQUENCY_FULL_AT = 30
export const KNOWS_BEST_MAX = 3
const DAY = 86_400_000

export const STRENGTH_BANDS = ['none', 'weak', 'good', 'strong', 'very_strong'] as const
export type StrengthBand = (typeof STRENGTH_BANDS)[number]
export type Strength = { score: number; band: StrengthBand }

export type KnowsBest = { memberId: string; count: number; lastAt: Date }

export type RecordSignals = {
  lastInteractionAt: Date | null
  nextMeetingAt: Date | null
  last30Days: number
  last90Days: number
  inbound: number
  outbound: number
  meetings: number
  strength: Strength
  knowsBest: KnowsBest[]
}

export function bandOf(score: number): StrengthBand {
  if (score <= 0) return 'none'
  if (score < 25) return 'weak'
  if (score < 50) return 'good'
  if (score < 75) return 'strong'
  return 'very_strong'
}

export function strengthOf(s: { lastInteractionAt: Date | null; last90Days: number; inbound: number; outbound: number; meetings: number }, now: Date): Strength {
  if (s.lastInteractionAt === null) return { score: 0, band: 'none' }
  const days = Math.max(0, (now.getTime() - s.lastInteractionAt.getTime()) / DAY)
  const r = Math.pow(0.5, days / RECENCY_HALF_LIFE_DAYS)
  const f = Math.min(1, Math.log(1 + Math.max(0, s.last90Days)) / Math.log(1 + FREQUENCY_FULL_AT))
  const w = s.meetings > 0 || (s.inbound > 0 && s.outbound > 0) ? 1 : 0.5
  const score = Math.round(100 * (0.5 * r + 0.5 * f) * w)
  return { score, band: bandOf(score) }
}

/** One record's signals from the summaries of its addresses (any order; addresses not in `byAddress` count nothing). */
export function combine(addresses: readonly string[], byAddress: ReadonlyMap<string, InteractionSummary>, now: Date): RecordSignals {
  let lastInteractionAt: Date | null = null
  let nextMeetingAt: Date | null = null
  let last30Days = 0
  let last90Days = 0
  let inbound = 0
  let outbound = 0
  let meetings = 0
  const members = new Map<string, KnowsBest>()
  for (const address of new Set(addresses)) {
    const s = byAddress.get(address)
    if (!s) continue
    if (s.lastInteractionAt && (!lastInteractionAt || s.lastInteractionAt > lastInteractionAt)) lastInteractionAt = s.lastInteractionAt
    if (s.nextMeetingAt && (!nextMeetingAt || s.nextMeetingAt < nextMeetingAt)) nextMeetingAt = s.nextMeetingAt
    last30Days += s.last30Days
    last90Days += s.last90Days
    inbound += s.inbound
    outbound += s.outbound
    meetings += s.meetings
    for (const m of s.members) {
      const held = members.get(m.memberUserId)
      if (!held) members.set(m.memberUserId, { memberId: m.memberUserId, count: m.count, lastAt: m.lastAt })
      else members.set(m.memberUserId, { memberId: m.memberUserId, count: held.count + m.count, lastAt: m.lastAt > held.lastAt ? m.lastAt : held.lastAt })
    }
  }
  const knowsBest = [...members.values()]
    .sort((a, b) => b.count - a.count || b.lastAt.getTime() - a.lastAt.getTime() || (a.memberId < b.memberId ? -1 : 1))
    .slice(0, KNOWS_BEST_MAX)
  return {
    lastInteractionAt,
    nextMeetingAt,
    last30Days,
    last90Days,
    inbound,
    outbound,
    meetings,
    strength: strengthOf({ lastInteractionAt, last90Days, inbound, outbound, meetings }, now),
    knowsBest,
  }
}
