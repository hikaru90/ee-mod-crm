<script lang="ts">
  import { Button, Dialog, ErrorNotice, Input, Label, Textarea } from 'eigen-sdk/official/ui'
  import { post, shownOf, type Shown } from '../ui/client'
  import { m } from '../ui/words'
  import type { ListWire, ObjectWire } from '../ui/wire'

  /**
   * "New list" (crm.list_create): a process over records of one object. With stages it is a pipeline
   * (a Stage on each entry, a table and a board by stage), as in Attio.
   */
  let {
    open = $bindable(false),
    objects,
    object = 'people',
    onCreated,
  }: { open?: boolean; objects: ObjectWire[]; object?: string; onCreated: (list: ListWire) => void } = $props()

  let title = $state('')
  /** The object picked here; until then the one the page shows. */
  let over = $state<string | null>(null)
  const target = $derived(over ?? object)
  let stages = $state('')
  let visibility = $state<'team' | 'private'>('team')
  let busy = $state(false)
  let shown = $state<Shown | null>(null)

  function reset(): void {
    title = ''
    over = null
    stages = ''
    visibility = 'team'
    shown = null
  }

  async function create(e: SubmitEvent): Promise<void> {
    e.preventDefault()
    busy = true
    shown = null
    const steps = stages
      .split('\n')
      .map((s) => s.trim())
      .filter((s) => s !== '')
    try {
      const out = await post<{ list: ListWire }>('listCreate', { input: { title, object: target, visibility, ...(steps.length ? { stages: steps } : {}) } })
      open = false
      reset()
      onCreated(out.list)
    } catch (err) {
      shown = shownOf(err, m.crm_attempted_list_create())
    } finally {
      busy = false
    }
  }
</script>

<Dialog.Root bind:open onOpenChange={(o) => !o && reset()}>
  <Dialog.Content class="max-w-md" data-testid="crm-list-create">
    <Dialog.Header>
      <Dialog.Title>{m.crm_new_list()}</Dialog.Title>
      <Dialog.Description>{m.crm_new_list_intro()}</Dialog.Description>
    </Dialog.Header>
    <form class="mt-2 flex flex-col gap-3" onsubmit={create}>
      <div class="flex flex-col gap-1.5">
        <Label for="crm-list-title">{m.crm_list_title()}</Label>
        <Input id="crm-list-title" bind:value={title} required maxlength={100} dictation={false} data-testid="crm-list-title" />
      </div>
      <div class="flex flex-col gap-1.5">
        <Label for="crm-list-object">{m.crm_list_object()}</Label>
        <select id="crm-list-object" value={target} onchange={(e) => (over = e.currentTarget.value)} class="h-8 rounded-md border border-input bg-background px-2 text-sm" data-testid="crm-list-object">
          {#each objects as o (o.id)}<option value={o.slug}>{o.plural}</option>{/each}
        </select>
      </div>
      <div class="flex flex-col gap-1.5">
        <Label for="crm-list-stages">{m.crm_list_stages()}</Label>
        <Textarea id="crm-list-stages" bind:value={stages} rows={4} placeholder={m.crm_list_stages_placeholder()} data-testid="crm-list-stages" />
        <p class="text-xs text-muted-foreground">{m.crm_list_stages_help()}</p>
      </div>
      <div class="flex flex-col gap-1.5">
        <Label for="crm-list-visibility">{m.crm_list_visibility()}</Label>
        <select id="crm-list-visibility" bind:value={visibility} class="h-8 rounded-md border border-input bg-background px-2 text-sm">
          <option value="team">{m.crm_list_team()}</option>
          <option value="private">{m.crm_list_private_option()}</option>
        </select>
      </div>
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
        <Button type="submit" disabled={busy || title.trim() === ''} data-testid="crm-list-create-submit">{m.crm_create()}</Button>
      </Dialog.Footer>
    </form>
  </Dialog.Content>
</Dialog.Root>
