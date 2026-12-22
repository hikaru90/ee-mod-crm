/** `$app/stores` inside a module island. Supported: page (a store of the `$app/state` page). */
import { toStore, type Readable } from 'svelte/store'
import { page as pageState } from './state'

const pageStore = () =>
  toStore(() => ({
    url: pageState.url,
    params: pageState.params,
    data: pageState.data,
    form: pageState.form,
    status: pageState.status,
    error: pageState.error,
    route: pageState.route,
    state: pageState.state,
  }))
type Page = ReturnType<typeof pageStore> extends Readable<infer T> ? T : never

// Made on the first subscribe: `toStore` reads the page at once, and the kernel's UI kit loads this file
// before the island has its props.
let store: Readable<Page> | null = null
export const page: Readable<Page> = {
  subscribe: (run, invalidate) => (store ??= pageStore()).subscribe(run, invalidate),
}
