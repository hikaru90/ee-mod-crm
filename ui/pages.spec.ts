import { beforeEach, describe, expect, it } from 'vitest'
import type { ToolContext } from 'eigen-sdk/official'
import { bindTestPageHost } from 'eigen-sdk/official/test-kernel'
import type { ModuleUser } from 'eigen-sdk/official/ui/types'
import { actions as recordActions, load as recordLoad } from '../routes/m/crm/[object]/[recordId]/+page.server'
import { actions as fieldActions, load as fieldsLoad } from '../routes/m/crm/attributes/+page.server'
import { actions, load } from '../routes/m/crm/+page.server'
import { queryInput, fromCrmView } from './mapper'
import { NOW, testCrm, WORDS, type TestCrm } from './test-crm'
import type { AttributesWire, QueryWire, ViewWire } from './wire'

/**
 * The CRM pages' server side against the real crm.* tools (in memory): each load reads through the
 * tools, each action runs its one tool as the signed-in member, a refusal comes back as the one error
 * shape (never a crash), and a plan without the CRM is the page's plan gate.
 */

let crm: TestCrm
const ADMINS = new Set(['ada'])

const user = (id: string): ModuleUser => ({ id, email: `${id}@us.de`, name: id, emailVerified: true, createdAt: NOW, updatedAt: NOW })
const locals = (id = 'anna') => ({ user: user(id) })

beforeEach(async () => {
  crm = await testCrm()
  bindTestPageHost({
    member: async (id) => ({ id, role: ADMINS.has(id) ? 'admin' : 'member', roles: [ADMINS.has(id) ? 'admin' : 'member'], admin: ADMINS.has(id) }),
    run: (tool, input, call) => crm.run(tool, call as ToolContext, input),
  })
})

/** A form action's request with the page's JSON payload. */
const post = (path: string, action: string, body: Record<string, unknown>) => {
  const form = new FormData()
  form.set('payload', JSON.stringify(body))
  return new Request(`http://box.test${path}?/${action}`, { method: 'POST', body: form })
}
const formPost = (path: string, action: string, fields: Record<string, string>) => {
  const form = new FormData()
  for (const [k, v] of Object.entries(fields)) form.set(k, v)
  return new Request(`http://box.test${path}?/${action}`, { method: 'POST', body: form })
}

type LoadEvent = Parameters<typeof load>[0]
const loadAt = (url: string, id = 'anna') => load({ locals: locals(id), url: new URL(`http://box.test${url}`), params: {} } as unknown as LoadEvent)
const recordAt = (object: string, recordId: string, id = 'anna') =>
  recordLoad({ locals: locals(id), url: new URL(`http://box.test/m/crm/${object}/${recordId}`), params: { object, recordId } } as unknown as Parameters<typeof recordLoad>[0])
const fieldsAt = (url: string, id = 'anna') => fieldsLoad({ locals: locals(id), url: new URL(`http://box.test${url}`), params: {} } as unknown as Parameters<typeof fieldsLoad>[0])

