import {
  backgroundOf,
  brainEntitiesOf,
  companyOf,
  directoryOf,
  emailAudienceOf,
  interactionsOf,
  planOf,
  privacyOf,
  timeOf,
  type ContactsSync,
  type OfficialModuleContext,
} from 'eigen-sdk/official'
import { anchorPending, type AnchorRun } from './anchor'
import { PgCrmStore } from './db-store'
import { seedStandard } from './seed'
import { runSyncPass, type SyncPorts, type SyncRun } from './sync'
import type { CrmDeps } from './tools'
import type { CrmStore } from './types'

/**
 * The running module's wiring: official.ts binds the module context on every load (tools, start,
 * lifecycle) before anything uses it. All through the SDK context the core's module host injects:
 *  - store: the module's own tables on its own role (`ctx.data.db()`, asked where the query runs);
 *  - events: `ctx.events.emit` (types declared in published/shell.ts);
 *  - plan: `planOf(ctx)`, feature `crm`;
 *  - people: `directoryOf(ctx)` (members, former members, groups) and `privacyOf(ctx)` for names;
 *  - the interaction ledger: `interactionsOf(ctx).summaryOf` (one key per record);
 *  - where the person asking lives (`timeOf(ctx)`, else the company's zone): the day a next step is due;
 *  - the brain: `brainEntitiesOf(ctx)` (anchoring, anchor.ts) and `brain.entity_merge` through the
 *    registry as the person merging (record merge);
 *  - the sync (sync.ts): Contacts' port `contacts.sync` (`ctx.ports.get`, looked up at every use:
 *    `port_unavailable` while Contacts is off) and Email's audience (`emailAudienceOf(ctx)`).
 */

let bound: OfficialModuleContext | null = null
let seeded: Promise<void> | null = null

export function bindCrm(ctx: OfficialModuleContext): void {
  bound = ctx
}

function wired(): OfficialModuleContext {
  if (!bound) throw new Error('crm: the module context is not bound (official.ts binds it when the module loads)')
  return bound
}

/** The standard objects exist before anything reads or writes (once per process; retried after a failure). */
export function ensureSeeded(store: CrmStore): Promise<void> {
  seeded ??= seedStandard(store, new Date()).catch((err: unknown) => {
    seeded = null
    throw err
  })
  return seeded
}

function syncPorts(ctx: OfficialModuleContext): SyncPorts {
  return {
    contacts: () => ctx.ports.get<ContactsSync>('contacts.sync'),
    audience: () => emailAudienceOf(ctx),
  }
}

export async function crmDeps(): Promise<CrmDeps> {
  const ctx = wired()
  const store = new PgCrmStore(ctx.data.db())
  await ensureSeeded(store)
  return {
    now: () => new Date(),
    store,
    emit: (type, payload) => ctx.events.emit(type, payload),
    planIncludes: () => planOf(ctx).includes('crm'),
    assertPlan: () => planOf(ctx).assertIncluded('crm'),
    people: {
      members: async () => (await directoryOf(ctx).members()).map((m) => ({ id: m.id, name: m.name })),
      formerNames: () => directoryOf(ctx).formerMemberNames(),
      groups: () => directoryOf(ctx).groups(),
      privacy: (viewerId) => privacyOf(ctx).forViewer(viewerId),
    },
    zoneOf: (personId) => timeOf(ctx).zoneOf(personId),
    summaryOf: (keys, now) => interactionsOf(ctx).summaryOf(keys, now),
    mergeBrainEntities: async (call, fromId, intoId) => {
      await ctx.registry.execute('brain.entity_merge', { fromId, intoId }, { principal: call.principal, requestId: call.requestId })
    },
    sync: syncPorts(ctx),
  }
}

/** One anchoring batch (the module's tick). */
export async function anchorTick(): Promise<AnchorRun> {
  const ctx = wired()
  const store = new PgCrmStore(ctx.data.db())
  await ensureSeeded(store)
  const brain = brainEntitiesOf(ctx)
  return anchorPending({
    store,
    now: () => new Date(),
    readerId: async () => {
      const owner = await companyOf(ctx).ownerId()
      if (!owner) throw new Error('crm: the company has no owner yet; anchoring reads the company brain as the owner')
      return owner
    },
    entityByIdentifier: (readerId, kind, value) => brain.entityByIdentifier(readerId, kind, value),
    attachIdentifier: (entityId, kind, value) => brain.attachIdentifier(entityId, kind, value, { by: null }),
    ensure: (input) => brain.ensure(input, { by: null }),
  })
}

/** One sync pass (the module's tick, after anchoring). */
export async function syncTick(): Promise<SyncRun> {
  const ctx = wired()
  const store = new PgCrmStore(ctx.data.db())
  await ensureSeeded(store)
  return runSyncPass({
    store,
    now: () => new Date(),
    emit: (type, payload) => ctx.events.emit(type, payload),
    planIncludes: () => planOf(ctx).includes('crm'),
    ports: syncPorts(ctx),
  })
}

/**
 * The module's one tick: anchoring, then one bounded sync pass. Both always run; a failure of one never
 * hides the other's — the tick throws them together afterwards (one: as it is; both: one error naming both).
 */
export async function crmTick(steps: { anchor: () => Promise<AnchorRun>; sync: () => Promise<SyncRun> } = { anchor: anchorTick, sync: syncTick }): Promise<{ anchor: AnchorRun | null; sync: SyncRun | null }> {
  const failed: Array<{ step: string; err: unknown }> = []
  let anchor: AnchorRun | null = null
  let sync: SyncRun | null = null
  try {
    anchor = await steps.anchor()
  } catch (err) {
    failed.push({ step: 'anchoring', err })
  }
  try {
    sync = await steps.sync()
  } catch (err) {
    failed.push({ step: 'sync', err })
  }
  if (failed.length === 1) throw failed[0]!.err
  if (failed.length > 1) {
    const text = failed.map((f) => `${f.step}: ${f.err instanceof Error ? f.err.message : String(f.err)}`).join('; ')
    throw new AggregateError(failed.map((f) => f.err), `crm tick failed — ${text}`)
  }
  return { anchor, sync }
}

export function startTick(ctx: OfficialModuleContext): () => void {
  return backgroundOf(ctx).provideTick(() => crmTick())
}
