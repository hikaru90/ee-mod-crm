import { normalizeEmailAddress } from 'eigen-sdk/official'
import { normalizeDomain, organisationDomainOf } from 'eigen-sdk/official/hostname'
import { EMPTY_DATA, type Attribute, type AttributeType, type ValueData } from './types'

/**
 * Typed values (structure only): what a value of each attribute type looks like when a caller writes
 * it, how it is stored (one column of ValueData per type), and its unique key. A wrong value throws a
 * plain Error whose message says what is wrong; the tools answer it as `invalid_input`.
 *
 * | type | write as | stored in |
 * |---|---|---|
 * | text | a string (trimmed, not empty) | text |
 * | number | a finite number | number |
 * | currency | a finite number, in the attribute's currency | number + currency |
 * | date | `YYYY-MM-DD` | date |
 * | checkbox | true / false | bool |
 * | select, status | an option's id or its exact title (case-insensitive); never an archived option | optionId |
 * | member | a member's user id | memberId |
 * | relation | a record id of the related object | refRecordId |
 * | email | an email address (normalised: lower case) | text |
 * | phone | a phone number as written (digits, spaces, + ( ) - . /) | text |
 * | url | an http(s) URL | text |
 * | domain | a domain, host, URL or address → its registrable domain; a unique one (Companies' domains) never a free-mail domain | text |
 */

/** The ValueData field a type is stored in. */
export const COLUMN_OF: Record<Exclude<AttributeType, 'ai'>, keyof ValueData> = {
  text: 'text',
  number: 'number',
  currency: 'number',
  date: 'date',
  checkbox: 'bool',
  select: 'optionId',
  status: 'optionId',
  member: 'memberId',
  relation: 'refRecordId',
  email: 'text',
  phone: 'text',
  url: 'text',
  domain: 'text',
}

export function columnOf(type: AttributeType): keyof ValueData {
  if (type === 'ai') throw new Error('AI attributes hold no values yet.')
  return COLUMN_OF[type]
}

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/
const PHONE = /^\+?[0-9 ()./-]{3,40}$/
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const TEXT_MAX = 10_000

/** A calendar day `YYYY-MM-DD` that exists (2026-02-30 does not). */
export function isDay(s: string): boolean {
  const m = DAY.exec(s)
  if (!m) return false
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])))
  return d.toISOString().slice(0, 10) === s
}

export const isUuid = (s: string) => UUID.test(s)

export type ParseContext = {
  /** Whether a user id is a member of the company now (member attributes). */
  isMember: (id: string) => boolean
}

export type ParsedValue = { data: ValueData; uniqueKey: string | null }

const label = (a: Attribute) => `${a.title} (${a.slug})`

function asString(a: Attribute, raw: unknown): string {
  if (typeof raw !== 'string') throw new Error(`${label(a)} takes text, not ${JSON.stringify(raw)}.`)
  const s = raw.trim()
  if (s === '') throw new Error(`${label(a)}: an empty value; write null to clear it.`)
  if (s.length > TEXT_MAX) throw new Error(`${label(a)}: at most ${TEXT_MAX} characters.`)
  return s
}

/** The option a select/status value names: by id, else by exact title (case-insensitive); archived ones refused. */
export function optionOf(a: Attribute, raw: string): string {
  const live = a.options.filter((o) => o.archivedAt === null)
  const byId = a.options.find((o) => o.id === raw)
  if (byId) {
    if (byId.archivedAt) throw new Error(`${label(a)}: the option "${byId.title}" is archived.`)
    return byId.id
  }
  const wanted = raw.trim().toLowerCase()
  const byTitle = live.filter((o) => o.title.toLowerCase() === wanted)
  if (byTitle.length === 1) return byTitle[0]!.id
  throw new Error(`${label(a)} has no option "${raw}" (options: ${live.map((o) => o.title).join(', ') || 'none'}).`)
}

