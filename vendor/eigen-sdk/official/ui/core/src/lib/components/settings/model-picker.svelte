<script lang="ts">
  import ChevronDown from '@lucide/svelte/icons/chevron-down'
  import { Combobox } from 'bits-ui'
  import { Input } from '../ui/input'
  import * as Select from '../ui/select'
  import { m } from '../../paraglide/messages.js'

  /**
   * The combo box for a model (or voice) of the company's own provider (owner, 2026-12-22): type into
   * the field and the list under it narrows; a name the list does not have is taken as typed. In a form,
   * `name` posts it. A provider may list well over a thousand, so only the first matches are drawn.
   */
  let {
    id,
    options,
    recommended = [],
    value,
    disabled = false,
    name,
    required = false,
    onpick,
  }: {
    id: string
    options: readonly string[]
    /** Named first and marked: models we know work well. */
    recommended?: readonly string[]
    value: string
    disabled?: boolean
    name?: string
    required?: boolean
    onpick: (value: string) => void
  } = $props()

  const SHOWN = 50
  let open = $state(false)
  /** What was typed since the list opened; null = nothing yet, so the whole list shows. */
  let search = $state<string | null>(null)
  let escaped = false

  const ordered = $derived([...recommended, ...options.filter((o) => !recommended.includes(o))])
  const typed = $derived((search ?? '').trim())
  const matches = $derived(ordered.filter((o) => o.toLowerCase().includes(typed.toLowerCase())))
  const custom = $derived(typed !== '' && !ordered.includes(typed) ? typed : null)

  function choose(choice: string) {
    search = null
    if (choice && choice !== value) onpick(choice)
  }

  /** Leaving the field keeps a name nothing in the list resembles; half a search goes back to what was chosen. */
  function onOpenChange(next: boolean) {
    if (next) return
    if (!escaped && custom && matches.length === 0) choose(custom)
    search = null
    escaped = false
  }

  function onclick(e: MouseEvent & { currentTarget: HTMLInputElement }) {
    if (open) return
    open = true
    e.currentTarget.select()
  }
</script>

<Combobox.Root type="single" bind:value={() => value, choose} bind:open {onOpenChange} {disabled} allowDeselect={false}>
  <div class="relative w-full min-w-0">
    <Combobox.Input {id}>
      {#snippet child({ props })}
        <Input
          {...props}
          {name}
          {required}
          {onclick}
          value={search ?? value}
          oninput={(e) => {
            search = e.currentTarget.value
            open = true
            if (typeof props.oninput === 'function') props.oninput(e)
          }}
          onkeydown={(e) => {
            escaped = e.key === 'Escape'
            if (typeof props.onkeydown === 'function') props.onkeydown(e)
          }}
          dictation={false}
          autocomplete="off"
          autocapitalize="off"
          spellcheck={false}
          placeholder={m.settings_llm_model_search()}
          class="truncate pr-9"
          data-testid={id}
        />
      {/snippet}
    </Combobox.Input>
    <ChevronDown class="pointer-events-none absolute top-1/2 right-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
  </div>
  <Select.Content class="z-[70] max-h-72 w-(--bits-combobox-anchor-width)" preventScroll={false} data-testid="{id}-list">
    {#each matches.slice(0, SHOWN) as option (option)}
      <Select.Item value={option} label={option}>
        <span class="min-w-0 truncate" title={option}
          >{recommended.includes(option) ? m.settings_llm_recommended({ model: option }) : option}</span
        >
      </Select.Item>
    {/each}
    {#if matches.length > SHOWN}
      <p class="px-2 py-2 text-xs text-muted-foreground">{m.settings_llm_model_more({ count: matches.length - SHOWN })}</p>
    {/if}
    {#if custom}
      <div class="sticky bottom-0 rounded-lg bg-popover">
        <Select.Item value={custom} label={custom} data-testid="{id}-typed">
          <span class="min-w-0 truncate">{m.settings_llm_model_use({ model: custom })}</span>
        </Select.Item>
      </div>
    {/if}
  </Select.Content>
</Combobox.Root>
