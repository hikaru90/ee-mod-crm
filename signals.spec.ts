import { describe, expect, it } from 'vitest'
import type { InteractionSummary } from 'eigen-sdk/official'
import { bandOf, signalsFrom, strengthOf } from './signals'

const NOW = new Date('2026-12-15T12:00:00.000Z')
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000)

const summary = (address: string, over: Partial<InteractionSummary> = {}): InteractionSummary => ({
  address,
  lastInteractionAt: null,
  nextMeetingAt: null,
  last30Days: 0,
  last90Days: 0,
  inbound: 0,
  outbound: 0,
  internal: 0,
  meetings: 0,
  members: [],
  ...over,
})

describe('connection strength (recency × frequency × two-way)', () => {
  it('is 0 / none without any interaction', () => {
    expect(strengthOf({ lastInteractionAt: null, last90Days: 0, inbound: 0, outbound: 0, meetings: 0 }, NOW)).toEqual({ score: 0, band: 'none' })
  })

  it('follows the documented formula', () => {
    // r = 0.5^(2/30) = 0.95484, f = ln 4 / ln 31 = 0.40370, w = 1 → round(100 × (0.47742 + 0.20185)) = 68
    expect(strengthOf({ lastInteractionAt: daysAgo(2), last90Days: 3, inbound: 1, outbound: 1, meetings: 0 }, NOW)).toEqual({ score: 68, band: 'strong' })
    // one-way only halves it
    expect(strengthOf({ lastInteractionAt: daysAgo(2), last90Days: 3, inbound: 0, outbound: 3, meetings: 0 }, NOW)).toEqual({ score: 34, band: 'good' })
    // a meeting counts as two-way
    expect(strengthOf({ lastInteractionAt: daysAgo(2), last90Days: 3, inbound: 0, outbound: 2, meetings: 1 }, NOW).score).toBe(68)
  })

  it('reaches 100 at today with 30 touches in 90 days, decays by half every 30 days of silence', () => {
    expect(strengthOf({ lastInteractionAt: NOW, last90Days: 30, inbound: 1, outbound: 1, meetings: 0 }, NOW).score).toBe(100)
    expect(strengthOf({ lastInteractionAt: NOW, last90Days: 300, inbound: 1, outbound: 1, meetings: 0 }, NOW).score).toBe(100)
    // 30 days silent, nothing in the last 90 days counted: r = 0.5, f = 0
    expect(strengthOf({ lastInteractionAt: daysAgo(30), last90Days: 0, inbound: 1, outbound: 1, meetings: 0 }, NOW).score).toBe(25)
    // a future last interaction (clock skew) counts as now, never above 100
    expect(strengthOf({ lastInteractionAt: new Date(NOW.getTime() + 3_600_000), last90Days: 30, inbound: 1, outbound: 1, meetings: 0 }, NOW).score).toBe(100)
  })

  it('bands at 25, 50, 75', () => {
    expect([0, 1, 24, 25, 49, 50, 74, 75, 100].map(bandOf)).toEqual(['none', 'weak', 'weak', 'good', 'good', 'strong', 'strong', 'very_strong', 'very_strong'])
  })
})

describe('signalsFrom: one record from its key’s aggregate', () => {
  it('takes the aggregate as it is and ranks who knows them best: most touches, then the latest; three at most', () => {
    const { address: _a, ...agg } = summary('-', {
      lastInteractionAt: daysAgo(1),
      nextMeetingAt: daysAgo(-1),
      last30Days: 3,
      last90Days: 5,
      inbound: 2,
      outbound: 1,
      members: [
        { memberUserId: 'anna', count: 3, lastAt: daysAgo(5) },
        { memberUserId: 'ben', count: 3, lastAt: daysAgo(1) },
        { memberUserId: 'dan', count: 1, lastAt: daysAgo(3) },
        { memberUserId: 'cara', count: 1, lastAt: daysAgo(2) },
      ],
    })
    const s = signalsFrom(agg, NOW)
    expect(s.lastInteractionAt).toEqual(daysAgo(1))
    expect(s.nextMeetingAt).toEqual(daysAgo(-1))
    expect([s.last30Days, s.last90Days, s.inbound, s.outbound, s.meetings]).toEqual([3, 5, 2, 1, 0])
    // anna and ben both 3: ben's latest touch is the more recent; then cara (2 days) before dan (3 days)
    expect(s.knowsBest.map((k) => [k.memberId, k.count])).toEqual([['ben', 3], ['anna', 3], ['cara', 1]])
    expect(s.strength.band).not.toBe('none')
  })

  it('no aggregate → nothing observed', () => {
    expect(signalsFrom(null, NOW)).toMatchObject({ lastInteractionAt: null, nextMeetingAt: null, last30Days: 0, knowsBest: [], strength: { score: 0, band: 'none' } })
  })
})
