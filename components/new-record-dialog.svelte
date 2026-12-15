<script lang="ts">
  import { Button, Dialog, ErrorNotice, Input, Label } from 'eigen-sdk/official/ui'
  import { splitList } from '../ui/mapper'
  import { shownOf, type Shown } from '../ui/client'
  import { m } from '../ui/words'
  import type { AttributeWire, MemberWire, ObjectWire } from '../ui/wire'

  /**
   * "New record" (crm.record_create, `c` on the records page): the name, what keys the record (a
   * person's email addresses, a company's domains), every required field, and the stage it was asked
   * for on the board. The rest is filled in place afterwards. The page runs the tool (`onSubmit`).
   */
  let {
    open = $bindable(false),
    object,
    attributes,
    members,
    preset = {},
    onSubmit,
  }: {
    open?: boolean
    object: ObjectWire
    /** The object's own attributes (crm.attributes_list). */
    attributes: AttributeWire[]
    members: MemberWire[]
    /** Values chosen before the dialog opened (slug → option id: the board column's stage). */
    preset?: Record<string, string>
    onSubmit: (values: Record<string, unknown>) => Promise<void>
  } = $props()

  const IDENTITY: Record<string, string> = { people: 'email_addresses', companies: 'domains' }
  const fields = $derived(
    attributes.filter((a) => a.on === 'record' && !a.computed && !a.archived && a.type !== 'relation' && a.type !== 'ai' && (a.slug === 'name' || a.slug === IDENTITY[object.slug] || a.required || a.slug in preset)),
  )

  let draft = $state<Record<string, string | boolean>>({})
  let busy = $state(false)
  let shown = $state<Shown | null>(null)

  const valueOf = (a: AttributeWire): string | boolean => draft[a.slug] ?? preset[a.slug] ?? (a.type === 'checkbox' ? false : '')
  const set = (a: AttributeWire, v: string | boolean) => (draft = { ...draft, [a.slug]: v })

  /** What crm.record_create takes for a field as typed (empty fields are left out). */
  function written(a: AttributeWire, v: string | boolean): unknown {
    if (a.type === 'checkbox') return v === true
    const s = String(v).trim()
    if (s === '') return undefined
    if (a.type === 'number' || a.type === 'currency') return Number(s)
    if (a.multi && ['email', 'phone', 'url', 'domain', 'text'].includes(a.type)) return splitList(s)
    return s
  }

  function reset(): void {
    draft = {}
    shown = null
  }

  async function create(e: SubmitEvent): Promise<void> {
    e.preventDefault()
    busy = true
    shown = null
    const values: Record<string, unknown> = {}
    for (const a of fields) {
      const v = written(a, valueOf(a))
      if (v !== undefined) values[a.slug] = v
    }
    try {
      await onSubmit(values)
      open = false
      reset()
    } catch (err) {
      shown = shownOf(err, m.crm_attempted_create())
    } finally {
      busy = false
    }
  }

  const select = 'h-8 rounded-md border border-input bg-background px-2 text-sm'
</script>

<Dialog.Root bind:open onOpenChange={(o) => !o && reset()}>
  <Dialog.Content class="max-w-md" data-testid="crm-new-record">
    <Dialog.Header>
      <Dialog.Title>{m.crm_new_record({ singular: object.singular })}</Dialog.Title>
      <Dialog.Description>{m.crm_new_record_intro()}</Dialog.Description>
    </Dialog.Header>
    <form class="mt-2 flex flex-col gap-3" onsubmit={create}>
      {#each fields as a (a.id)}
        {@const id = `crm-new-${a.slug}`}
        {@const v = valueOf(a)}
        <div class="flex flex-col gap-1.5" data-testid="crm-new-field" data-attribute={a.slug}>
          <Label for={id}>{a.title}{a.required ? ' *' : ''}</Label>
          {#if a.type === 'select' || a.type === 'status'}
            <select {id} class={select} value={String(v)} required={a.required} onchange={(e) => set(a, e.currentTarget.value)}>
              <option value="">{m.crm_choose()}</option>
              {#each a.options.filter((o) => !o.archived) as o (o.id)}<option value={o.id}>{o.title}</option>{/each}
            </select>
          {:else if a.type === 'member'}
            <select {id} class={select} value={String(v)} required={a.required} onchange={(e) => set(a, e.currentTarget.value)}>
              <option value="">{m.crm_choose()}</option>
              {#each members as mem (mem.id)}<option value={mem.id}>{mem.name}</option>{/each}
            </select>
          {:else if a.type === 'checkbox'}
            <input {id} type="checkbox" class="size-4" checked={v === true} onchange={(e) => set(a, e.currentTarget.checked)} />
          {:else}
            <Input
              {id}
              type={a.type === 'number' || a.type === 'currency' ? 'number' : a.type === 'date' ? 'date' : a.type === 'email' && !a.multi ? 'email' : 'text'}
              step={a.type === 'currency' ? '0.01' : a.type === 'number' ? 'any' : undefined}
              value={String(v)}
              required={a.required}
              dictation={false}
              oninput={(e) => set(a, e.currentTarget.value)}
            />
            {#if a.multi}<p class="text-xs text-muted-foreground">{m.crm_several_values()}</p>{/if}
            {#if a.type === 'currency' && a.currency}<p class="text-xs text-muted-foreground">{a.currency}</p>{/if}
          {/if}
        </div>
      {/each}
      {#if shown}<ErrorNotice class="text-xs" error={shown.error} agent={shown.agent} attempted={shown.attempted} />{/if}
      <Dialog.Footer>
        <Button
          type="button"
          variant="outline"
          onclick={() => {
            open = false
            reset()
          }}>{m.crm_cancel()}</Button
        >
        <Button type="submit" disabled={busy} data-testid="crm-new-record-submit">{m.crm_create()}</Button>
      </Dialog.Footer>
    </form>
  </Dialog.Content>
</Dialog.Root>
