<script lang="ts">
  import type { HTMLTextareaAttributes } from 'svelte/elements'
  import { page } from '$app/state'
  import { cn, type WithElementRef, type WithoutChildren } from '../../../utils.js'
  import { fieldStates, fieldSurface } from '../field-surface'
  import DictationField from '../../../voice/dictation-field.svelte'

  let {
    ref = $bindable(null),
    value = $bindable(),
    class: className,
    'data-slot': dataSlot = 'textarea',
    dictation = true,
    containerClass,
    ...restProps
  }: WithoutChildren<WithElementRef<HTMLTextareaAttributes, HTMLTextAreaElement>> & {
    /**
     * Voice input (plan/shared-memory-voice-agent-tools.md §2): the dictation mic in the
     * bottom-right corner. `false` opts this field out (source code, data to paste);
     * read-only fields never get it.
     */
    dictation?: boolean
    /** Classes for the wrapper a dictating field sits in (its `flex-1`, a fixed width). */
    containerClass?: string
  } = $props()

  const base = cn(
    fieldSurface,
    fieldStates,
    'px-3 py-2 text-base md:text-sm placeholder:text-muted-foreground flex field-sizing-content min-h-16 w-full disabled:cursor-not-allowed disabled:opacity-50',
  )

  /** Dictation is a member's: only inside the signed-in app (the shell), never on sign-in or guest pages. */
  const dictates = $derived(dictation && page.data.shell != null && !restProps.readonly)
  const voiceTestid = $derived(`${restProps['data-testid'] ?? restProps.id ?? 'field'}-voice`)
</script>

{#if dictates}
  <DictationField field={ref} kind="textarea" disabled={!!restProps.disabled} testid={voiceTestid} class={containerClass}>
    <textarea
      bind:this={ref}
      data-slot={dataSlot}
      class={cn(base, className, 'pr-10')}
      bind:value
      {...restProps}></textarea>
  </DictationField>
{:else}
  <textarea
    bind:this={ref}
    data-slot={dataSlot}
    class={cn(base, className)}
    bind:value
    {...restProps}></textarea>
{/if}
