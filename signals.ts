import type { InteractionSummary } from 'eigen-sdk/official'

/**
 * The computed attributes of People and Companies, from the core's interaction ledger
 * (`interactionsOf(ctx).summaryOf`, one call per page of records, one key per record). No model:
 * arithmetic over observations (who, when, which direction), never a judgment of the person.
 *
 * A record's key: a person's email addresses; a company's domains (every address at them or a
 * subdomain) and its team's addresses (People on Companies.team). The ledger aggregates each key with
 * every exchange counted once (a mail to three people at Acme is one touch with Acme):
 *  - last interaction (latest), next meeting (earliest upcoming), touches in 30 / 90 days, inbound /
 *    outbound / meetings;
 *  - who knows them best: members by touches, then the latest touch; at most three (member ids; their
 *    names go through privacy mode where they are shown).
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

/** One record's signals from its key's aggregate (summaryOf: each exchange once per record), or nothing observed. */
export function signalsFrom(s: Omit<InteractionSummary, 'address'> | null, now: Date): RecordSignals {
  const sum = s ?? { lastInteractionAt: null, nextMeetingAt: null, last30Days: 0, last90Days: 0, inbound: 0, outbound: 0, internal: 0, meetings: 0, members: [] }
  const knowsBest = sum.members
    .map((m): KnowsBest => ({ memberId: m.memberUserId, count: m.count, lastAt: m.lastAt }))
    .sort((a, b) => b.count - a.count || b.lastAt.getTime() - a.lastAt.getTime() || (a.memberId < b.memberId ? -1 : 1))
    .slice(0, KNOWS_BEST_MAX)
  return {
    lastInteractionAt: sum.lastInteractionAt,
    nextMeetingAt: sum.nextMeetingAt,
    last30Days: sum.last30Days,
    last90Days: sum.last90Days,
    inbound: sum.inbound,
    outbound: sum.outbound,
    meetings: sum.meetings,
    strength: strengthOf(sum, now),
    knowsBest,
  }
}
