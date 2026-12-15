import { addressHost } from 'eigen-sdk/official'
import { organisationDomainOf } from 'eigen-sdk/official/hostname'
import { IDENTITY_SLUGS } from './standard'
import { planWrites, storeIo } from './write'
import { EMPTY_DATA, SYSTEM_ACTOR, type Attribute, type CrmEvent, type CrmRecord, type CrmStore } from './types'

/** What linking needs: the store, the events, and when. */
export type LinkEnv = { store: CrmStore; emit: (type: CrmEvent, payload: Record<string, unknown>) => Promise<void>; at: Date }

/**
 * A person with an email address at a company domain belongs to that company (structure: the
 * address's registrable domain, free mail excluded by the SDK's fixed list). When their `company` is
 * empty, the Company record holding that domain is found or created (by the system) and linked.
 * The tools run it after a person's addresses change, and so does the sync (sync.ts).
 */
export async function linkCompany(env: LinkEnv, person: CrmRecord, peopleAttrs: readonly Attribute[]): Promise<void> {
  const email = peopleAttrs.find((a) => a.slug === IDENTITY_SLUGS.people)
  const company = peopleAttrs.find((a) => a.slug === 'company' && a.type === 'relation')
  if (!email || !company || company.archivedAt) return
  const values = await env.store.currentValues({ recordIds: [person.id] })
  if (values.some((v) => v.attributeId === company.id)) return
  const domain = values
    .filter((v) => v.attributeId === email.id)
    .map((v) => organisationOf(v.data.text!))
    .find((x): x is string => x !== null)
  if (!domain) return
  const companies = await env.store.object('companies')
  if (!companies) return
  const cattrs = await env.store.attributes({ objectId: companies.id })
  const domainAttr = cattrs.find((a) => a.slug === IDENTITY_SLUGS.companies)
  if (!domainAttr) return
  let companyId = await env.store.recordByUnique(domainAttr.id, domain)
  const system = SYSTEM_ACTOR
  if (!companyId) {
    const created = await env.store.createRecord({ objectId: companies.id, createdBy: system, at: env.at })
    const plan = await planWrites({ recordId: created.id }, [{ attribute: domainAttr, mode: 'set', values: [{ data: { ...EMPTY_DATA, text: domain }, uniqueKey: domain }] }], system, storeIo(env.store))
    await env.store.applyChanges(plan.changes, system, env.at)
    companyId = created.id
    await env.emit('crm.record_created', { recordId: created.id, object: companies.slug, by: system, reason: 'domain_of_person', personId: person.id })
  }
  const plan = await planWrites({ recordId: person.id }, [{ attribute: company, mode: 'set', values: [{ data: { ...EMPTY_DATA, refRecordId: companyId }, uniqueKey: null }] }], system, storeIo(env.store))
  await env.store.applyChanges(plan.changes, system, env.at)
}

/** The organisation domain of an address: null for free mail, and for a host that is a public suffix itself (no organisation). */
export function organisationOf(address: string): string | null {
  const host = addressHost(address)
  try {
    return organisationDomainOf(host)
  } catch {
    // normalizeDomain throws only when nothing registrable is left (a@co.uk): such an address names no company.
    return null
  }
}
