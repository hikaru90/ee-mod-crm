import { describe, expect, it } from 'vitest'
import { changesOf, historyValueText, noteTitle, timelineOf, type ActivityWords } from './activity'
import { ctx, testCrm } from './test-crm'
import type { AttributesWire, HistoryWire, NoteWire } from './wire'

const ANNA = ctx('anna')
const words: ActivityWords = {
  stageTo: ({ attribute, to }) => `${attribute}: ${to}`,
  listStageTo: ({ list, attribute, to }) => `${list} · ${attribute}: ${to}`,
  stageFrom: ({ from }) => `From ${from}`,
  untitledNote: 'Note',
  actor: (a) => a.name ?? a.kind,
  yes: 'Yes',
  no: 'No',
  unknownMember: 'Former member',
  untitled: 'Untitled',
}

describe('a record’s activity', () => {
  it('notes and every stage the record and its list entries moved through, newest first, with who and where from', async () => {
    const crm = await testCrm()
    const deal = await crm.run<{ record: { id: string } }>('crm.record_create', ANNA, { object: 'deals', values: { name: 'Big', stage: 'Lead', value: 10 } })
    await crm.run('crm.record_update', ANNA, { recordId: deal.record.id, values: { stage: 'Won', value: 12 } })
    const list = await crm.run<{ list: { id: string } }>('crm.list_create', ANNA, { title: 'Renewals', object: 'deals', stages: ['Due', 'Done'] })
    const entry = await crm.run<{ entry: { id: string } }>('crm.list_entry_add', ANNA, { listId: list.list.id, recordId: deal.record.id, values: { list_stage: 'Due' } })
    await crm.run('crm.note_add', ANNA, { recordId: deal.record.id, body: '# Kickoff\nThey want it in March.' })

    const attrs = (await crm.run<AttributesWire>('crm.attributes_list', ANNA, { object: 'deals' })).attributes
    const listAttrs = (await crm.run<AttributesWire>('crm.attributes_list', ANNA, { list: list.list.id })).attributes
    const stage = attrs.find((a) => a.slug === 'stage')!
    const listStage = listAttrs.find((a) => a.slug === 'list_stage')!
    const notes = (await crm.run<{ notes: NoteWire[] }>('crm.notes_list', ANNA, { recordId: deal.record.id })).notes
    const items = timelineOf(
      notes,
      [
        { attribute: stage, history: await crm.run<HistoryWire>('crm.record_value_history', ANNA, { recordId: deal.record.id, attribute: 'stage' }), list: null },
        { attribute: listStage, history: await crm.run<HistoryWire>('crm.record_value_history', ANNA, { entryId: entry.entry.id, attribute: 'list_stage' }), list: { id: list.list.id, title: 'Renewals' } },
      ],
      words,
    )
    expect(items.map((i) => [i.kind, i.title, i.by, i.detail ?? null])).toEqual(
      expect.arrayContaining([
        ['note', 'Kickoff', 'Anna', null],
        ['stage', 'Deal stage: Won', 'Anna', 'From Lead'],
        ['stage', 'Deal stage: Lead', 'Anna', null],
        ['stage', 'Renewals · Stage: Due', 'Anna', null],
      ]),
    )
    expect(items).toHaveLength(4)
    expect([...items].sort((a, b) => b.at.localeCompare(a.at))).toEqual(items)

    const value = attrs.find((a) => a.slug === 'value')!
    const changes = changesOf(
      [
        { attribute: stage, history: await crm.run<HistoryWire>('crm.record_value_history', ANNA, { recordId: deal.record.id, attribute: 'stage' }) },
        { attribute: value, history: await crm.run<HistoryWire>('crm.record_value_history', ANNA, { recordId: deal.record.id, attribute: 'value' }) },
      ],
      words,
      'en',
    )
    expect(changes.map((c) => [c.attribute, c.value, c.by, c.current])).toEqual([
      ['Deal value', '€12.00', 'Anna', true],
      ['Deal value', '€10.00', 'Anna', false],
    ])
  })

  it('a note without a title is named by its first line; values read as words', () => {
    expect(noteTitle({ title: null, body: '\n## Call with Ada\nmore' }, 'Note')).toBe('Call with Ada')
    expect(noteTitle({ title: null, body: '   ' }, 'Note')).toBe('Note')
    expect(noteTitle({ title: 'Plan', body: 'x' }, 'Note')).toBe('Plan')
    const a = (type: string) => ({ type }) as Parameters<typeof historyValueText>[0]
    expect(historyValueText(a('checkbox'), false, words, 'en')).toBe('No')
    expect(historyValueText(a('member'), { memberId: 'x', name: null }, words, 'en')).toBe('Former member')
    expect(historyValueText(a('relation'), { recordId: 'r', object: 'companies', displayName: 'Acme' }, words, 'en')).toBe('Acme')
    expect(historyValueText(a('number'), 1234.5, words, 'de')).toBe('1.234,5')
  })
})
