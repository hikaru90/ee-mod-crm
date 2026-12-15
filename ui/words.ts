import { messageFns } from 'eigen-sdk/official'
import { uiLocale } from 'eigen-sdk/official/ui'
import { crmMessages } from '../messages'
import type { MapContext, MapperWords, StrengthBand } from './mapper'

/** The CRM's own strings in the page's language (messages.ts), read at every call. */
export const m = messageFns(crmMessages, uiLocale)

const BAND: Record<StrengthBand, () => string> = {
  none: () => m.crm_band_none(),
  weak: () => m.crm_band_weak(),
  good: () => m.crm_band_good(),
  strong: () => m.crm_band_strong(),
  very_strong: () => m.crm_band_very_strong(),
}

export function mapperWords(): MapperWords {
  return {
    untitled: m.crm_untitled(),
    unknownMember: m.crm_unknown_member(),
    unknownRecord: m.crm_unknown_record(),
    archivedOption: (title) => m.crm_archived_option({ title }),
    band: (b) => BAND[b](),
    strengthLine: (p) => m.crm_strength_line(p),
    strengthNever: m.crm_strength_never(),
    touches: (count) => (count === 1 ? m.crm_touches_one() : m.crm_touches_other({ count })),
    knowsBest: (p) => m.crm_knows_best_entry(p),
  }
}

/** The mapper's context for one render: the words, the page's language, now. */
export function mapContext(): MapContext {
  return { words: mapperWords(), locale: uiLocale(), now: new Date() }
}

/** Who did something, as the activity names them (a member by name; the AI; the CRM itself). */
export function actorName(a: { kind: 'member' | 'ai' | 'system'; name: string | null }): string {
  if (a.kind === 'system') return m.crm_by_system()
  if (a.kind === 'ai') return a.name ?? m.crm_by_ai()
  return a.name ?? m.crm_unknown_member()
}
