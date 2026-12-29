import { randomUuid } from 'eigen-sdk/official'
import { runQuery, type EvalRow } from './evaluate'
import {
  UniqueConflictError,
  type Actor,
  type Attribute,
  type AttributeOption,
  type AttributePatch,
  type CrmList,
  type CrmObject,
  type CrmRecord,
  type CrmStore,
  type ListEntry,
  type NewAttribute,
  type Note,
  type NewOption,
  type OptionPatch,
  type QueryAst,
  type QueryPage,
  type StoredValue,
  type SyncBase,
  type SyncLink,
  type SyncLinkKind,
  type SyncSource,
  type SyncSourceKind,
  type SyncSourcePatch,
  type ValueChange,
  type ValueTarget,
  type View,
} from './types'

/**
 * The CrmStore in memory: the semantics of types.ts, as the Postgres store has them (db-store.ts);
 * store-contract.ts holds both to the same spec. For specs and the tools' tests.
 */
export class InMemoryCrmStore implements CrmStore {
  private objectRows: CrmObject[] = []
  private attributeRows: Attribute[] = []
  private recordRows = new Map<string, CrmRecord>()
  private valueRows: StoredValue[] = []
  private listRows: CrmList[] = []
  private entryRows: ListEntry[] = []
  private viewRows: View[] = []
  private noteRows: Note[] = []
  private sourceRows: SyncSource[] = []
  private linkRows: SyncLink[] = []
  private seq = 0

  private nextValueId(): string {
    return String(++this.seq)
  }

  // ── schema ──────────────────────────────────────────────────────────────────────────────────

  async addObject(o: { slug: string; singular: string; plural: string; standard: boolean }, at: Date): Promise<CrmObject> {
    if (this.objectRows.some((x) => x.slug === o.slug)) throw new Error(`An object "${o.slug}" exists already.`)
    const row: CrmObject = { id: randomUuid(), ...o, createdAt: at }
    this.objectRows.push(row)
    return { ...row }
  }

