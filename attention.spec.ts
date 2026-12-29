import { describe, expect, it } from 'vitest'
import { attentionOf, ATTENTIONS, dayIn, nextStepOf } from './attention'
import { AUTO_STAGE_COLORS } from './colors'
import { EMPTY_DATA, type Attribute, type AttributeType, type StoredValue, type ValueData } from './types'

const TODAY = '2026-12-15'
const AT = new Date('2026-12-15T10:00:00.000Z')

describe('what needs attention about a deal', () => {
  it('overdue, then due today, then no next step; nothing when it is fine', () => {
    const of = (step: string | null | undefined, on: string | null, closed = false) => attentionOf({ step, on, closed }, TODAY)
    expect(of('Call', '2026-12-14')).toBe('overdue')
    expect(of('Call', '2026-12-15')).toBe('due_today')
    expect(of('Call', '2026-12-16')).toBeNull()
    expect(of('Call', null)).toBeNull()
    expect(of(null, null)).toBe('no_next_step')
    expect(of('  ', '2026-12-16')).toBe('no_next_step')
    // The date speaks first, also without a text.
    expect(of(null, '2026-12-14')).toBe('overdue')
    expect(of(null, '2026-12-15')).toBe('due_today')
    // No such field: nothing is missing.
    expect(of(undefined, null)).toBeNull()
  })

  it('a closed deal has none, whatever its next step says', () => {
    for (const on of ['2026-12-14', '2026-12-15', null]) expect(attentionOf({ step: null, on, closed: true }, TODAY)).toBeNull()
  })

  it('its colours are the ones no new stage gets by itself', () => {
    expect(ATTENTIONS.map((a) => a.color)).toEqual(['red', 'orange', 'yellow'])
    for (const a of ATTENTIONS) expect(AUTO_STAGE_COLORS).not.toContain(a.color)
  })
})

describe('a deal’s next step', () => {
  const attr = (slug: string, type: AttributeType, options: Attribute['options'] = []): Attribute => ({ id: `a-${slug}`, objectId: 'o', listId: null, slug, title: slug, type, multi: false, unique: false, required: false, standard: false, locked: false, config: {}, position: 0, archivedAt: null, createdAt: AT, options })
  const value = (slug: string, data: Partial<ValueData>): StoredValue => ({ id: slug, attributeId: `a-${slug}`, recordId: 'r', entryId: null, data: { ...EMPTY_DATA, ...data }, uniqueKey: null, activeFrom: AT, activeUntil: null, setBy: { kind: 'member', id: 'anna' } })
  const option = (id: string, title: string, closed: boolean) => ({ id, attributeId: 'a-stage', title, color: null, closed, position: 0, archivedAt: null })

  it('reads the two fields; closed is what the company marked, never a title', () => {
    const attrs = [attr('stage', 'status', [option('o1', 'Won', false), option('o2', 'Parked', true)]), attr('next_step', 'text'), attr('next_step_on', 'date')]
    const values = [value('next_step', { text: 'Call' }), value('next_step_on', { date: TODAY })]
    expect(nextStepOf(attrs, [...values, value('stage', { optionId: 'o1' })])).toEqual({ step: 'Call', on: TODAY, closed: false })
    expect(nextStepOf(attrs, [value('stage', { optionId: 'o2' })])).toEqual({ step: null, on: null, closed: true })
  })

  it('a company’s own field with the slug but another type is not used', () => {
    const attrs = [attr('next_step', 'select'), attr('next_step_on', 'text')]
    expect(nextStepOf(attrs, [value('next_step_on', { text: '2020-01-01' })])).toEqual({ step: undefined, on: null, closed: false })
  })
})

it('a moment’s calendar day is the one of the time zone', () => {
  const late = new Date('2026-12-15T23:30:00.000Z')
  expect([dayIn('UTC', late), dayIn('Europe/Berlin', late), dayIn('America/New_York', late)]).toEqual(['2026-12-15', '2026-12-16', '2026-12-15'])
  expect(() => dayIn('Mars/Base', late)).toThrow()
})
