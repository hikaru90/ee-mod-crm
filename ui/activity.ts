import type { TimelineItem } from 'eigen-sdk/official/ui'
import type { ActorWire, AttributeWire, HistoryWire, NoteWire } from './wire'

/**
 * A record's activity from what the CRM keeps (pure): its notes and every stage it moved through
 * (crm.record_value_history of its status attributes, and of its list entries' stages) as the kit's
 * timeline; every other value it held as the "Changes" list. Mail, meetings and calls are the owning
 * modules' (the ledger gives counts only: the highlights).
 */

export type ActivityWords = {
  /** "Deal stage: Won". */
  stageTo: (p: { attribute: string; to: string }) => string
  /** "Sales · Stage: Won". */
  listStageTo: (p: { list: string; attribute: string; to: string }) => string
  /** "From Lead". */
  stageFrom: (p: { from: string }) => string
  untitledNote: string
  actor: (a: ActorWire) => string
  yes: string
  no: string
  unknownMember: string
  untitled: string
}

/** One status attribute's history: on the record (list null) or on the record's entry in a list. */
export type StageHistory = { attribute: AttributeWire; history: HistoryWire; list: { id: string; title: string } | null }

const titleOf = (v: unknown): string | null => (v && typeof v === 'object' && 'title' in v ? ((v as { title: string | null }).title ?? null) : null)

/** The first line of a note as its title when it has none (at most 80 characters). */
export function noteTitle(n: Pick<NoteWire, 'title' | 'body'>, untitled: string): string {
  if (n.title) return n.title
  const line = n.body.split('\n').map((l) => l.replace(/^#+\s*/, '').trim()).find((l) => l !== '')
  if (!line) return untitled
  return line.length > 80 ? `${line.slice(0, 79)}…` : line
}

/** The timeline: notes, and each stage a record (or its entry in a list) was moved to, with where from. */
export function timelineOf(notes: readonly NoteWire[], stages: readonly StageHistory[], words: ActivityWords): TimelineItem[] {
  const items: TimelineItem[] = notes.map((n) => ({
    id: `note:${n.id}`,
    kind: 'note' as const,
    at: n.createdAt,
    title: noteTitle(n, words.untitledNote),
    by: words.actor(n.createdBy),
    detail: n.title ? n.body : null,
  }))
  for (const s of stages) {
    s.history.values.forEach((v, i) => {
      const to = titleOf(v.value)
      if (to === null) return
      const from = titleOf(s.history.values[i + 1]?.value)
      items.push({
        id: `stage:${s.list?.id ?? 'record'}:${s.attribute.slug}:${i}`,
        kind: 'stage',
        at: v.setAt,
        title: s.list ? words.listStageTo({ list: s.list.title, attribute: s.attribute.title, to }) : words.stageTo({ attribute: s.attribute.title, to }),
        by: words.actor(v.setBy),
        detail: from ? words.stageFrom({ from }) : null,
      })
    })
  }
  return items.sort((a, b) => b.at.localeCompare(a.at))
}

/** A value from crm.record_value_history as words (the attribute's type says its shape). */
export function historyValueText(a: AttributeWire, value: unknown, words: Pick<ActivityWords, 'yes' | 'no' | 'unknownMember' | 'untitled'>, locale: string): string {
  if (value === null || value === undefined) return ''
  const o = value as Record<string, unknown>
  switch (a.type) {
    case 'number':
      return new Intl.NumberFormat(locale).format(value as number)
    case 'currency':
      return o.amount === null ? '' : new Intl.NumberFormat(locale, { style: 'currency', currency: String(o.currency) }).format(o.amount as number)
    case 'checkbox':
      return value === true ? words.yes : words.no
    case 'select':
    case 'status':
      return String(o.title ?? '')
    case 'member':
      return String(o.name ?? words.unknownMember)
    case 'relation':
      return String(o.displayName ?? words.untitled)
    default:
      return String(value)
  }
}

export type Change = { id: string; attribute: string; value: string; by: string; at: string; current: boolean }

/** Every value the record's other attributes held, newest first (who set it, when, whether it holds now). */
export function changesOf(histories: ReadonlyArray<{ attribute: AttributeWire; history: HistoryWire }>, words: ActivityWords, locale: string): Change[] {
  const out: Change[] = []
  for (const { attribute, history } of histories) {
    if (attribute.type === 'status') continue
    history.values.forEach((v, i) =>
      out.push({
        id: `${attribute.slug}:${i}:${v.setAt}`,
        attribute: attribute.title,
        value: historyValueText(attribute, v.value, words, locale),
        by: words.actor(v.setBy),
        at: v.setAt,
        current: v.until === null,
      }),
    )
  }
  return out.sort((a, b) => b.at.localeCompare(a.at) || a.attribute.localeCompare(b.attribute))
}
