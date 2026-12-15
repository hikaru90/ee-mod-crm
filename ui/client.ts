import { deserialize } from 'eigen-sdk/official/ui'
import type { ActionRefusal } from './page-server'

/**
 * The CRM pages' calls to their own form actions from code (an inline edit, a board move, a load
 * more): one `payload` field with JSON, the action's answer read back as SvelteKit's enhance does.
 * Each action runs one crm.* tool as the signed-in member (page-server.ts); a refusal comes back as
 * an ActionError with the one error shape, never swallowed.
 */
export class ActionError extends Error {
  constructor(readonly refusal: ActionRefusal) {
    super(refusal.error)
    this.name = 'ActionError'
  }
  /** The tool's refusal code (`plan_limit`, `invalid_input`, …). */
  get code(): string | null {
    return this.refusal.agent.code ?? null
  }
}

export async function post<T>(action: string, body: Record<string, unknown>): Promise<T> {
  const form = new FormData()
  form.set('payload', JSON.stringify(body))
  const res = await fetch(`?/${action}`, { method: 'POST', body: form, headers: { accept: 'application/json', 'x-sveltekit-action': 'true' } })
  const result = deserialize(await res.text())
  if (result.type === 'success') return (result.data as { value: T }).value
  if (result.type === 'failure') throw new ActionError(result.data as ActionRefusal)
  if (result.type === 'redirect') throw new Error(`crm: ?/${action} answered with a redirect to ${result.location}`)
  throw result.error instanceof Error ? result.error : new Error(`crm: ?/${action} failed (${JSON.stringify(result.error)})`)
}

/** What a failed call shows: the server's report when it sent one, else the browser's error. */
export type Shown = { error: string; agent: ActionRefusal['agent'] | null; attempted: string; planLimit: boolean }

export function shownOf(err: unknown, attempted: string): Shown {
  if (err instanceof ActionError) return { error: err.refusal.error, agent: err.refusal.agent, attempted, planLimit: err.code === 'plan_limit' }
  return { error: err instanceof Error ? err.message : String(err), agent: null, attempted, planLimit: false }
}

/** Hands the browser a text file to save (the CSV export). */
export function download(name: string, text: string, type = 'text/csv;charset=utf-8'): void {
  const url = URL.createObjectURL(new Blob([text], { type }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.append(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}
