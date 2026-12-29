import type { CrmMessageKey } from './messages'
import type { Attribute, StoredValue } from './types'

/**
 * A deal's status hint (the computed attribute `attention`): what needs doing about it, from its next step
 * and nothing else. A deal that is fine, or whose stage is closed (won, lost), has none. Structure only: a
 * date compared with today, an empty field, and the stages the company marked closed (AttributeOption.closed;
 * never read from a stage's title). The colours are the ones no new stage gets by itself (colors.ts).
 */
export const ATTENTION_OBJECT = 'deals'
export const NEXT_STEP_SLUG = 'next_step'
export const NEXT_STEP_ON_SLUG = 'next_step_on'

export const ATTENTIONS = [
  { id: 'overdue', titleKey: 'crm_attention_overdue', color: 'red' },
  { id: 'due_today', titleKey: 'crm_attention_due_today', color: 'orange' },
  { id: 'no_next_step', titleKey: 'crm_attention_no_next_step', color: 'yellow' },
] as const satisfies ReadonlyArray<{ id: string; titleKey: CrmMessageKey; color: string }>
export type Attention = (typeof ATTENTIONS)[number]['id']

export type NextStep = {
  /** The next step's text; null: empty; undefined: the company has no such field, so nothing is missing. */
  step: string | null | undefined
  /** The day it is due (YYYY-MM-DD), or null. */
  on: string | null
  closed: boolean
}

/** What needs attention about a deal on this calendar day (YYYY-MM-DD, where the person asking lives), or null. */
export function attentionOf(d: NextStep, today: string): Attention | null {
  if (d.closed) return null
  if (d.on !== null && d.on < today) return 'overdue'
  if (d.on === today) return 'due_today'
  if (d.step !== undefined && (d.step === null || d.step.trim() === '')) return 'no_next_step'
  return null
}

/**
 * A deal's next step from its live attributes and current values. A field of the company's own that has the
 * slug but another type is not the next step and is not read. Closed: any of the deal's status attributes
 * stands on a closed stage.
 */
export function nextStepOf(attrs: readonly Attribute[], values: readonly StoredValue[]): NextStep {
  const valueOf = (a: Attribute | undefined) => (a ? values.find((v) => v.attributeId === a.id)?.data : undefined)
  const step = attrs.find((a) => a.slug === NEXT_STEP_SLUG && a.type === 'text')
  const on = attrs.find((a) => a.slug === NEXT_STEP_ON_SLUG && a.type === 'date')
  return {
    step: step ? (valueOf(step)?.text ?? null) : undefined,
    on: valueOf(on)?.date ?? null,
    closed: attrs.some((a) => a.type === 'status' && a.options.some((o) => o.closed && o.id === valueOf(a)?.optionId)),
  }
}

/** The calendar day (YYYY-MM-DD) of a moment in a time zone; an unknown zone throws. */
export function dayIn(timeZone: string, at: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at)
}
