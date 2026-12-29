import type { StandardObject, StandardView } from './types'

/**
 * The standard objects, created when the module is switched on (official.ts start, and before the
 * first tool call): People, Companies and Deals with Attio's standard attributes. Seeding is
 * idempotent by slug (store.seedStandard): it creates what is missing and never changes what a
 * company has edited since (titles, options, archived attributes stay as they are).
 *
 * Relations (Attio's relationship attributes, two attributes that are each other's inverse):
 *  - People.company (one) ↔ Companies.team (many)
 *  - Deals.associated_company (one) ↔ Companies.deals (many)
 *  - Deals.associated_people (many) ↔ People.deals (many)
 *
 * A deal's next step (text and due day) is what its status hint reads (attention.ts); the stages Won and
 * Lost come closed: a deal there shows none.
 */
export const STANDARD_OBJECTS: readonly StandardObject[] = [
  {
    slug: 'people',
    singular: 'Person',
    plural: 'People',
    attributes: [
      { slug: 'name', title: 'Name', type: 'text', locked: true },
      { slug: 'email_addresses', title: 'Email addresses', type: 'email', multi: true, unique: true, locked: true },
      { slug: 'phone_numbers', title: 'Phone numbers', type: 'phone', multi: true },
      { slug: 'job_title', title: 'Job title', type: 'text' },
      { slug: 'company', title: 'Company', type: 'relation', relation: { object: 'companies', inverse: 'team' } },
      { slug: 'description', title: 'Description', type: 'text' },
      { slug: 'linkedin', title: 'LinkedIn', type: 'url' },
      { slug: 'deals', title: 'Deals', type: 'relation', multi: true, relation: { object: 'deals', inverse: 'associated_people' } },
    ],
  },
  {
    slug: 'companies',
    singular: 'Company',
    plural: 'Companies',
    attributes: [
      { slug: 'name', title: 'Name', type: 'text', locked: true },
      { slug: 'domains', title: 'Domains', type: 'domain', multi: true, unique: true, locked: true },
      { slug: 'description', title: 'Description', type: 'text' },
      { slug: 'categories', title: 'Categories', type: 'select', multi: true, options: [] },
      { slug: 'team', title: 'Team', type: 'relation', multi: true, relation: { object: 'people', inverse: 'company' } },
      { slug: 'deals', title: 'Deals', type: 'relation', multi: true, relation: { object: 'deals', inverse: 'associated_company' } },
      { slug: 'linkedin', title: 'LinkedIn', type: 'url' },
    ],
  },
  {
    slug: 'deals',
    singular: 'Deal',
    plural: 'Deals',
    attributes: [
      { slug: 'name', title: 'Deal name', type: 'text', required: true, locked: true },
      {
        slug: 'stage',
        title: 'Deal stage',
        type: 'status',
        required: true,
        options: [
          { title: 'Lead', color: 'gray' },
          { title: 'In progress', color: 'blue' },
          { title: 'Won', color: 'green', closed: true },
          { title: 'Lost', color: 'pink', closed: true },
        ],
      },
      { slug: 'next_step', title: 'Next step', type: 'text' },
      { slug: 'next_step_on', title: 'Next step due', type: 'date' },
      { slug: 'owner', title: 'Deal owner', type: 'member' },
      { slug: 'value', title: 'Deal value', type: 'currency', currency: 'EUR' },
      { slug: 'close_date', title: 'Close date', type: 'date' },
      { slug: 'associated_company', title: 'Associated company', type: 'relation', relation: { object: 'companies', inverse: 'deals' } },
      { slug: 'associated_people', title: 'Associated people', type: 'relation', multi: true, relation: { object: 'people', inverse: 'deals' } },
    ],
  },
]

/** One shared table per standard object (Attio's "All people" …), and the deals board by stage. */
export const STANDARD_VIEWS: readonly StandardView[] = [
  { object: 'people', title: 'All people', kind: 'table', columns: ['name', 'in_pipelines', 'email_addresses', 'company', 'job_title', 'last_interaction', 'strength', 'knows_best'] },
  { object: 'companies', title: 'All companies', kind: 'table', columns: ['name', 'in_pipelines', 'domains', 'categories', 'team', 'last_interaction', 'strength'] },
  { object: 'deals', title: 'All deals', kind: 'table', columns: ['name', 'stage', 'attention', 'next_step', 'next_step_on', 'owner', 'value', 'close_date', 'associated_company'] },
  { object: 'deals', title: 'Deals by stage', kind: 'board', groupBy: 'stage', sumAttribute: 'value', columns: ['name', 'attention', 'value', 'owner', 'associated_company'] },
]

/** The attribute that names a record of an object, and the ones that key it (display name, search, anchoring). */
export const NAME_SLUG = 'name'
export const IDENTITY_SLUGS = { people: 'email_addresses', companies: 'domains' } as const
