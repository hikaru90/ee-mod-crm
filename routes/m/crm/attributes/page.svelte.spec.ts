import { describe, expect, it } from 'vitest'
import { render } from 'vitest-browser-svelte'
import { page } from 'vitest/browser'
import Page from './+page.svelte'

const object = { id: 'o1', slug: 'people', singular: 'Person', plural: 'People' }
const props = { data: { gate: null, crm: { list: null, object, objects: [object], canChange: true, attributes: [] } }, form: null, params: {} } as never

describe('CRM fields: the stages of a deal', () => {
  const option = (id: string, title: string, closed: boolean) => ({ id, title, color: 'blue', closed, position: 0, archived: false })
  const stage = { id: 'a1', slug: 'stage', title: 'Deal stage', type: 'status', on: 'record', computed: false, multi: false, unique: false, required: true, standard: true, locked: false, archived: false, position: 0, options: [option('s1', 'Lead', false), option('s2', 'Won', true)], currency: null, relation: null, filterOps: [], sortable: true }
  const at = (slug: string) => ({ data: { gate: null, crm: { list: null, object: { ...object, slug }, objects: [object], canChange: true, attributes: [stage] } }, form: null, params: {} }) as never

  it('say whether they are closed, ticked per stage and posted with it', async () => {
    render(Page, at('deals'))
    const ticks = page.getByRole('checkbox', { name: 'Closed: no status shown' })
    await expect.element(ticks.nth(1)).toBeChecked()
    await expect.element(ticks.nth(0)).not.toBeChecked()
    const form = ticks.nth(0).element().closest('form')!
    expect([new FormData(form).get('closable'), new FormData(form).get('closed')]).toEqual(['1', null])
    await ticks.nth(0).click()
    await expect.poll(() => new FormData(form).get('closed')).toBe('on')
  })

  it('other objects’ stages have no such tick', async () => {
    render(Page, at('people'))
    await expect.element(page.getByText('Deal stage')).toBeVisible()
    await expect.element(page.getByRole('checkbox', { name: 'Closed: no status shown' })).not.toBeInTheDocument()
  })
})

describe('CRM fields: add a field', () => {
  it('posts its ticks, and starts empty again after the form was reset (SvelteKit resets it once a field was added)', async () => {
    render(Page, props)
    const form = page.getByTestId('crm-field-new').element().querySelector('form')!
    await page.getByTestId('crm-field-new-type').selectOptions('email')
    for (const name of ['multi', 'unique', 'required']) {
      expect(new FormData(form).get(name)).toBeNull()
      await page.elementLocator(form.querySelector(`#new-${name}`)!).click()
      await expect.poll(() => new FormData(form).get(name)).toBe('on')
    }
    expect(new FormData(form).get('type')).toBe('email')

    form.reset()
    await expect.element(page.elementLocator(form).getByRole('checkbox', { checked: true })).not.toBeInTheDocument()
    expect(new FormData(form).get('required')).toBeNull()
  })
})
