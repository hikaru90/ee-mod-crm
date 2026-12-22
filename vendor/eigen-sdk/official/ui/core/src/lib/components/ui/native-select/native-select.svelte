<script lang="ts">
  import CheckIcon from '@lucide/svelte/icons/check'
  import ChevronDownIcon from '@lucide/svelte/icons/chevron-down'
  import { tick } from 'svelte'
  import type { HTMLSelectAttributes } from 'svelte/elements'
  import { fieldStates, fieldSurface } from '../field-surface'
  import * as Popover from '../popover'
  import { cn, type WithElementRef } from '../../../utils.js'

  /**
   * The form drop-down: a real <select> (it posts by `name`, takes `<option>`/`<optgroup>` children, `bind:value`,
   * `onchange`, `required`) that opens the app's own glass menu, never the browser's (owner 2026-12-22: the
   * browser's menu looked different on every computer). The menu reads the select's options when it opens and
   * writes the choice back to the select, which then fires its own input and change events. An option that needs
   * an icon, a description or search is Select / Command. `size="xs"` (24px) only in a tight row, like Button.
   */
  let {
    ref = $bindable(null),
    value = $bindable(),
    size = 'default',
    class: className,
    containerClass,
    children,
    ...restProps
  }: Omit<WithElementRef<HTMLSelectAttributes, HTMLSelectElement>, 'size'> & {
    size?: 'default' | 'xs'
    /** Classes for the wrapper that carries the arrow (its `flex-1`, a fixed width). */
    containerClass?: string
  } = $props()

  type Row = { index: number; label: string; disabled: boolean; group: string | null }

  const uid = $props.id()
  let wrapper = $state<HTMLElement | null>(null)
  let list = $state<HTMLElement | null>(null)
  let open = $state(false)
  let rows = $state.raw<Row[]>([])
  let chosen = $state(-1)
  let active = $state(-1)
  let name = $state('')
  /** Opened from the keyboard: focus goes back to the select. A touch must not focus it (the phone's own picker). */
  let byKeyboard = false
  let typed = ''
  let typedAt = 0

  function readRows(select: HTMLSelectElement): Row[] {
    return [...select.options].flatMap((o, index) => {
      if (o.hidden) return []
      const group = o.parentElement instanceof HTMLOptGroupElement ? o.parentElement : null
      return [{ index, label: o.label, disabled: o.disabled || !!group?.disabled, group: group?.label ?? null }]
    })
  }

  async function show(keyboard: boolean): Promise<void> {
    if (!ref || ref.matches(':disabled')) return
    byKeyboard = keyboard
    rows = readRows(ref)
    chosen = ref.selectedIndex
    active = rows.some((r) => r.index === chosen) ? chosen : (rows.find((r) => !r.disabled)?.index ?? -1)
    name = ref.getAttribute('aria-label') ?? ref.labels?.[0]?.textContent?.trim() ?? ''
    open = true
    await tick()
    reveal()
  }

  const rowId = (index: number) => `${uid}-option-${index}`
  /** Scrolls the menu itself, never the page (scrollIntoView moved the page while the menu was being placed). */
  function reveal(): void {
    const row = document.getElementById(rowId(active))?.getBoundingClientRect()
    const menu = list?.parentElement
    if (!row || !menu) return
    const box = menu.getBoundingClientRect()
    if (row.top < box.top) menu.scrollTop -= box.top - row.top
    else if (row.bottom > box.bottom) menu.scrollTop += row.bottom - box.bottom
  }

  function choose(row: Row | undefined): void {
    if (!ref || !row || row.disabled) return
    open = false
    if (ref.selectedIndex === row.index) return
    ref.selectedIndex = row.index
    ref.dispatchEvent(new Event('input', { bubbles: true }))
    ref.dispatchEvent(new Event('change', { bubbles: true }))
  }

  function onselectkeydown(event: KeyboardEvent): void {
    if (event.ctrlKey || event.metaKey) return
    if (event.key !== ' ' && event.key !== 'ArrowDown' && event.key !== 'ArrowUp' && event.key !== 'F4') return
    event.preventDefault()
    void show(true)
  }

  function move(step: number, from: number): void {
    const usable = rows.filter((r) => !r.disabled)
    const at = usable.findIndex((r) => r.index === from)
    active = usable[Math.max(0, Math.min(usable.length - 1, at + step))]?.index ?? active
    reveal()
  }

  function onlistkeydown(event: KeyboardEvent): void {
    if (event.key === 'ArrowDown') move(1, active)
    else if (event.key === 'ArrowUp') move(-1, active)
    else if (event.key === 'Home') move(-rows.length, active)
    else if (event.key === 'End') move(rows.length, active)
    else if (event.key === 'Tab') open = false
    else if (event.key === 'Enter' || (event.key === ' ' && event.timeStamp - typedAt > 500)) choose(rows.find((r) => r.index === active))
    else if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
      typed = (event.timeStamp - typedAt > 500 ? '' : typed) + event.key.toLocaleLowerCase()
      typedAt = event.timeStamp
      const hit = rows.find((r) => !r.disabled && r.label.toLocaleLowerCase().startsWith(typed))
      if (hit) {
        active = hit.index
        reveal()
      }
    } else return
    event.preventDefault()
    event.stopPropagation()
  }
