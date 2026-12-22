<script lang="ts">
  import CalendarIcon from '@lucide/svelte/icons/calendar'
  import SparklesIcon from '@lucide/svelte/icons/sparkles'
  import { getLocalTimeZone, parseDate, today as todayIn, type DateValue } from '@internationalized/date'
  import { page } from '$app/state'
  import ErrorNotice from '../../error-notice.svelte'
  import { Button } from '../button'
  import { Calendar } from '../calendar'
  import { fieldStates, fieldSurface } from '../field-surface'
  import * as Popover from '../popover'
  import { shownErrorOf, type ShownError } from '../../../errors/agent-report'
  import { m } from '../../../paraglide/messages.js'
  import { getLocale } from '../../../paraglide/runtime'
  import { cn } from '../../../utils.js'
  import DictationField from '../../../voice/dictation-field.svelte'

  /**
   * The date field (owner 2026-12-22): shadcn's date picker (Popover + Calendar), with the assistant's yellow box
   * on top where the date can be described in plain language ("next Friday"). `<Input type="date">` and
   * `type="datetime-local"` are this, so every date in the app and in every module is. The browser's own date
   * input stays underneath as the form control: it posts, validates (`required`, `min`, `max`), fires input and
   * change, and takes a date typed on the keyboard; it is seen only while it has the keyboard's focus.
   */
  let {
    ref = $bindable(null),
    value = $bindable(),
    type = 'date',
    class: className,
    'data-slot': dataSlot = 'input',
    onpick,
    ...restProps
  }: {
    value?: unknown
    ref?: HTMLInputElement | null
    type?: 'date' | 'datetime-local'
    'data-slot'?: string
    /** The person changed the date in the calendar and the calendar closed: an inline editor saves here. */
    onpick?: () => void
    class?: string
    id?: string | null
    min?: string | number | null
    max?: string | number | null
    disabled?: boolean | null
    readonly?: boolean | null
    required?: boolean | null
    /** Every other attribute goes to the form control as it is. */
    [attribute: string]: unknown
  } = $props()

  let wrapper = $state<HTMLElement | null>(null)
  let open = $state(false)
  let placeholder = $state<DateValue>()
  let words = $state('')
  let wordsField = $state<HTMLInputElement | null>(null)
  let reading = $state(false)
  let error = $state<ShownError | null>(null)
  let notFound = $state(false)
  let byKeyboard = false
  let changed = false

  const withTime = $derived(type === 'datetime-local')
  const text = $derived(typeof value === 'string' ? value : '')
  /** Only a whole four-digit-year date: the browser hands over years like 20266 while they are being typed. */
  const day = $derived(/^\d{4}-\d{2}-\d{2}(T|$)/.test(text) ? text.slice(0, 10) : '')
  const time = $derived(text.slice(11, 16))
  const picked = $derived(day ? parseDate(day) : undefined)
  const min = $derived(limit(restProps.min))
  const max = $derived(limit(restProps.max))
  const now = todayIn(getLocalTimeZone())
  const todayAllowed = $derived((!min || now.compare(min) >= 0) && (!max || now.compare(max) <= 0))
  /** The company's AI is a member's: only inside the signed-in app, never on a guest page (like dictation). */
  const describes = $derived(page.data.shell != null)
  const testid = $derived(`${restProps['data-testid'] ?? restProps.id ?? 'date'}`)

  const shown = $derived.by(() => {
    if (!picked) return ''
    const date = new Date(`${day}T${time || '00:00'}:00`)
    return new Intl.DateTimeFormat(getLocale(), { dateStyle: 'medium', ...(withTime && time ? { timeStyle: 'short' } : {}) }).format(date)
  })

  function limit(raw: unknown): DateValue | undefined {
    return typeof raw === 'string' && raw !== '' ? parseDate(raw.slice(0, 10)) : undefined
  }

  function show(keyboard: boolean): void {
    if (!ref || ref.matches(':disabled') || restProps.readonly) return
    byKeyboard = keyboard
    placeholder = picked ?? (min && now.compare(min) < 0 ? min : max && now.compare(max) > 0 ? max : now)
    words = ''
    error = null
    notFound = false
    changed = false
    open = true
  }

  function closed(): void {
    if (!changed) return
    changed = false
    onpick?.()
  }

  function close(): void {
    open = false
    closed()
  }

  /** Writes to the form control and lets it speak: `bind:value`, `oninput` and `onchange` all hear it. */
  function write(next: string): void {
    if (!ref || ref.value === next) return
    ref.value = next
    changed = true
    ref.dispatchEvent(new Event('input', { bubbles: true }))
    ref.dispatchEvent(new Event('change', { bubbles: true }))
  }

  const put = (nextDay: string, nextTime: string) => write(withTime ? `${nextDay}T${nextTime || '09:00'}` : nextDay)

  function pick(date: DateValue | undefined): void {
    // The calendar gives nothing back when the chosen day is pressed again: it stays chosen.
    if (date) put(date.toString(), time)
    if (!withTime) close()
  }

  function onfieldkeydown(event: KeyboardEvent): void {
    const opens = event.key === ' ' || event.key === 'F4' || (event.altKey && event.key === 'ArrowDown')
    if (!opens) return
    event.preventDefault()
    show(true)
  }

  async function describe(event: SubmitEvent): Promise<void> {
    event.preventDefault()
    event.stopPropagation()
    if (words.trim() === '' || reading) return
    reading = true
    error = null
    notFound = false
    try {
      const response = await fetch('/api/dates/parse', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text: words.trim(), timeZone: getLocalTimeZone(), withTime }),
      })
      const body: unknown = await response.json()
      if (!response.ok) {
        error = shownErrorOf(body) ?? { error: m.date_field_failed(), agent: null }
        return
      }
      const found = body as { day: string | null; time: string | null }
      if (!found.day) {
        notFound = true
        return
      }
      const date = parseDate(found.day)
      placeholder = date
      if ((min && date.compare(min) < 0) || (max && date.compare(max) > 0)) {
        error = { error: m.date_field_outside({ date: new Intl.DateTimeFormat(getLocale(), { dateStyle: 'medium' }).format(date.toDate(getLocalTimeZone())) }), agent: null }
        return
      }
      put(found.day, found.time ?? time)
      close()
    } catch (err) {
      error = { error: err instanceof Error ? err.message : String(err), agent: null }
    } finally {
      reading = false
    }
  }