  async objects(): Promise<CrmObject[]> {
    return [...this.objectRows].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || (a.slug < b.slug ? -1 : 1)).map((o) => ({ ...o }))
  }

  async object(idOrSlug: string): Promise<CrmObject | null> {
    const o = this.objectRows.find((x) => x.id === idOrSlug || x.slug === idOrSlug)
    return o ? { ...o } : null
  }

  private copyAttribute(a: Attribute): Attribute {
    return {
      ...a,
      config: structuredClone(a.config),
      options: a.options.map((o) => ({ ...o })).sort((x, y) => x.position - y.position),
    }
  }

  async attributes(owner: { objectId: string } | { listId: string }, includeArchived = false): Promise<Attribute[]> {
    return this.attributeRows
      .filter((a) => ('objectId' in owner ? a.objectId === owner.objectId : a.listId === owner.listId))
      .filter((a) => includeArchived || a.archivedAt === null)
      .sort((a, b) => a.position - b.position)
      .map((a) => this.copyAttribute(a))
  }

  async attribute(id: string): Promise<Attribute | null> {
    const a = this.attributeRows.find((x) => x.id === id)
    return a ? this.copyAttribute(a) : null
  }

  private slugTaken(a: NewAttribute): boolean {
    if (a.listId) {
      const list = this.listRows.find((l) => l.id === a.listId)
      return this.attributeRows.some((x) => (x.listId === a.listId || (list && x.objectId === list.objectId)) && x.slug === a.slug)
    }
    const lists = new Set(this.listRows.filter((l) => l.objectId === a.objectId).map((l) => l.id))
    return this.attributeRows.some((x) => (x.objectId === a.objectId || (x.listId !== null && lists.has(x.listId))) && x.slug === a.slug)
  }

  private insertAttribute(a: NewAttribute, at: Date): Attribute {
    if ((a.objectId === null) === (a.listId === null)) throw new Error('An attribute belongs to an object or a list.')
    if (this.slugTaken(a)) throw new Error(`An attribute "${a.slug}" exists already there.`)
    const siblings = this.attributeRows.filter((x) => (a.objectId ? x.objectId === a.objectId : x.listId === a.listId))
    const id = randomUuid()
    const row: Attribute = {
      ...a,
      id,
      config: structuredClone(a.config),
      position: a.position ?? siblings.reduce((m, x) => Math.max(m, x.position + 1), 0),
      archivedAt: null,
      createdAt: at,
      options: a.options.map((o, i) => ({ id: randomUuid(), attributeId: id, title: o.title, color: o.color, closed: o.closed ?? false, position: i, archivedAt: null })),
    }
    this.attributeRows.push(row)
    return row
  }

  async addAttribute(a: NewAttribute, at: Date, inverse?: NewAttribute): Promise<Attribute[]> {
    if (!inverse) return [this.copyAttribute(this.insertAttribute(a, at))]
    if (this.slugTaken(a) || this.slugTaken(inverse)) throw new Error(`An attribute "${this.slugTaken(a) ? a.slug : inverse.slug}" exists already there.`)
    const one = this.insertAttribute(a, at)
    const two = this.insertAttribute(inverse, at)
    one.config.relation = { targetObjectId: two.objectId!, inverseAttributeId: two.id }
    two.config.relation = { targetObjectId: one.objectId!, inverseAttributeId: one.id }
    return [this.copyAttribute(one), this.copyAttribute(two)]
  }

  async updateAttribute(id: string, patch: AttributePatch): Promise<Attribute> {
    const a = this.attributeRows.find((x) => x.id === id)
    if (!a) throw new Error(`No attribute ${id}.`)
    if (patch.title !== undefined) a.title = patch.title
    if (patch.required !== undefined) a.required = patch.required
    if (patch.archivedAt !== undefined) a.archivedAt = patch.archivedAt
    return this.copyAttribute(a)
  }

  async addOption(attributeId: string, option: NewOption): Promise<AttributeOption> {
    const a = this.attributeRows.find((x) => x.id === attributeId)
    if (!a) throw new Error(`No attribute ${attributeId}.`)
    if (a.options.some((o) => o.title.toLowerCase() === option.title.toLowerCase())) throw new Error(`${a.slug} has an option "${option.title}" already.`)
    const o: AttributeOption = { id: randomUuid(), attributeId, title: option.title, color: option.color, closed: option.closed ?? false, position: a.options.reduce((m, x) => Math.max(m, x.position + 1), 0), archivedAt: null }
    a.options.push(o)
    return { ...o }
  }

  async updateOption(optionId: string, patch: OptionPatch): Promise<AttributeOption> {
    const a = this.attributeRows.find((x) => x.options.some((o) => o.id === optionId))
    const o = a?.options.find((x) => x.id === optionId)
    if (!a || !o) throw new Error(`No option ${optionId}.`)
    if (patch.title !== undefined && a.options.some((x) => x.id !== optionId && x.title.toLowerCase() === patch.title!.toLowerCase()))
      throw new Error(`${a.slug} has an option "${patch.title}" already.`)
    Object.assign(o, Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)))
    return { ...o }
  }

  // ── records and values ──────────────────────────────────────────────────────────────────────

  async createRecord(r: { objectId: string; createdBy: Actor; at: Date }): Promise<CrmRecord> {
    if (!this.objectRows.some((o) => o.id === r.objectId)) throw new Error(`No object ${r.objectId}.`)
    const row: CrmRecord = { id: randomUuid(), objectId: r.objectId, brainEntityId: null, anchorCheckedAt: null, anchorError: null, createdAt: r.at, createdBy: { ...r.createdBy } }
    this.recordRows.set(row.id, row)
    return { ...row }
  }

  async record(id: string): Promise<CrmRecord | null> {
    const r = this.recordRows.get(id)
    return r ? { ...r, createdBy: { ...r.createdBy } } : null
  }

  async records(ids: readonly string[]): Promise<CrmRecord[]> {
    return ids.map((id) => this.recordRows.get(id)).filter((r): r is CrmRecord => !!r).map((r) => ({ ...r }))
  }

  async deleteRecord(id: string): Promise<boolean> {
    if (!this.recordRows.delete(id)) return false
    const entries = new Set(this.entryRows.filter((e) => e.recordId === id).map((e) => e.id))
    this.entryRows = this.entryRows.filter((e) => !entries.has(e.id))
    // Values pointing at it go with it, history included (the SQL's ON DELETE CASCADE).
    this.valueRows = this.valueRows.filter((v) => v.recordId !== id && v.data.refRecordId !== id && !(v.entryId && entries.has(v.entryId)))
    this.noteRows = this.noteRows.filter((n) => n.recordId !== id)
    this.linkRows = this.linkRows.filter((l) => l.recordId !== id)
    return true
  }

  async currentValues(targets: { recordIds?: readonly string[]; entryIds?: readonly string[] }): Promise<StoredValue[]> {
    const r = new Set(targets.recordIds ?? [])
    const e = new Set(targets.entryIds ?? [])
    return this.valueRows
      .filter((v) => v.activeUntil === null && ((v.recordId !== null && r.has(v.recordId)) || (v.entryId !== null && e.has(v.entryId))))
      .sort(byFrom)
      .map(copyValue)
  }

  async valueHistory(target: ValueTarget, attributeId: string): Promise<StoredValue[]> {
    return this.valueRows
      .filter((v) => v.attributeId === attributeId && ('recordId' in target ? v.recordId === target.recordId : v.entryId === target.entryId))
      .sort((a, b) => b.activeFrom.getTime() - a.activeFrom.getTime() || Number(b.id) - Number(a.id))
      .map(copyValue)
  }

  async applyChanges(changes: readonly ValueChange[], actor: Actor, at: Date): Promise<void> {
    const ending = new Set(changes.flatMap((c) => c.end))
    for (const c of changes) {
      for (const id of c.end) {
        const v = this.valueRows.find((x) => x.id === id)
        if (!v || v.activeUntil !== null) throw new Error(`Value ${id} is not current (changed meanwhile); try again.`)
      }
      for (const n of c.insert) {
        if (n.uniqueKey === null) continue
        const holder = this.valueRows.find((v) => v.attributeId === c.attributeId && v.activeUntil === null && v.uniqueKey === n.uniqueKey && !ending.has(v.id))
        if (holder) throw new UniqueConflictError(c.attributeId, n.uniqueKey, holder.recordId ?? holder.entryId!)
      }
      const keys = c.insert.map((n) => n.uniqueKey).filter((k) => k !== null)
      if (new Set(keys).size < keys.length) throw new Error('The same unique value twice in one write.')
    }
    for (const c of changes) {
      for (const id of c.end) this.valueRows.find((x) => x.id === id)!.activeUntil = at
      for (const n of c.insert) {
        this.valueRows.push({
          id: this.nextValueId(),
          attributeId: c.attributeId,
          recordId: 'recordId' in c.target ? c.target.recordId : null,
          entryId: 'entryId' in c.target ? c.target.entryId : null,
          data: { ...n.data },
          uniqueKey: n.uniqueKey,
          activeFrom: at,
          activeUntil: null,
          setBy: { ...actor },
        })
      }
    }
  }

  async recordByUnique(attributeId: string, uniqueKey: string): Promise<string | null> {
    return this.valueRows.find((v) => v.attributeId === attributeId && v.activeUntil === null && v.uniqueKey === uniqueKey)?.recordId ?? null
  }

  async setAnchor(recordId: string, a: { brainEntityId: string | null; checkedAt: Date | null; error: string | null }): Promise<void> {
    const r = this.recordRows.get(recordId)
    if (!r) throw new Error(`No record ${recordId}.`)
    r.brainEntityId = a.brainEntityId
    r.anchorCheckedAt = a.checkedAt
    r.anchorError = a.error
  }

  async anchorQueue(objectIds: readonly string[], staleBefore: Date, limit: number): Promise<CrmRecord[]> {
    const wanted = new Set(objectIds)
    return [...this.recordRows.values()]
      .filter((r) => wanted.has(r.objectId) && (r.anchorCheckedAt === null || r.anchorCheckedAt < staleBefore))
      .sort((a, b) => (a.anchorCheckedAt?.getTime() ?? -Infinity) - (b.anchorCheckedAt?.getTime() ?? -Infinity) || a.createdAt.getTime() - b.createdAt.getTime())
      .slice(0, limit)
      .map((r) => ({ ...r }))
  }

  async query(q: QueryAst): Promise<QueryPage> {
    const current = this.valueRows.filter((v) => v.activeUntil === null)
    const ofRecord = groupBy(current.filter((v) => v.recordId), (v) => v.recordId!)
    const ofEntry = groupBy(current.filter((v) => v.entryId), (v) => v.entryId!)
    const records = [...this.recordRows.values()].filter((r) => r.objectId === q.objectId)
    const rows: EvalRow[] = q.listId
      ? this.entryRows
          .filter((e) => e.listId === q.listId)
          .flatMap((e) => {
            const r = this.recordRows.get(e.recordId)
            return r && r.objectId === q.objectId ? [{ recordId: r.id, entryId: e.id, createdAt: r.createdAt, recordValues: ofRecord.get(r.id) ?? [], entryValues: ofEntry.get(e.id) ?? [] }] : []
          })
      : records.map((r) => ({ recordId: r.id, entryId: null, createdAt: r.createdAt, recordValues: ofRecord.get(r.id) ?? [], entryValues: [] }))
    const position = new Map(this.attributeRows.flatMap((a) => a.options.map((o) => [o.id, o.position] as const)))
    return runQuery(q, rows, (id) => position.get(id) ?? Number.MAX_SAFE_INTEGER)
  }

  async search(text: string, attributeIds: readonly string[], limit: number): Promise<Array<{ recordId: string; attributeId: string; text: string }>> {
    const wanted = new Set(attributeIds)
    const needle = text.toLowerCase()
    const seen = new Set<string>()
    const hits = this.valueRows
      .filter((v) => v.activeUntil === null && v.recordId && wanted.has(v.attributeId) && v.data.text?.toLowerCase().includes(needle))
      .sort((a, b) => this.recordRows.get(b.recordId!)!.createdAt.getTime() - this.recordRows.get(a.recordId!)!.createdAt.getTime() || (a.recordId! < b.recordId! ? -1 : 1))
    const out: Array<{ recordId: string; attributeId: string; text: string }> = []
    for (const v of hits) {
      if (seen.has(v.recordId!)) continue
      seen.add(v.recordId!)
      out.push({ recordId: v.recordId!, attributeId: v.attributeId, text: v.data.text! })
      if (out.length >= limit) break
    }
    return out
  }

  async mergeRecords(keepId: string, mergeId: string, changes: readonly ValueChange[], actor: Actor, at: Date): Promise<void> {
    const keep = this.recordRows.get(keepId)
    const gone = this.recordRows.get(mergeId)
    if (!keep || !gone) throw new Error(`No record ${!keep ? keepId : mergeId}.`)
    if (keep.objectId !== gone.objectId) throw new Error('Only records of one object merge.')
    // The merged record's unique values end first, so the kept record can take them over.
    const snapshot = this.snapshot()
    try {
      for (const v of this.valueRows) if (v.recordId === mergeId && v.activeUntil === null && v.uniqueKey !== null) v.activeUntil = at
      await this.applyChanges(changes, actor, at)
      const keepLists = new Set(this.entryRows.filter((e) => e.recordId === keepId).map((e) => e.listId))
      const dropEntries = new Set(this.entryRows.filter((e) => e.recordId === mergeId && keepLists.has(e.listId)).map((e) => e.id))
      this.entryRows = this.entryRows.filter((e) => !dropEntries.has(e.id))
      this.valueRows = this.valueRows.filter((v) => !(v.entryId && dropEntries.has(v.entryId)))
      for (const e of this.entryRows) if (e.recordId === mergeId) e.recordId = keepId
      for (const n of this.noteRows) if (n.recordId === mergeId) n.recordId = keepId
      for (const l of this.linkRows) if (l.recordId === mergeId) l.recordId = keepId
      this.recordRows.delete(mergeId)
      this.valueRows = this.valueRows.filter((v) => v.recordId !== mergeId && v.data.refRecordId !== mergeId)
    } catch (err) {
      this.restore(snapshot)
      throw err
    }
  }

  private snapshot() {
    return {
      records: new Map([...this.recordRows].map(([k, v]) => [k, { ...v }])),
      values: this.valueRows.map(copyValue),
      entries: this.entryRows.map((e) => ({ ...e })),
      notes: this.noteRows.map((n) => ({ ...n })),
      links: this.linkRows.map(copyLink),
    }
  }

  private restore(s: ReturnType<InMemoryCrmStore['snapshot']>): void {
    this.recordRows = s.records
    this.valueRows = s.values
    this.entryRows = s.entries
    this.noteRows = s.notes
    this.linkRows = s.links
  }

  async hasData(): Promise<boolean> {
    return this.recordRows.size > 0 || this.listRows.length > 0
  }

  // ── lists and entries ───────────────────────────────────────────────────────────────────────

  async lists(objectId?: string): Promise<CrmList[]> {
    return this.listRows
      .filter((l) => objectId === undefined || l.objectId === objectId)
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || (a.slug < b.slug ? -1 : 1))
      .map(copyList)
  }

  async list(idOrSlug: string): Promise<CrmList | null> {
    const l = this.listRows.find((x) => x.id === idOrSlug || x.slug === idOrSlug)
    return l ? copyList(l) : null
  }

  async addList(l: Omit<CrmList, 'id'>): Promise<CrmList> {
    if (this.listRows.some((x) => x.slug === l.slug)) throw new Error(`A list "${l.slug}" exists already.`)
    if (!this.objectRows.some((o) => o.id === l.objectId)) throw new Error(`No object ${l.objectId}.`)
    const row: CrmList = { ...copyList({ ...l, id: '' }), id: randomUuid(), sharedUserIds: [...new Set(l.sharedUserIds)].sort(), sharedGroupIds: [...new Set(l.sharedGroupIds)].sort() }
    this.listRows.push(row)
    return copyList(row)
  }

  async updateList(id: string, patch: Partial<Pick<CrmList, 'title' | 'visibility' | 'sharedUserIds' | 'sharedGroupIds'>>): Promise<CrmList> {
    const l = this.listRows.find((x) => x.id === id)
    if (!l) throw new Error(`No list ${id}.`)
    if (patch.title !== undefined) l.title = patch.title
    if (patch.visibility !== undefined) l.visibility = patch.visibility
    if (patch.sharedUserIds !== undefined) l.sharedUserIds = [...new Set(patch.sharedUserIds)].sort()
    if (patch.sharedGroupIds !== undefined) l.sharedGroupIds = [...new Set(patch.sharedGroupIds)].sort()
    return copyList(l)
  }

  async deleteList(id: string): Promise<boolean> {
    if (!this.listRows.some((l) => l.id === id)) return false
    const entries = new Set(this.entryRows.filter((e) => e.listId === id).map((e) => e.id))
    const attributes = new Set(this.attributeRows.filter((a) => a.listId === id).map((a) => a.id))
    this.valueRows = this.valueRows.filter((v) => !(v.entryId && entries.has(v.entryId)) && !attributes.has(v.attributeId))
    this.entryRows = this.entryRows.filter((e) => e.listId !== id)
    this.attributeRows = this.attributeRows.filter((a) => a.listId !== id)
    this.viewRows = this.viewRows.filter((v) => v.listId !== id)
    this.listRows = this.listRows.filter((l) => l.id !== id)
    return true
  }

  async addEntry(e: { listId: string; recordId: string; createdBy: Actor; at: Date }): Promise<ListEntry> {
    const list = this.listRows.find((l) => l.id === e.listId)
    const record = this.recordRows.get(e.recordId)
    if (!list) throw new Error(`No list ${e.listId}.`)
    if (!record) throw new Error(`No record ${e.recordId}.`)
    if (record.objectId !== list.objectId) throw new Error('The record is not of the list’s object.')
    if (this.entryRows.some((x) => x.listId === e.listId && x.recordId === e.recordId)) throw new Error('The record is in this list already.')
    const row: ListEntry = { id: randomUuid(), listId: e.listId, recordId: e.recordId, createdAt: e.at, createdBy: { ...e.createdBy } }
    this.entryRows.push(row)
    return { ...row }
  }

  async entry(id: string): Promise<ListEntry | null> {
    const e = this.entryRows.find((x) => x.id === id)
    return e ? { ...e } : null
  }

  async entries(ids: readonly string[]): Promise<ListEntry[]> {
    const wanted = new Set(ids)
    return this.entryRows.filter((e) => wanted.has(e.id)).map((e) => ({ ...e }))
  }

  async entriesOfRecord(recordId: string): Promise<ListEntry[]> {
    return this.entryRows.filter((e) => e.recordId === recordId).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime()).map((e) => ({ ...e }))
  }

  async entriesOfRecords(recordIds: readonly string[]): Promise<ListEntry[]> {
    return this.entryRows.filter((e) => recordIds.includes(e.recordId)).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime()).map((e) => ({ ...e }))
  }

  async entryOf(listId: string, recordId: string): Promise<ListEntry | null> {
    const e = this.entryRows.find((x) => x.listId === listId && x.recordId === recordId)
    return e ? { ...e } : null
  }

  async removeEntry(id: string): Promise<boolean> {
    if (!this.entryRows.some((e) => e.id === id)) return false
    this.entryRows = this.entryRows.filter((e) => e.id !== id)
    this.valueRows = this.valueRows.filter((v) => v.entryId !== id)
    return true
  }

  async entryCounts(): Promise<Map<string, number>> {
    const out = new Map<string, number>()
    for (const e of this.entryRows) out.set(e.listId, (out.get(e.listId) ?? 0) + 1)
    return out
  }

  // ── views ───────────────────────────────────────────────────────────────────────────────────

  async views(owner: { objectId: string } | { listId: string }): Promise<View[]> {
    return this.viewRows
      .filter((v) => ('objectId' in owner ? v.objectId === owner.objectId : v.listId === owner.listId))
      .sort((a, b) => a.position - b.position || a.createdAt.getTime() - b.createdAt.getTime())
      .map(copyView)
  }

  async view(id: string): Promise<View | null> {
    const v = this.viewRows.find((x) => x.id === id)
    return v ? copyView(v) : null
  }

  async addView(v: Omit<View, 'id' | 'position' | 'createdAt' | 'updatedAt'>, at: Date): Promise<View> {
    if ((v.objectId === null) === (v.listId === null)) throw new Error('A view is over an object or a list.')
    const siblings = this.viewRows.filter((x) => (v.objectId ? x.objectId === v.objectId : x.listId === v.listId))
    const row: View = { ...copyView({ ...v, id: '', position: 0, createdAt: at, updatedAt: at }), id: randomUuid(), position: siblings.reduce((m, x) => Math.max(m, x.position + 1), 0) }
    this.viewRows.push(row)
    return copyView(row)
  }

  async updateView(id: string, patch: Partial<Pick<View, 'title' | 'kind' | 'filter' | 'sorts' | 'groupBy' | 'columns' | 'sumAttribute' | 'visibility' | 'position'>>, at: Date): Promise<View> {
    const v = this.viewRows.find((x) => x.id === id)
    if (!v) throw new Error(`No view ${id}.`)
    Object.assign(v, structuredClone(Object.fromEntries(Object.entries(patch).filter(([, x]) => x !== undefined))), { updatedAt: at })
    return copyView(v)
  }

  async deleteView(id: string): Promise<boolean> {
    const before = this.viewRows.length
    this.viewRows = this.viewRows.filter((v) => v.id !== id)
    return this.viewRows.length < before
  }

  // ── notes ───────────────────────────────────────────────────────────────────────────────────

  async notes(recordId: string): Promise<Note[]> {
    return this.noteRows.filter((n) => n.recordId === recordId).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()).map((n) => ({ ...n }))
  }

  async note(id: string): Promise<Note | null> {
    const n = this.noteRows.find((x) => x.id === id)
    return n ? { ...n } : null
  }

  async addNote(n: { recordId: string; title: string | null; body: string; by: Actor; at: Date }): Promise<Note> {
    if (!this.recordRows.has(n.recordId)) throw new Error(`No record ${n.recordId}.`)
    const row: Note = { id: randomUuid(), recordId: n.recordId, title: n.title, body: n.body, createdBy: { ...n.by }, createdAt: n.at, updatedAt: n.at, updatedBy: { ...n.by } }
    this.noteRows.push(row)
    return { ...row }
  }

  async updateNote(id: string, patch: { title?: string | null; body?: string }, by: Actor, at: Date): Promise<Note> {
    const n = this.noteRows.find((x) => x.id === id)
    if (!n) throw new Error(`No note ${id}.`)
    if (patch.title !== undefined) n.title = patch.title
    if (patch.body !== undefined) n.body = patch.body
    n.updatedAt = at
    n.updatedBy = { ...by }
    return { ...n }
  }

  async deleteNote(id: string): Promise<boolean> {
    const before = this.noteRows.length
    this.noteRows = this.noteRows.filter((n) => n.id !== id)
    return this.noteRows.length < before
  }

  async forgetMember(memberId: string, at: Date): Promise<void> {
    this.viewRows = this.viewRows.filter((v) => !(v.visibility === 'personal' && v.ownerId === memberId))
    for (const l of this.listRows) l.sharedUserIds = l.sharedUserIds.filter((x) => x !== memberId)
    for (const v of this.valueRows) if (v.activeUntil === null && v.data.memberId === memberId) v.activeUntil = at
  }

  // ── sync ────────────────────────────────────────────────────────────────────────────────────

  async lastChanges(recordIds: readonly string[], attributeIds: readonly string[]): Promise<Map<string, Date>> {
    const r = new Set(recordIds)
    const a = new Set(attributeIds)
    const out = new Map<string, Date>()
    for (const v of this.valueRows) {
      if (v.recordId === null || !r.has(v.recordId) || !a.has(v.attributeId)) continue
      const at = v.activeUntil && v.activeUntil > v.activeFrom ? v.activeUntil : v.activeFrom
      const k = `${v.recordId}|${v.attributeId}`
      const was = out.get(k)
      if (!was || at > was) out.set(k, at)
    }
    return out
  }

  async syncSources(): Promise<SyncSource[]> {
    return [...this.sourceRows]
      .sort((a, b) => (a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : a.createdAt.getTime() - b.createdAt.getTime() || (a.id < b.id ? -1 : 1)))
      .map(copySource)
  }

  async syncSource(kind: SyncSourceKind, listId: string | null): Promise<SyncSource | null> {
    const s = this.sourceRows.find((x) => x.kind === kind && x.listId === listId)
    return s ? copySource(s) : null
  }

  async putSyncSource(s: { kind: SyncSourceKind; listId: string | null; by: string | null; at: Date } & SyncSourcePatch): Promise<SyncSource> {
    if ((s.kind === 'contacts') !== (s.listId === null)) throw new Error('A contacts source has no list; an email_list source has one.')
    let row = this.sourceRows.find((x) => x.kind === s.kind && x.listId === s.listId)
    if (!row) {
      row = { id: randomUuid(), kind: s.kind, listId: s.listId, on: false, keepSyncing: true, cursor: null, lastRunAt: null, lastError: null, createdBy: s.by, createdAt: s.at, updatedAt: s.at }
      this.sourceRows.push(row)
    }
    if (s.on !== undefined) row.on = s.on
    if (s.keepSyncing !== undefined) row.keepSyncing = s.keepSyncing
    if (s.cursor !== undefined) row.cursor = s.cursor ? { ...s.cursor } : null
    if (s.lastRunAt !== undefined) row.lastRunAt = s.lastRunAt
    if (s.lastError !== undefined) row.lastError = s.lastError
    row.updatedAt = s.at
    return copySource(row)
  }

  async syncLink(sourceKind: SyncLinkKind, sourceId: string): Promise<SyncLink | null> {
    const l = this.linkRows.find((x) => x.sourceKind === sourceKind && x.sourceId === sourceId)
    return l ? copyLink(l) : null
  }

  async addSyncLink(l: Omit<SyncLink, 'id'>): Promise<SyncLink> {
    if (!this.recordRows.has(l.recordId)) throw new Error(`No record ${l.recordId}.`)
    if ((l.sourceKind === 'contacts') !== (l.listId === null)) throw new Error('A contacts link has no list; an email link has one.')
    if (this.linkRows.some((x) => x.sourceKind === l.sourceKind && x.sourceId === l.sourceId)) throw new Error(`The ${l.sourceKind === 'contacts' ? 'contact' : 'audience entry'} ${l.sourceId} is linked to a record already.`)
    const row: SyncLink = { ...copyLink({ ...l, id: '' }), id: randomUuid() }
    this.linkRows.push(row)
    return copyLink(row)
  }

  async updateSyncLink(id: string, patch: { base?: SyncBase; syncedAt?: Date; lastError?: string | null }): Promise<void> {
    const l = this.linkRows.find((x) => x.id === id)
    if (!l) throw new Error(`No sync link ${id}.`)
    if (patch.base !== undefined) l.base = structuredClone(patch.base)
    if (patch.syncedAt !== undefined) l.syncedAt = patch.syncedAt
    if (patch.lastError !== undefined) l.lastError = patch.lastError
  }

  async deleteSyncLink(id: string): Promise<boolean> {
    const before = this.linkRows.length
    this.linkRows = this.linkRows.filter((x) => x.id !== id)
    return this.linkRows.length < before
  }

  async syncLinkCounts(): Promise<Map<string, number>> {
    const records = new Map<string, Set<string>>()
    for (const l of this.linkRows) {
      const k = l.sourceKind === 'contacts' ? 'contacts' : `email:${l.listId}`
      records.set(k, (records.get(k) ?? new Set()).add(l.recordId))
    }
    return new Map([...records].map(([k, ids]) => [k, ids.size]))
  }

  async syncLinkErrors(limit: number): Promise<SyncLink[]> {
    return this.linkRows
      .filter((l) => l.lastError !== null)
      .sort((a, b) => b.syncedAt.getTime() - a.syncedAt.getTime() || (a.id < b.id ? -1 : 1))
      .slice(0, limit)
      .map(copyLink)
  }

  async syncPushQueue(attributeIds: readonly string[], limit: number): Promise<SyncLink[]> {
    const a = new Set(attributeIds)
    const changed = (l: SyncLink) =>
      this.valueRows.some(
        (v) =>
          v.recordId === l.recordId &&
          a.has(v.attributeId) &&
          ((v.activeFrom > l.syncedAt && !(v.setBy.kind === 'sync' && v.setBy.id === 'contacts')) || (v.activeUntil !== null && v.activeUntil > l.syncedAt)),
      )
    return this.linkRows
      .filter((l) => l.sourceKind === 'contacts' && changed(l))
      .sort((x, y) => x.syncedAt.getTime() - y.syncedAt.getTime() || (x.id < y.id ? -1 : 1))
      .slice(0, limit)
      .map(copyLink)
  }
}

const byFrom = (a: StoredValue, b: StoredValue) => a.activeFrom.getTime() - b.activeFrom.getTime() || Number(a.id) - Number(b.id)
const copyValue = (v: StoredValue): StoredValue => ({ ...v, data: { ...v.data }, setBy: { ...v.setBy } })
const copyList = (l: CrmList): CrmList => ({ ...l, sharedUserIds: [...l.sharedUserIds], sharedGroupIds: [...l.sharedGroupIds], createdBy: { ...l.createdBy } })
const copySource = (s: SyncSource): SyncSource => ({ ...s, cursor: s.cursor ? { ...s.cursor } : null })
const copyLink = (l: SyncLink): SyncLink => ({ ...l, base: structuredClone(l.base) })
const copyView = (v: View): View => ({ ...v, filter: v.filter ? structuredClone(v.filter) : null, sorts: v.sorts.map((s) => ({ ...s })), columns: v.columns.map((c) => ({ ...c })) })

function groupBy<T>(list: readonly T[], key: (x: T) => string): Map<string, T[]> {
  const out = new Map<string, T[]>()
  for (const x of list) out.set(key(x), [...(out.get(key(x)) ?? []), x])
  return out
}
