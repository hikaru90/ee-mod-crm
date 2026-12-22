import { describe, expect, it } from 'vitest'
import { render } from 'vitest-browser-svelte'
import { page } from 'vitest/browser'
import Page from './+page.svelte'

const object = { id: 'o1', slug: 'people', singular: 'Person', plural: 'People' }
const props = { data: { gate: null, crm: { list: null, object, objects: [object], canChange: true, attributes: [] } }, form: null, params: {} } as never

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