</script>

<span
  bind:this={wrapper}
  data-slot="date-field"
  role="presentation"
  class={cn(
    fieldSurface,
    'group/date relative flex h-(--control-h) w-full min-w-36 items-center gap-2 px-3 text-base md:text-sm hover:bg-(--field-hover) has-[input[aria-invalid=true]]:ring-2 has-[input[aria-invalid=true]]:ring-destructive has-[input:disabled]:opacity-50',
    open && 'ring-2 ring-ring',
    className,
  )}
  onkeydown={onfieldkeydown}
>
  <input
    bind:this={ref}
    bind:value
    {type}
    data-slot={dataSlot}
    class="peer absolute inset-0 size-full rounded-[inherit] bg-transparent pr-9 pl-3 opacity-0 outline-hidden focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-calendar-picker-indicator]:hidden"
    {...restProps}
    max={restProps.max ?? (withTime ? '9999-12-31T23:59' : '9999-12-31')}
  />
  <span class="min-w-0 flex-1 truncate text-left peer-focus-visible:opacity-0 {shown ? '' : 'text-muted-foreground'}" aria-hidden="true">
    {shown || m.date_field_pick()}
  </span>
  <CalendarIcon class="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
  <!-- Takes the pointer, so the browser never opens its own calendar; the input stays the accessible control. -->
  <button
    type="button"
    tabindex="-1"
    aria-hidden="true"
    data-slot="date-field-open"
    class="absolute inset-0 cursor-pointer rounded-[inherit] disabled:cursor-not-allowed"
    disabled={!!restProps.disabled}
    onclick={() => (open ? close() : show(false))}
  ></button>
