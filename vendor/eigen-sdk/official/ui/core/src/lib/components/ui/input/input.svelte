<script lang="ts">
  import type { HTMLInputAttributes, HTMLInputTypeAttribute } from 'svelte/elements'
  import { page } from '$app/state'
  import { cn, type WithElementRef } from '../../../utils.js'
  import DateField from '../date-field/date-field.svelte'
  import { fieldStates, fieldSurface } from '../field-surface'
  import DictationField from '../../../voice/dictation-field.svelte'
  import { inputTakesDictation } from '../../../voice/dictation-insert'

  type InputType = Exclude<HTMLInputTypeAttribute, 'file'>

  type Props = WithElementRef<
    Omit<HTMLInputAttributes, 'type'> &
      ({ type: 'file'; files?: FileList } | { type?: InputType; files?: undefined }) & {
        /**
         * Voice input (plan/shared-memory-voice-agent-tools.md §2): a free-text field gets
         * the dictation mic. `false` opts this field out (identifiers, filters, codes);
         * password, email, number, URL, phone, date/time, search, one-time-code and
         * read-only fields never get it.
         */
        dictation?: boolean
        /** Classes for the wrapper a dictating field sits in (its `flex-1`, a fixed width). */
        containerClass?: string
        /** Date fields: the person changed the date in the calendar and it closed (an inline editor saves here). */
        onpick?: () => void
      },
    HTMLInputElement
  >

  let {
    ref = $bindable(null),
    value = $bindable(),
    type,
    files = $bindable(),
    class: className,
    'data-slot': dataSlot = 'input',
    dictation = true,
    containerClass,
    onpick,
    ...restProps
  }: Props = $props()

  const base = cn(
    fieldSurface,
    fieldStates,
    'h-(--control-h) px-3 py-1 text-base md:text-sm placeholder:text-muted-foreground w-full min-w-0 file:text-foreground file:h-6 file:text-xs file:font-medium file:inline-flex file:border-0 file:bg-transparent disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 [&::-webkit-calendar-picker-indicator]:hidden',
  )

  /** Dictation is a member's: only inside the signed-in app (the shell), never on sign-in or guest pages. */
  const dictates = $derived(
    dictation &&
      page.data.shell != null &&
      type !== 'file' &&
      inputTakesDictation({
        type,
        autocomplete: restProps.autocomplete,
        inputmode: restProps.inputmode,
        readonly: restProps.readonly,
      }),
  )
  /** The same attributes, without the file / text union the date field does not know. */
  const dateProps = $derived(restProps as Record<string, unknown>)
  const voiceTestid = $derived(`${restProps['data-testid'] ?? restProps.id ?? 'field'}-voice`)
</script>

{#if type === 'file'}
  <input
    bind:this={ref}
    data-slot={dataSlot}
    class={cn(base, className)}
    type="file"
    bind:files
    bind:value
    {...restProps}
  />
{:else if type === 'date' || type === 'datetime-local'}
  <DateField bind:ref bind:value type={type === 'date' ? 'date' : 'datetime-local'} class={cn(className, containerClass)} data-slot={dataSlot} {onpick} {...dateProps} />
{:else if dictates}
  <DictationField field={ref} kind="input" disabled={!!restProps.disabled} testid={voiceTestid} class={containerClass}>
    <input
      bind:this={ref}
      data-slot={dataSlot}
      class={cn(base, className, 'pr-9')}
      {type}
      bind:value
      {...restProps}
    />
  </DictationField>
{:else}
  <input
    bind:this={ref}
    data-slot={dataSlot}
    class={cn(base, className)}
    {type}
    bind:value
    {...restProps}
  />
{/if}