</script>

<span
  bind:this={wrapper}
  data-slot="native-select-wrapper"
  role="presentation"
  class={cn('group/select relative inline-flex w-fit max-w-full min-w-0 items-center has-[select:disabled]:opacity-50', containerClass)}
  onkeydown={onselectkeydown}
>
  <select
    bind:this={ref}
    bind:value
    data-slot="native-select"
    data-size={size}
    aria-expanded={open}
    class={cn(
      fieldSurface,
      fieldStates,
      'group-hover/select:bg-(--field-hover) w-full min-w-0 cursor-pointer appearance-none truncate select-none disabled:pointer-events-none disabled:cursor-not-allowed',
      size === 'xs' ? 'h-(--control-h-xs) rounded-(--button-radius-xs) pr-6 pl-2 text-xs' : 'h-(--control-h) pr-8 pl-3 text-base md:text-sm',
      open && 'ring-2 ring-ring',
      className,
    )}
    {...restProps}
  >
    {@render children?.()}
  </select>
  <ChevronDownIcon
    class="text-muted-foreground pointer-events-none absolute {size === 'xs' ? 'right-1.5 size-3' : 'right-2.5 size-4'}"
    aria-hidden="true"
  />
  <!-- Takes the pointer, so the browser never opens its own menu; the select stays the accessible control. -->
  <button
    type="button"
    tabindex="-1"
    aria-hidden="true"
    data-slot="native-select-open"
    class="absolute inset-0 cursor-pointer disabled:cursor-not-allowed"
    disabled={!!restProps.disabled}
    onclick={() => (open ? (open = false) : void show(false))}
  ></button>
</span>

<Popover.Root bind:open>
  <Popover.Content
    customAnchor={wrapper}
    align="start"
    data-slot="native-select-content"
    class="block max-h-[min(24rem,var(--bits-popover-content-available-height))] w-auto min-w-(--bits-popover-anchor-width) overflow-y-auto p-1"
    onInteractOutside={(e) => {
      // The press on the field itself: its own click closes the menu.
      if (wrapper?.contains(e.target as Node)) e.preventDefault()
    }}
    onOpenAutoFocus={(e) => {
      e.preventDefault()
      list?.focus({ preventScroll: true })
    }}
    onCloseAutoFocus={(e) => {
      e.preventDefault()
      if (byKeyboard) ref?.focus({ preventScroll: true })
    }}
  >
    <div
      bind:this={list}
      role="listbox"
      tabindex="-1"
      aria-label={name}
      aria-activedescendant={active >= 0 ? rowId(active) : undefined}
      class="outline-hidden"
      onkeydown={onlistkeydown}
    >
      {#each rows as row, i (row.index)}
        {#if row.group !== null && row.group !== rows[i - 1]?.group}
          <div class="px-2 pt-2 pb-1 text-xs text-muted-foreground" role="presentation">{row.group}</div>
        {/if}
        <!-- svelte-ignore a11y_click_events_have_key_events (the listbox takes the keys) -->
        <div
          id={rowId(row.index)}
          role="option"
          tabindex="-1"
          aria-selected={row.index === chosen}
          aria-disabled={row.disabled}
          class={cn(
            'relative flex min-h-8 cursor-pointer items-center rounded-lg py-1.5 pr-8 pl-2 text-sm select-none',
            row.index === active && 'bg-accent text-accent-foreground',
            row.disabled && 'cursor-not-allowed opacity-50',
          )}
          onpointermove={() => {
            if (!row.disabled) active = row.index
          }}
          onclick={() => choose(row)}
        >
          {row.label}
          {#if row.index === chosen}<CheckIcon class="absolute right-2 size-4" aria-hidden="true" />{/if}
        </div>
      {/each}
    </div>
  </Popover.Content>
</Popover.Root>