</span>

<Popover.Root bind:open onOpenChange={(next) => !next && closed()}>
  <Popover.Content
    customAnchor={wrapper}
    align="start"
    class="max-h-(--bits-popover-content-available-height) w-80 gap-3 overflow-y-auto p-3"
    data-testid="{testid}-calendar"
    onInteractOutside={(e) => {
      // The press on the field itself (its own click closes), or in a month / year menu opened from here.
      const target = e.target as Element
      if (wrapper?.contains(target) || target.closest('[data-slot=native-select-content]')) e.preventDefault()
    }}
    onCloseAutoFocus={(e) => {
      e.preventDefault()
      if (byKeyboard) ref?.focus({ preventScroll: true })
    }}
  >
    {#if describes}
      <form class="flex flex-col gap-2" onsubmit={describe}>
        <!-- The AI edge: the company AI reads this, so it wears the Ask field's yellow ring. -->
        <div class="ai-edge flex h-9 items-center gap-1.5 rounded-full py-1 pr-1.5 pl-1.5 focus-within:outline-2 focus-within:outline-offset-1 focus-within:outline-(--tone-yellow)">
          <span class="flex size-6 shrink-0 items-center justify-center rounded-full bg-(--tone-yellow) text-[#111]" aria-hidden="true">
            <SparklesIcon class="size-3.5" />
          </span>
          <DictationField field={wordsField} kind="input" testid="{testid}-words-voice" class="flex-1">
            <input
              bind:this={wordsField}
              data-canvas-field
              type="text"
              maxlength={200}
              class="h-7 w-full min-w-0 bg-transparent pr-8 text-base outline-hidden placeholder:text-muted-foreground md:text-sm"
              placeholder={withTime ? m.date_field_words_time_placeholder() : m.date_field_words_placeholder()}
              aria-label={m.date_field_words_label()}
              data-testid="{testid}-words"
              bind:value={words}
            />
          </DictationField>
          <Button type="submit" size="xs" disabled={reading || words.trim() === ''}>{reading ? m.date_field_reading() : m.date_field_set()}</Button>
        </div>
        {#if notFound}<p class="text-sm text-muted-foreground" role="status">{m.date_field_not_found()}</p>{/if}
        {#if error}<ErrorNotice error={error.error} agent={error.agent} attempted="Reading a date from a description" testid="{testid}-words-error" />{/if}
      </form>
    {/if}
    <Calendar
      type="single"
      class="w-full p-0"
      value={picked}
      onValueChange={pick}
      bind:placeholder
      minValue={min}
      maxValue={max}
      weekStartsOn={1}
      fixedWeeks
      captionLayout="dropdown"
      locale={getLocale()}
      calendarLabel={m.date_field_pick()}
    />
    <div class="flex items-center justify-between gap-2">
      {#if withTime}
        <input
          type="time"
          data-canvas-field
          class={cn(fieldSurface, fieldStates, 'h-(--control-h) px-3 text-base md:text-sm [&::-webkit-calendar-picker-indicator]:hidden')}
          aria-label={m.date_field_time()}
          value={time}
          disabled={!day}
          oninput={(e) => e.currentTarget.value && put(day, e.currentTarget.value)}
        />
        <Button variant="secondary" onclick={close}>{m.date_field_done()}</Button>
      {:else}
        <Button variant="ghost" size="xs" disabled={!todayAllowed} onclick={() => pick(now)}>{m.date_field_today()}</Button>
        {#if day && !restProps.required}
          <Button
            variant="ghost"
            size="xs"
            onclick={() => {
              write('')
              close()
            }}>{m.date_field_clear()}</Button
          >
        {/if}
      {/if}
    </div>
  </Popover.Content>
</Popover.Root>