/** An action's answer: the value, or the failure's data (status 400). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const answer = (out: unknown): any => {
  const o = out as { status?: number; data?: unknown; ok?: boolean; value?: unknown }
  if (o.ok) return o.value
  expect(o.status).toBe(400)
  return { refused: o.data }
}

async function person(name: string, email?: string): Promise<string> {
  const out = answer(await actions.recordCreate({ locals: locals(), request: post('/m/crm', 'recordCreate', { object: 'people', values: { name, ...(email ? { email_addresses: [email] } : {}) } }) }))
  return out.record.id as string
}

describe('/m/crm', () => {
  it('loads People by default: objects, lists, attributes, views and the first page of the first view', async () => {
    await person('Ada', 'ada@acme.com')
    const data = await loadAt('/m/crm')
    expect(data.gate).toBeNull()
    const c = data.crm!
    expect(c.lens).toEqual({ kind: 'object', object: 'people' })
    expect(c.objects.map((o) => o.slug).sort()).toEqual(['companies', 'deals', 'people'])
    expect(c.views.map((v) => v.title)).toEqual(['All people'])
    expect(c.activeViewId).toBe(c.views[0]!.id)
    expect(c.rows.rows.map((r) => r.record.displayName)).toEqual(['Ada'])
    expect(c.members.map((x) => x.id)).toEqual(['anna', 'ben', 'ada'])
  })

  it('?object, ?list and ?view pick what is shown; an unknown one is a 404', async () => {
    const list = answer(await actions.listCreate({ locals: locals(), request: post('/m/crm', 'listCreate', { input: { title: 'Sales', object: 'deals', stages: ['Intro', 'Won'] } }) }))
    const deals = await loadAt('/m/crm?object=deals')
    const board = deals.crm!.views.find((v) => v.kind === 'board')!
    expect((await loadAt(`/m/crm?object=deals&view=${board.id}`)).crm!.activeViewId).toBe(board.id)
    const inList = (await loadAt('/m/crm?list=sales')).crm!
    expect(inList.lens).toEqual({ kind: 'list', list: 'sales', object: 'deals' })
    expect(inList.views.map((v) => v.title)).toEqual(['Table', 'Board'])
    expect(inList.attributes.filter((a) => a.on === 'entry').map((a) => a.slug)).toEqual(['list_stage'])
    expect(list.list.slug).toBe('sales')
    await expect(loadAt('/m/crm?list=nope')).rejects.toMatchObject({ status: 404 })
    await expect(loadAt('/m/crm?object=nope')).rejects.toMatchObject({ status: 404 })
  })

  it('without the CRM in the plan and no CRM data: the plan gate, not a crash', async () => {
    crm.setPlan(false)
    const data = await loadAt('/m/crm')
    expect(data.gate).toEqual({ message: 'Your plan does not include the CRM.' })
    expect(data.crm).toBeNull()
    const refused = answer(await actions.recordCreate({ locals: locals(), request: post('/m/crm', 'recordCreate', { object: 'people', values: { name: 'Ada' } }) }))
    expect(refused.refused).toMatchObject({ action: 'recordCreate', error: 'Your plan does not include the CRM.', agent: { tool: 'crm.record_create', code: 'plan_limit' } })
  })

  it('query runs the working view the page built; edits go to the record or the list entry; a bad value is refused, not a crash', async () => {
    const id = await person('Ada')
    const attrs = (await loadAt('/m/crm')).crm!.attributes
    const view = { name: 'x', kind: 'table' as const, filters: [{ attribute: 'name', operator: 'contains' as const, value: 'ad' }], sorts: [], groupBy: null, columns: [{ attribute: 'job_title' }], shared: false }
    const q: QueryWire = answer(await actions.query({ locals: locals(), request: post('/m/crm', 'query', { input: queryInput({ kind: 'object', object: 'people' }, view, attrs, null) }) }))
    expect(q.rows.map((r) => Object.keys(r.record.values).sort())).toEqual([['job_title', 'name']])

    const up = answer(await actions.recordUpdate({ locals: locals(), request: post('/m/crm', 'recordUpdate', { recordId: id, values: { job_title: 'CEO' } }) }))
    expect(up.record.values.job_title[0]).toMatchObject({ value: 'CEO', setBy: { kind: 'member', id: 'anna' } })
    const bad = answer(await actions.recordUpdate({ locals: locals(), request: post('/m/crm', 'recordUpdate', { recordId: id, values: { linkedin: 'not a url' } }) }))
    expect(bad.refused).toMatchObject({ action: 'recordUpdate', agent: { code: 'invalid_input', tool: 'crm.record_update' } })
    expect(bad.refused.error).toMatch(/not a URL/)

    const list = answer(await actions.listCreate({ locals: locals(), request: post('/m/crm', 'listCreate', { input: { title: 'Hiring', object: 'people', stages: ['Intro', 'Offer'] } }) }))
    const added = answer(await actions.entryAdd({ locals: locals(), request: post('/m/crm', 'entryAdd', { listId: list.list.id, recordIds: [id] }) }))
    expect(added).toMatchObject({ added: 1, already: 0 })
    const again = answer(await actions.entryAdd({ locals: locals(), request: post('/m/crm', 'entryAdd', { listId: list.list.id, recordIds: [id] }) }))
    expect(again).toMatchObject({ added: 0, already: 1 })
    const moved = answer(await actions.entryUpdate({ locals: locals(), request: post('/m/crm', 'entryUpdate', { entryId: added.entryIds[0], values: { stage: 'Offer' } }) }))
    expect(moved.entry.values.stage[0].value.title).toBe('Offer')
    const removed = answer(await actions.entryRemove({ locals: locals(), request: post('/m/crm', 'entryRemove', { entryIds: added.entryIds }) }))
    expect(removed).toEqual({ removed: 1 })
  })

  it('a malformed payload is the page’s bug: a 400, never a guessed input', async () => {
    const form = new FormData()
    form.set('payload', '{nope')
    await expect(actions.recordUpdate({ locals: locals(), request: new Request('http://box.test/m/crm?/recordUpdate', { method: 'POST', body: form }) })).rejects.toMatchObject({ status: 400 })
    await expect(actions.recordDelete({ locals: locals(), request: post('/m/crm', 'recordDelete', { recordIds: [] }) })).rejects.toMatchObject({ status: 400 })
  })

  it('views: save as new and save over, through the mapper; search, export, import and bulk delete', async () => {
    const id = await person('Grace', 'grace@navy.mil')
    const attrs = (await loadAt('/m/crm')).crm!.attributes
    const created = answer(
      await actions.viewCreate({ locals: locals(), request: post('/m/crm', 'viewCreate', { input: { object: 'people', title: 'Mine', kind: 'table', filter: { name: { $contains: 'gr' } }, sorts: [], groupBy: null, columns: [{ attribute: 'name', width: null }], sumAttribute: null, visibility: 'personal' } }) }),
    )
    const v: ViewWire = created.view
    const mapped = fromCrmView(v, attrs, { members: [], recordTitles: {}, words: WORDS })
    expect(mapped.view.filters).toEqual([{ attribute: 'name', operator: 'contains', value: 'gr' }])
    const updated = answer(await actions.viewUpdate({ locals: locals(), request: post('/m/crm', 'viewUpdate', { input: { viewId: v.id, title: 'Grace' } }) }))
    expect(updated.view.title).toBe('Grace')

    const found = answer(await actions.searchRecords({ locals: locals(), request: post('/m/crm', 'searchRecords', { query: 'grace', object: 'people' }) }))
    expect(found.results.map((r: { recordId: string }) => r.recordId)).toEqual([id])

    const csv = answer(await actions.exportCsv({ locals: locals(), request: post('/m/crm', 'exportCsv', { input: { object: 'people', attributes: ['name', 'email_addresses'], separator: ',' } }) }))
    expect(csv.csv).toContain('Grace,grace@navy.mil')

    const dry = answer(await actions.importCsv({ locals: locals(), request: post('/m/crm', 'importCsv', { input: { object: 'people', csv: 'Name,Mail\nAlan,alan@acm.org\n', mapping: ['name', 'email_addresses'], dryRun: true } }) }))
    expect(dry).toMatchObject({ created: 1, updated: 0, failed: [], dryRun: true })
    const done = answer(await actions.importCsv({ locals: locals(), request: post('/m/crm', 'importCsv', { input: { object: 'people', csv: 'Name,Mail\nAlan,alan@acm.org\n', mapping: ['name', 'email_addresses'] } }) }))
    expect(done).toMatchObject({ created: 1, dryRun: false })

    const deleted = answer(await actions.recordDelete({ locals: locals(), request: post('/m/crm', 'recordDelete', { recordIds: [id, ...done.recordIds] }) }))
    expect(deleted).toEqual({ deleted: 2 })
  })
})

describe('/m/crm/<object>/<recordId>', () => {
  it('loads the record with its fields, notes, lists with their stage, and every value’s history; another object’s id or a missing one is a 404', async () => {
    const deal = answer(await actions.recordCreate({ locals: locals(), request: post('/m/crm', 'recordCreate', { object: 'deals', values: { name: 'Big', stage: 'Lead', value: 10 } }) }))
    const id = deal.record.id as string
    await recordActions.recordUpdate({ locals: locals(), request: post(`/m/crm/deals/${id}`, 'recordUpdate', { recordId: id, values: { stage: 'Won' } }) })
    const list = answer(await actions.listCreate({ locals: locals(), request: post('/m/crm', 'listCreate', { input: { title: 'Renewals', object: 'deals', stages: ['Due', 'Done'] } }) }))
    answer(await recordActions.entryAdd({ locals: locals(), request: post(`/m/crm/deals/${id}`, 'entryAdd', { listId: list.list.id, recordIds: [id] }) }))
    answer(await recordActions.noteAdd({ locals: locals(), request: post(`/m/crm/deals/${id}`, 'noteAdd', { recordId: id, title: '', body: 'Signed in March.' }) }))

    const data = await recordAt('deals', id)
    const c = data.crm!
    expect(c.record.displayName).toBe('Big')
    expect(c.notes.map((n) => [n.title, n.body])).toEqual([[null, 'Signed in March.']])
    expect(c.lists.map((l) => [l.list.title, l.attributes.map((a) => a.slug)])).toEqual([['Renewals', ['list_stage']]])
    expect(c.history.find((h) => h.attribute.slug === 'stage')!.history.values.map((v) => (v.value as { title: string }).title)).toEqual(['Won', 'Lead'])
    expect(c.entryStages.map((s) => [s.list.title, s.attribute.slug])).toEqual([['Renewals', 'list_stage']])
    expect(c.listsOfObject.map((l) => l.slug)).toEqual(['renewals'])

    await expect(recordAt('people', id)).rejects.toMatchObject({ status: 404 })
    await expect(recordAt('deals', '00000000-0000-4000-8000-000000000000')).rejects.toMatchObject({ status: 404 })
  })

  it('notes: add, edit, delete; only the author or an admin edits one', async () => {
    const id = await person('Ada')
    const note = answer(await recordActions.noteAdd({ locals: locals(), request: post(`/m/crm/people/${id}`, 'noteAdd', { recordId: id, title: 'Call', body: 'Talked' }) }))
    const ben = answer(await recordActions.noteEdit({ locals: locals('ben'), request: post(`/m/crm/people/${id}`, 'noteEdit', { noteId: note.note.id, title: 'Call', body: 'Mine now' }) }))
    expect(ben.refused).toMatchObject({ action: 'noteEdit', agent: { code: 'permission_denied' } })
    const edited = answer(await recordActions.noteEdit({ locals: locals('ada'), request: post(`/m/crm/people/${id}`, 'noteEdit', { noteId: note.note.id, title: null, body: 'Talked twice' }) }))
    expect(edited.note).toMatchObject({ title: null, body: 'Talked twice' })
    expect(answer(await recordActions.noteDelete({ locals: locals(), request: post(`/m/crm/people/${id}`, 'noteDelete', { noteId: note.note.id }) }))).toEqual({ deleted: true, noteId: note.note.id })
    expect(answer(await recordActions.recordDelete({ locals: locals(), request: post(`/m/crm/people/${id}`, 'recordDelete', { recordId: id }) }))).toEqual({ deleted: true, recordId: id })
  })
})

describe('/m/crm/attributes', () => {
  it('admins add a field with its choices, rename choices, reorder and archive them, and archive the field; a member is refused by the tool', async () => {
    expect((await fieldsAt('/m/crm/attributes?object=deals', 'ada')).crm).toMatchObject({ canChange: true, object: { slug: 'deals' } })
    expect((await fieldsAt('/m/crm/attributes?object=deals')).crm).toMatchObject({ canChange: false })

    const refused = await fieldActions.attributeCreate({ locals: locals(), request: formPost('/m/crm/attributes', 'attributeCreate', { object: 'deals', title: 'Source', type: 'select', options: 'Web\nEvent' }) })
    expect(answer(refused).refused).toMatchObject({ action: 'attributeCreate', agent: { code: 'permission_denied' } })

    expect(await fieldActions.attributeCreate({ locals: locals('ada'), request: formPost('/m/crm/attributes', 'attributeCreate', { object: 'deals', title: 'Source', type: 'select', multi: 'on', options: 'Web\nEvent\n' }) })).toEqual({ action: 'attributeCreate', ok: true })
    const source = () => crm.run<AttributesWire>('crm.attributes_list', { principal: { id: 'ada', kind: 'human', roles: ['admin'] }, requestId: 'r' }, { object: 'deals', includeArchived: true }).then((w) => w.attributes.find((a) => a.slug === 'source')!)
    const s = await source()
    expect(s).toMatchObject({ type: 'select', multi: true })
    expect(s.options.map((o) => o.title)).toEqual(['Web', 'Event'])

    const [web, event] = s.options
    const ada = locals('ada')
    await fieldActions.attributeUpdate({ locals: ada, request: formPost('/m/crm/attributes', 'attributeUpdate', { attributeId: s.id, op: 'optionUpdate', optionId: web!.id, optionTitle: 'Website', color: 'blue' }) })
    await fieldActions.attributeUpdate({ locals: ada, request: formPost('/m/crm/attributes', 'attributeUpdate', { attributeId: s.id, op: 'optionSwap', optionId: event!.id, position: String(event!.position), otherId: web!.id, otherPosition: String(web!.position) }) })
    await fieldActions.attributeUpdate({ locals: ada, request: formPost('/m/crm/attributes', 'attributeUpdate', { attributeId: s.id, op: 'optionAdd', optionTitle: 'Referral', color: 'green' }) })
    await fieldActions.attributeUpdate({ locals: ada, request: formPost('/m/crm/attributes', 'attributeUpdate', { attributeId: s.id, op: 'optionArchive', optionId: event!.id }) })
    await fieldActions.attributeUpdate({ locals: ada, request: formPost('/m/crm/attributes', 'attributeUpdate', { attributeId: s.id, op: 'field', title: 'Lead source', required: 'on' }) })
    const after = await source()
    expect(after).toMatchObject({ title: 'Lead source', required: true })
    expect(after.options.map((o) => [o.title, o.color, o.archived])).toEqual([
      ['Event', null, true],
      ['Website', 'blue', false],
      ['Referral', 'green', false],
    ])
    expect(await fieldActions.attributeArchive({ locals: ada, request: formPost('/m/crm/attributes', 'attributeArchive', { attributeId: s.id, archived: 'true' }) })).toEqual({ action: 'attributeArchive', ok: true })
    expect((await source()).archived).toBe(true)
    await expect(fieldActions.attributeUpdate({ locals: ada, request: formPost('/m/crm/attributes', 'attributeUpdate', { attributeId: s.id, op: 'explode' }) })).rejects.toMatchObject({ status: 400 })
  })

  it('a deal’s stage is marked closed by its tick; a form without the tick leaves it as it is', async () => {
    const stage = async () => (await fieldsAt('/m/crm/attributes?object=deals', 'ada')).crm!.attributes.find((a) => a.slug === 'stage')!
    const s = await stage()
    const [lead, , won] = s.options
    const save = (fields: Record<string, string>) => fieldActions.attributeUpdate({ locals: locals('ada'), request: formPost('/m/crm/attributes', 'attributeUpdate', { attributeId: s.id, op: 'optionUpdate', ...fields }) })
    await save({ optionId: lead!.id, optionTitle: 'Lead', closable: '1', closed: 'on' })
    await save({ optionId: won!.id, optionTitle: 'Signed' })
    expect((await stage()).options.map((o) => [o.title, o.closed])).toEqual([['Lead', true], ['In progress', false], ['Signed', true], ['Lost', true]])
    await save({ optionId: won!.id, optionTitle: 'Signed', closable: '1' })
    expect((await stage()).options[2]!.closed).toBe(false)
  })

  it('a relation field creates its other side', async () => {
    const out = await fieldActions.attributeCreate({ locals: locals('ada'), request: formPost('/m/crm/attributes', 'attributeCreate', { object: 'deals', title: 'Partner', type: 'relation', relationObject: 'companies', inverseTitle: 'Partner deals', cardinality: 'many_to_one' }) })
    expect(out).toEqual({ action: 'attributeCreate', ok: true })
    const companies = (await fieldsAt('/m/crm/attributes?object=companies', 'ada')).crm!
    expect(companies.attributes.find((a) => a.slug === 'partner_deals')).toMatchObject({ type: 'relation', multi: true, relation: { object: 'deals' } })
  })
})
