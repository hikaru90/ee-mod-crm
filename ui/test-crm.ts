import type { ModulePrivacyView, ToolContext, ToolDescriptor } from 'eigen-sdk/official'
import { normalizeDomain } from 'eigen-sdk/official/hostname'
import { bindTestHost, memoryInteractions, TestToolError } from 'eigen-sdk/official/test-kernel'
import { InMemoryCrmStore } from '../memory-store'
import { seedStandard } from '../seed'
import { fakePorts, memoryAudience } from '../sync-fakes'
import { createCrmTools, type CrmDeps } from '../tools'
import type { MapContext, MapperWords } from './mapper'

/**
 * The real crm.* tools over the in-memory store, for the page specs (mapper, page actions): what the
 * pages read and write is exactly what the tools answer. Not a page: test support only.
 */
export const NOW = new Date('2026-12-15T12:00:00.000Z')
export const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000)

export const ctx = (id: string, roles: string[] = ['member']): ToolContext => ({ principal: { id, kind: 'human', roles }, requestId: 'r' })

const privacy: ModulePrivacyView = {
  on: false,
  isHidden: () => false,
  presentPeople: (list) => list.map((p) => ({ ...p, email: null })),
  visiblePeople: (list) => [...list],
  displayName: (p) => p.name ?? '',
  maskNames: (names) => new Map(names),
  imageOf: (_id, image) => image,
  maskPerson: (p) => p,
}

export type TestCrm = {
  store: InMemoryCrmStore
  tools: Map<string, ToolDescriptor>
  ledger: ReturnType<typeof memoryInteractions>
  setPlan(on: boolean): void
  run<T = unknown>(name: string, c: ToolContext, input: unknown): Promise<T>
}

export async function testCrm(): Promise<TestCrm> {
  bindTestHost()
  const store = new InMemoryCrmStore()
  await seedStandard(store, daysAgo(100))
  const ledger = memoryInteractions({ normalizeDomain })
  let plan = true
  const deps: CrmDeps = {
    now: () => NOW,
    store,
    emit: async () => {},
    planIncludes: async () => plan,
    assertPlan: async () => {
      if (!plan) throw new TestToolError('plan_limit', 'Your plan does not include the CRM.', { limit: 'crm' })
    },
    people: {
      members: async () => [
        { id: 'anna', name: 'Anna' },
        { id: 'ben', name: 'Ben' },
        { id: 'ada', name: 'Ada' },
      ],
      formerNames: async () => new Map(),
      groups: async () => [],
      privacy: async () => privacy,
    },
    zoneOf: async () => 'Europe/Berlin',
    summaryOf: (keys, now) => ledger.summaryOf(keys, now),
    mergeBrainEntities: async () => {},
    sync: fakePorts(null, memoryAudience(() => NOW)),
  }
  const tools = new Map(createCrmTools(async () => deps).map((t) => [t.name, t]))
  return {
    store,
    tools,
    ledger,
    setPlan: (on) => void (plan = on),
    run: async <T>(name: string, c: ToolContext, input: unknown) => {
      const t = tools.get(name)
      if (!t) throw new Error(`no tool ${name}`)
      return (await t.handler(c, input)) as T
    },
  }
}

/** Plain English words for the mapper, as the module's messages say them. */
export const WORDS: MapperWords = {
  untitled: 'Untitled',
  unknownMember: 'Former member',
  unknownRecord: 'A record',
  archivedOption: (t) => `${t} (archived)`,
  band: (b) => ({ none: 'None', weak: 'Weak', good: 'Good', strong: 'Strong', very_strong: 'Very strong' })[b],
  strengthLine: ({ band, touches, ago }) => `${band} · ${touches} in 90 days, last ${ago}`,
  strengthNever: 'No interactions yet',
  touches: (n) => (n === 1 ? '1 touch' : `${n} touches`),
  knowsBest: ({ name, count }) => `${name} · ${count}`,
}

export const MAP: MapContext = { words: WORDS, locale: 'en', now: NOW }
