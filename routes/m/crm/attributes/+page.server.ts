import { error } from '@sveltejs/kit'
import type { Actions, PageServerLoad } from 'eigen-sdk/official/ui/types'
import { crmMessages } from '../../../../messages'
import { act, field, lines, member, orGate, run } from '../../../../ui/page-server'
import type { AttributesWire, ListWire, ObjectWire } from '../../../../ui/wire'

/**
 * /m/crm/attributes: the fields of an object (`?object=<slug>`, admins change them: they are the whole
 * company's) or of a list (`?list=<slug>`, its creator or an admin): add, rename, require, archive and
 * restore; the choices of a select and the stages of a status: add, rename, recolour, reorder,
 * mark a deal's stage closed, archive. Every form is one crm.attribute_* tool run as the signed-in member.
 */

export const load = (async ({ locals, url, request }) => {
  const { ctx, admin, locale } = await member({ locals, request })
  const read = await orGate(async () => {
    const [objects, lists] = await Promise.all([run<{ objects: ObjectWire[] }>(ctx, 'crm.objects_list', {}), run<{ lists: ListWire[] }>(ctx, 'crm.lists_list', {})])
    const listParam = url.searchParams.get('list')
    const list = listParam === null ? null : (lists.lists.find((l) => l.slug === listParam || l.id === listParam) ?? error(404, crmMessages.t('crm_err_no_list_page', locale, { list: listParam })))
    const objectSlug = list?.object ?? url.searchParams.get('object') ?? 'people'
    if (!objects.objects.some((o) => o.slug === objectSlug)) error(404, crmMessages.t('crm_err_no_object_page', locale, { slug: objectSlug }))
    const attributes = await run<AttributesWire>(ctx, 'crm.attributes_list', list ? { list: list.slug, includeArchived: true } : { object: objectSlug, includeArchived: true })
    // A list's page shows the list's own attributes; its object's are on the object's page.
    const own = attributes.attributes.filter((a) => !a.computed && (list ? a.on === 'entry' : a.on === 'record'))
    return { objects: objects.objects, lists: lists.lists, list, object: attributes.object, attributes: own, canChange: list ? list.canManage : admin }
  })
  if (read.gate) return { gate: read.gate, crm: null }
  return { gate: null, crm: read.value }
}) satisfies PageServerLoad

type Event = { locals: Parameters<typeof member>[0]['locals']; request: Request }
const ok = <A extends string>(action: A) => ({ action, ok: true as const })

const CARDINALITIES = ['one_to_one', 'one_to_many', 'many_to_one', 'many_to_many'] as const

export const actions = {
  /** crm.attribute_create: a new field (with its choices or stages, its currency, or its relation). */
  attributeCreate: async ({ locals, request }: Event) => {
    const caller = await member({ locals, request })
    const f = await request.formData()
    const type = field(f, 'type')
    const target = field(f, 'list') ? { list: field(f, 'list') } : { object: field(f, 'object') }
    const cardinality = field(f, 'cardinality')
    const input: Record<string, unknown> = {
      ...target,
      title: field(f, 'title'),
      type,
      multi: field(f, 'multi') === 'on',
      unique: field(f, 'unique') === 'on',
      required: field(f, 'required') === 'on',
      ...(type === 'select' || type === 'status' ? { options: lines(f, 'options').map((title) => ({ title })) } : {}),
      ...(type === 'currency' ? { currency: field(f, 'currency').trim().toUpperCase() } : {}),
      ...(type === 'relation'
        ? {
            relation: {
              object: field(f, 'relationObject'),
              inverseTitle: field(f, 'inverseTitle'),
              cardinality: (CARDINALITIES as readonly string[]).includes(cardinality) ? cardinality : error(400, 'The CRM page sent no cardinality.'),
            },
          }
        : {}),
    }
    const out = await act('attributeCreate', 'crm_attempted_field_create', 'crm.attribute_create', input, caller)
    return out.ok ? ok('attributeCreate') : out.failure
  },
  /** crm.attribute_update: the title and "required", and the choices or stages (add, rename, recolour, reorder, archive, restore). */
  attributeUpdate: async ({ locals, request }: Event) => {
    const caller = await member({ locals, request })
    const f = await request.formData()
    const attributeId = field(f, 'attributeId')
    const optionId = field(f, 'optionId')
    const color = field(f, 'color')
    const op = field(f, 'op')
    let change: Record<string, unknown>
    switch (op) {
      case 'field':
        change = { title: field(f, 'title'), required: field(f, 'required') === 'on' }
        break
      case 'optionAdd':
        change = { options: { add: [{ title: field(f, 'optionTitle'), ...(color ? { color } : {}) }] } }
        break
      case 'optionUpdate':
        change = { options: { update: [{ id: optionId, title: field(f, 'optionTitle'), ...(color ? { color } : {}), ...(field(f, 'closable') ? { closed: field(f, 'closed') === 'on' } : {}) }] } }
        break
      case 'optionSwap':
        // Moving one place up or down: the two options trade positions.
        change = {
          options: {
            update: [
              { id: optionId, position: Number(field(f, 'otherPosition')) },
              { id: field(f, 'otherId'), position: Number(field(f, 'position')) },
            ],
          },
        }
        break
      case 'optionArchive':
        change = { options: { archive: [optionId] } }
        break
      case 'optionRestore':
        change = { options: { restore: [optionId] } }
        break
      default:
        error(400, `The CRM page sent the unknown change "${op}".`)
    }
    const out = await act('attributeUpdate', 'crm_attempted_field_update', 'crm.attribute_update', { attributeId, ...change }, caller)
    return out.ok ? ok('attributeUpdate') : out.failure
  },
  /** crm.attribute_archive: archive (hidden, values kept) or restore a field. */
  attributeArchive: async ({ locals, request }: Event) => {
    const caller = await member({ locals, request })
    const f = await request.formData()
    const out = await act('attributeArchive', 'crm_attempted_field_archive', 'crm.attribute_archive', { attributeId: field(f, 'attributeId'), archived: field(f, 'archived') === 'true' }, caller)
    return out.ok ? ok('attributeArchive') : out.failure
  },
} satisfies Actions
