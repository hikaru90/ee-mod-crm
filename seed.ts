import { STANDARD_OBJECTS, STANDARD_VIEWS } from './standard'
import type { CrmObject, CrmStore, NewAttribute, StandardAttribute, StandardObject, StandardView } from './types'

/**
 * Creates what is missing of the standard objects and their attributes (standard.ts), through the
 * store's own API, so both stores seed alike. Idempotent:
 *  - an object is created once (by slug); its standard views only then — a view the company deleted
 *    later is not brought back;
 *  - a missing standard attribute is added (a later version's new one); an existing one, archived or
 *    retitled, stays as it is — also a company's own of another type, or one of a list over the object
 *    (they share the object's slugs): the standard one is then not added. A relation pair is added together, when both objects exist.
 */
export async function seedStandard(
  store: CrmStore,
  at: Date,
  objects: readonly StandardObject[] = STANDARD_OBJECTS,
  views: readonly StandardView[] = STANDARD_VIEWS,
): Promise<void> {
  const bySlug = new Map<string, CrmObject>()
  const created = new Set<string>()
  for (const def of objects) {
    let o = await store.object(def.slug)
    if (!o) {
      o = await store.addObject({ slug: def.slug, singular: def.singular, plural: def.plural, standard: true }, at)
      created.add(def.slug)
    }
    bySlug.set(def.slug, o)
  }

  const positionOf = (objectSlug: string, slug: string) => objects.find((o) => o.slug === objectSlug)!.attributes.findIndex((x) => x.slug === slug)
  const asNew = (objectId: string, a: StandardAttribute, targetObjectId: string | null, objectSlug: string): NewAttribute => ({
    objectId,
    position: positionOf(objectSlug, a.slug),
    listId: null,
    slug: a.slug,
    title: a.title,
    type: a.type,
    multi: a.multi ?? false,
    unique: a.unique ?? false,
    required: a.required ?? false,
    standard: true,
    locked: a.locked ?? false,
    config: {
      ...(a.currency ? { currency: a.currency } : {}),
      // The store sets each side's inverseAttributeId when it adds the pair.
      ...(targetObjectId ? { relation: { targetObjectId, inverseAttributeId: '' } } : {}),
    },
    options: a.options ?? [],
  })

  for (const def of objects) {
    const o = bySlug.get(def.slug)!
    const onLists = new Set<string>()
    for (const l of await store.lists(o.id)) for (const a of await store.attributes({ listId: l.id }, true)) onLists.add(a.slug)
    for (const a of def.attributes) {
      const have = await store.attributes({ objectId: o.id }, true)
      if (have.some((x) => x.slug === a.slug)) continue
      if (!a.relation) {
        if (onLists.has(a.slug)) continue
        await store.addAttribute(asNew(o.id, a, null, def.slug), at)
        continue
      }
      const target = bySlug.get(a.relation.object)
      if (!target) throw new Error(`standard attribute ${def.slug}.${a.slug} relates to ${a.relation.object}, which is not a standard object`)
      const inverseDef = objects.find((x) => x.slug === a.relation!.object)?.attributes.find((x) => x.slug === a.relation!.inverse)
      if (!inverseDef?.relation || inverseDef.relation.object !== def.slug || inverseDef.relation.inverse !== a.slug)
        throw new Error(`standard attribute ${def.slug}.${a.slug}: its inverse ${a.relation.object}.${a.relation.inverse} does not point back`)
      const theirs = await store.attributes({ objectId: target.id }, true)
      if (theirs.some((x) => x.slug === inverseDef.slug))
        throw new Error(`standard relation ${def.slug}.${a.slug}: ${a.relation.object}.${inverseDef.slug} exists alone; a relation pair is added together`)
      await store.addAttribute(asNew(o.id, a, target.id, def.slug), at, asNew(target.id, inverseDef, o.id, a.relation.object))
    }
  }

  for (const v of views) {
    if (!created.has(v.object)) continue
    const o = bySlug.get(v.object)
    if (!o) throw new Error(`standard view "${v.title}" is on ${v.object}, which is not a standard object`)
    await store.addView(
      {
        objectId: o.id,
        listId: null,
        title: v.title,
        kind: v.kind,
        filter: null,
        sorts: [],
        groupBy: v.groupBy ?? null,
        columns: v.columns.map((attribute) => ({ attribute, width: null })),
        sumAttribute: v.sumAttribute ?? null,
        visibility: 'shared',
        ownerId: 'system',
      },
      at,
    )
  }
}
