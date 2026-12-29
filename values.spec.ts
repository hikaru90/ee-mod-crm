import { describe, expect, it } from 'vitest'
import { isDay, parseValue, rawList, sameData } from './values'
import type { Attribute, AttributeType } from './types'

const AT = new Date('2026-12-15T10:00:00.000Z')
const attr = (type: AttributeType, over: Partial<Attribute> = {}): Attribute => ({
  id: `a-${type}`,
  objectId: 'o',
  listId: null,
  slug: type,
  title: type,
  type,
  multi: false,
  unique: false,
  required: false,
  standard: false,
  locked: false,
  config: {},
  position: 0,
  archivedAt: null,
  createdAt: AT,
  options: [],
  ...over,
})
const ctx = { isMember: (id: string) => id === 'anna' }
const data = (a: Attribute, raw: unknown) => parseValue(a, raw, ctx).data

describe('typed values', () => {
  it('each type writes as documented and lands in its one column', () => {
    expect(data(attr('text'), '  Hi  ').text).toBe('Hi')
    expect(data(attr('number'), 3.5).number).toBe(3.5)
    expect(data(attr('currency', { config: { currency: 'EUR' } }), 10.006)).toMatchObject({ number: 10.01, currency: 'EUR' })
    expect(data(attr('date'), '2026-02-28').date).toBe('2026-02-28')
    expect(data(attr('checkbox'), false).bool).toBe(false)
    expect(data(attr('member'), 'anna').memberId).toBe('anna')
    expect(data(attr('relation'), '7B0E2C1E-1111-4222-8333-944455556666').refRecordId).toBe('7b0e2c1e-1111-4222-8333-944455556666')
    expect(data(attr('email'), 'Ada@ACME.com').text).toBe('ada@acme.com')
    expect(data(attr('phone'), '+49 (30) 123-45').text).toBe('+49 (30) 123-45')
    expect(data(attr('url'), 'https://acme.com/a b').text).toBe('https://acme.com/a%20b')
    expect(data(attr('domain'), 'https://www.shop.acme.co.uk/x').text).toBe('acme.co.uk')
    expect(data(attr('domain'), 'gmail.com').text).toBe('gmail.com')
  })

  it('options by id or exact title (case-insensitive), never archived ones', () => {
    const a = attr('status', {
      options: [
        { id: 'o1', attributeId: 'a', title: 'Lead', color: null, closed: false, position: 0, archivedAt: null },
        { id: 'o2', attributeId: 'a', title: 'Old', color: null, closed: false, position: 1, archivedAt: AT },
      ],
    })
    expect(data(a, 'lead').optionId).toBe('o1')
    expect(data(a, 'o1').optionId).toBe('o1')
    expect(() => data(a, 'o2')).toThrow(/archived/)
    expect(() => data(a, 'Old')).toThrow(/no option "Old"/)
  })

  it('refuses wrong values, saying what is wrong', () => {
    expect(() => data(attr('text'), '   ')).toThrow(/empty value/)
    expect(() => data(attr('number'), Number.NaN)).toThrow(/number/)
    expect(() => data(attr('date'), '2026-02-30')).toThrow(/YYYY-MM-DD/)
    expect(() => data(attr('checkbox'), 'yes')).toThrow(/true or false/)
    expect(() => data(attr('member'), 'stranger')).toThrow(/not a member/)
    expect(() => data(attr('relation'), 'acme')).toThrow(/record id/)
    expect(() => data(attr('email'), 'nope')).toThrow(/not an email address/)
    expect(() => data(attr('phone'), 'call me')).toThrow(/not a phone number/)
    expect(() => data(attr('url'), 'ftp://x.de')).toThrow(/http and https/)
    expect(() => data(attr('domain', { unique: true }), 'ada@gmail.com')).toThrow(/free-mail/)
    expect(() => data(attr('ai'), 'x')).toThrow(/AI attribute/)
  })

  it('unique keys, list shapes and equality', () => {
    expect(parseValue(attr('email', { unique: true }), 'A@b.de', ctx).uniqueKey).toBe('a@b.de')
    expect(parseValue(attr('email'), 'A@b.de', ctx).uniqueKey).toBeNull()
    expect(rawList(attr('email', { multi: true }), ['a@b.de', 'c@d.de'])).toHaveLength(2)
    expect(rawList(attr('text'), null)).toEqual([])
    expect(() => rawList(attr('text'), ['a', 'b'])).toThrow(/holds one value/)
    expect(sameData(data(attr('text'), 'x'), data(attr('text'), 'x'))).toBe(true)
    expect(isDay('2028-02-29')).toBe(true)
    expect(isDay('2027-02-29')).toBe(false)
  })
})
