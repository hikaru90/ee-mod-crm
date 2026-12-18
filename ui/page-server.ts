import { randomUUID } from 'node:crypto'
import { error, fail, type ActionFailure } from '@sveltejs/kit'
import { pageHost, readerLocale, toolErrorCode, type Locale, type PageErrorReport, type RegistryCall } from 'eigen-sdk/official'
import { crmMessages, type CrmMessageKey } from '../messages'
import type { ModuleRequestEvent } from 'eigen-sdk/official/ui/types'

/**
 * What the CRM pages (/m/crm, a record, the attributes) share on the server: the signed-in member as
 * a registry caller, and running a crm.* tool as them. The pages are clients of the tools only, so
 * the `ee` CLI, MCP and the agent do exactly what a click does.
 */

/** `locale`: the language the signed-in member reads (coreApi 1.12.0 readerLocale). */
export type Caller = { ctx: RegistryCall; admin: boolean; locale: Locale }

export async function member(event: { locals: ModuleRequestEvent['locals']; request: Request }): Promise<Caller> {
  const { locals } = event
  const locale = await readerLocale(event)
  if (!locals.user) error(401, crmMessages.t('crm_err_sign_in', locale))
  const m = await pageHost().member(locals.user.id)
  if (!m) error(403, crmMessages.t('crm_err_members_only', locale))
  return { ctx: { principal: { id: m.id, kind: 'human', roles: m.roles }, requestId: randomUUID() }, admin: m.admin, locale }
}

export async function run<T>(ctx: RegistryCall, tool: string, input: Record<string, unknown>): Promise<T> {
  return (await pageHost().run(tool, input, ctx)) as T
}

/** The CRM is not in the company's plan (the tools refuse with the plan's `plan_limit`). */
export const isPlanLimit = (err: unknown): boolean => toolErrorCode(err) === 'plan_limit'

/** The page's calm "CRM is part of the plan" state: the plan's own sentence. */
export type PlanGate = { message: string }

/**
 * A page load's reads; a `plan_limit` refusal becomes the plan gate state (the page shows the
 * upgrade), anything else is thrown as it is.
 */
export async function orGate<T>(read: () => Promise<T>): Promise<{ gate: null; value: T } | { gate: PlanGate; value: null }> {
  try {
    return { gate: null, value: await read() }
  } catch (err) {
    if (!isPlanLimit(err)) throw err
    return { gate: { message: (err as Error).message }, value: null }
  }
}

/** An action's refusal as the page shows it (the one error shape), with the action's name. */
export type ActionRefusal = PageErrorReport & { action: string }

type Done<T> = { ok: true; value: T } | { ok: false; failure: ActionFailure<ActionRefusal> }

/** An action's tool call: a refusal (its message says what to do) is shown; anything else is a crash. */
export async function act<T>(action: string, attempted: CrmMessageKey, tool: string, input: Record<string, unknown>, caller: Caller): Promise<Done<T>> {
  try {
    return { ok: true, value: await run<T>(caller.ctx, tool, input) }
  } catch (err) {
    if (toolErrorCode(err) === null) throw err
    const report = pageHost().errorReport(err, { attempted: crmMessages.t(attempted, caller.locale), tool, input, plain: () => (err as Error).message })
    const refusal: ActionRefusal = { action, ...report }
    return { ok: false, failure: fail(400, refusal) }
  }
}

/**
 * The action's input: the page posts one `payload` field with JSON (an edit's value, a view, a CSV).
 * A body that is no JSON object is the page's own bug: a 400, never a guess.
 */
export async function payload(request: Request): Promise<Record<string, unknown>> {
  const form = await request.formData()
  const raw = form.get('payload')
  if (typeof raw !== 'string') error(400, 'The CRM page sent no payload.')
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    error(400, 'The CRM page sent a payload that is not JSON.')
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) error(400, 'The CRM page sent a payload that is not an object.')
  return parsed as Record<string, unknown>
}

/** A payload field that must be a non-empty string (an id, a slug). */
export function text(p: Record<string, unknown>, name: string): string {
  const v = p[name]
  if (typeof v !== 'string' || v === '') error(400, `The CRM page sent no ${name}.`)
  return v
}

/** A payload field that must be a list of non-empty strings (the ids of a bulk action). */
export function texts(p: Record<string, unknown>, name: string): string[] {
  const v = p[name]
  if (!Array.isArray(v) || v.length === 0 || !v.every((x) => typeof x === 'string' && x !== '')) error(400, `The CRM page sent no ${name}.`)
  if (v.length > 500) error(400, `At most 500 ${name} at once.`)
  return v as string[]
}

/** A payload field that must be an object (values, a filter), or absent. */
export function object(p: Record<string, unknown>, name: string): Record<string, unknown> | undefined {
  const v = p[name]
  if (v === undefined) return undefined
  if (typeof v !== 'object' || v === null || Array.isArray(v)) error(400, `The CRM page sent ${name} that is not an object.`)
  return v as Record<string, unknown>
}

/** A plain form's field (the attributes page posts ordinary forms): '' when absent. */
export function field(form: FormData, name: string): string {
  const v = form.get(name)
  return typeof v === 'string' ? v : ''
}

/** A textarea's lines, trimmed, empty ones dropped (options, stages). */
export function lines(form: FormData, name: string): string[] {
  return field(form, name)
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l !== '')
}