/** One value of `a` from what a caller wrote. Relations are checked for existence by the caller (write.ts). */
export function parseValue(a: Attribute, raw: unknown, ctx: ParseContext): ParsedValue {
  const data: ValueData = { ...EMPTY_DATA }
  switch (a.type) {
    case 'ai':
      throw new Error(`${label(a)} is an AI attribute; AI attributes are not written by hand.`)
    case 'text':
      data.text = asString(a, raw)
      break
    case 'number':
      if (typeof raw !== 'number' || !Number.isFinite(raw)) throw new Error(`${label(a)} takes a number.`)
      data.number = raw
      break
    case 'currency': {
      if (typeof raw !== 'number' || !Number.isFinite(raw)) throw new Error(`${label(a)} takes an amount (a number) in ${a.config.currency}.`)
      if (!a.config.currency) throw new Error(`${label(a)} has no currency set.`)
      data.number = Math.round(raw * 100) / 100
      data.currency = a.config.currency
      break
    }
    case 'date': {
      const s = asString(a, raw)
      if (!isDay(s)) throw new Error(`${label(a)} takes a day as YYYY-MM-DD, not "${s}".`)
      data.date = s
      break
    }
    case 'checkbox':
      if (typeof raw !== 'boolean') throw new Error(`${label(a)} takes true or false.`)
      data.bool = raw
      break
    case 'select':
    case 'status':
      data.optionId = optionOf(a, asString(a, raw))
      break
    case 'member': {
      const id = asString(a, raw)
      if (!ctx.isMember(id)) throw new Error(`${label(a)}: ${id} is not a member of this company.`)
      data.memberId = id
      break
    }
    case 'relation': {
      const id = asString(a, raw)
      if (!isUuid(id)) throw new Error(`${label(a)} takes a record id, not "${id}".`)
      data.refRecordId = id.toLowerCase()
      break
    }
    case 'email': {
      const s = asString(a, raw)
      try {
        data.text = normalizeEmailAddress(s)
      } catch {
        throw new Error(`${label(a)}: "${s}" is not an email address.`)
      }
      break
    }
    case 'phone': {
      const s = asString(a, raw)
      if (!PHONE.test(s) || s.replace(/\D/g, '').length < 3) throw new Error(`${label(a)}: "${s}" is not a phone number.`)
      data.text = s
      break
    }
    case 'url': {
      const s = asString(a, raw)
      let u: URL
      try {
        u = new URL(s)
      } catch {
        throw new Error(`${label(a)}: "${s}" is not a URL (like https://example.com).`)
      }
      if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error(`${label(a)}: only http and https links.`)
      data.text = u.toString()
      break
    }
    case 'domain': {
      const s = asString(a, raw)
      let d: string | null
      try {
        d = a.unique ? organisationDomainOf(s) : normalizeDomain(s)
      } catch {
        throw new Error(`${label(a)}: "${s}" is not a domain.`)
      }
      if (d === null) throw new Error(`${label(a)}: ${normalizeDomain(s)} is a free-mail domain; it names no company.`)
      data.text = d
      break
    }
  }
  return { data, uniqueKey: a.unique ? uniqueKeyOf(a, data) : null }
}

/** The key a unique attribute's value is held by: its text in lower case, or its number. */
export function uniqueKeyOf(a: Attribute, data: ValueData): string {
  const v = data[columnOf(a.type)]
  if (v === null) throw new Error(`${label(a)}: no value to key.`)
  return typeof v === 'string' ? v.toLowerCase() : String(v)
}

export function sameData(x: ValueData, y: ValueData): boolean {
  return (
    x.text === y.text &&
    x.number === y.number &&
    x.currency === y.currency &&
    x.date === y.date &&
    x.bool === y.bool &&
    x.optionId === y.optionId &&
    x.memberId === y.memberId &&
    x.refRecordId === y.refRecordId
  )
}

/** Normalises a written value list: one value or an array (multi only), null or [] = none. */
export function rawList(a: Attribute, raw: unknown): unknown[] {
  if (raw === null || raw === undefined) return []
  const list = Array.isArray(raw) ? raw : [raw]
  if (list.length > 1 && !a.multi) throw new Error(`${label(a)} holds one value; got ${list.length}.`)
  if (list.length > 500) throw new Error(`${label(a)}: at most 500 values.`)
  return list
}
