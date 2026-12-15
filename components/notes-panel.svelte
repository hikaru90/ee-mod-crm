<script lang="ts">
  import Pencil from '@lucide/svelte/icons/pencil'
  import Trash2 from '@lucide/svelte/icons/trash-2'
  import { AlertDialog, Button, ErrorNotice, Input, Textarea, uiLocale } from 'eigen-sdk/official/ui'
  import { post, shownOf, type Shown } from '../ui/client'
  import { actorName, m } from '../ui/words'
  import type { NoteWire } from '../ui/wire'

  /**
   * A record's notes (crm.notes_list): write one (crm.note_add), and the author or an admin edits
   * (crm.note_edit) or deletes it (crm.note_delete). Notes are markdown; shown as written.
   */
  let { notes, recordId, me, admin, onChanged }: { notes: NoteWire[]; recordId: string; me: string; admin: boolean; onChanged: () => Promise<void> } = $props()

  let title = $state('')
  let body = $state('')
  let editing = $state<string | null>(null)
  let editTitle = $state('')
  let editBody = $state('')
  let removing = $state<NoteWire | null>(null)
  let busy = $state(false)
  let shown = $state<Shown | null>(null)

  const when = (iso: string) => new Date(iso).toLocaleString(uiLocale(), { dateStyle: 'medium', timeStyle: 'short' })
  const mine = (n: NoteWire) => admin || n.createdBy.id === me

  async function call(action: string, input: Record<string, unknown>, attempted: string): Promise<boolean> {
    busy = true
    shown = null
    try {
      await post(action, input)
      await onChanged()
      return true
    } catch (err) {
      shown = shownOf(err, attempted)
      return false
    } finally {
      busy = false
    }
  }

  async function add(e: SubmitEvent): Promise<void> {
    e.preventDefault()
    if (await call('noteAdd', { recordId, title: title.trim() || null, body }, m.crm_attempted_note_add())) {
      title = ''
      body = ''
    }
  }

  function startEdit(n: NoteWire): void {
    editing = n.id
    editTitle = n.title ?? ''
    editBody = n.body
  }

  async function saveEdit(e: SubmitEvent): Promise<void> {
    e.preventDefault()
    if (!editing) return
    if (await call('noteEdit', { noteId: editing, title: editTitle.trim() || null, body: editBody }, m.crm_attempted_note_edit())) editing = null
  }

  async function remove(): Promise<void> {
    const n = removing
    if (!n) return
    removing = null
    await call('noteDelete', { noteId: n.id }, m.crm_attempted_note_delete())
  }
</script>

<div class="flex flex-col gap-4" data-testid="crm-notes">
  <form class="flex flex-col gap-2 rounded-lg border border-border bg-card p-3" onsubmit={add}>
    <Input bind:value={title} placeholder={m.crm_note_title_placeholder()} maxlength={200} dictation={false} aria-label={m.crm_note_title()} />
    <Textarea bind:value={body} rows={3} placeholder={m.crm_note_body_placeholder()} aria-label={m.crm_note_body()} data-testid="crm-note-body" />
    <Button type="submit" size="sm" class="self-start" disabled={busy || body.trim() === ''} data-testid="crm-note-add">{m.crm_note_add()}</Button>
  </form>

  {#if shown}<ErrorNotice class="text-xs" error={shown.error} agent={shown.agent} attempted={shown.attempted} />{/if}

  <ol class="flex flex-col gap-3">
    {#each notes as n (n.id)}
      <li class="rounded-lg border border-border bg-card p-3 text-sm" data-testid="crm-note">
        {#if editing === n.id}
          <form class="flex flex-col gap-2" onsubmit={saveEdit}>
            <Input bind:value={editTitle} placeholder={m.crm_note_title_placeholder()} maxlength={200} dictation={false} aria-label={m.crm_note_title()} />
            <Textarea bind:value={editBody} rows={4} aria-label={m.crm_note_body()} />
            <div class="flex gap-2">
              <Button type="submit" size="sm" disabled={busy || editBody.trim() === ''}>{m.crm_save()}</Button>
              <Button type="button" size="sm" variant="outline" onclick={() => (editing = null)}>{m.crm_cancel()}</Button>
            </div>
          </form>
        {:else}
          <div class="flex items-start gap-2">
            <div class="min-w-0 flex-1">
              {#if n.title}<p class="font-medium">{n.title}</p>{/if}
              <p class="mt-0.5 whitespace-pre-wrap [overflow-wrap:anywhere] text-foreground/90">{n.body}</p>
              <p class="mt-2 text-xs text-muted-foreground">
                {m.crm_note_by({ name: actorName(n.createdBy), when: when(n.createdAt) })}{#if n.updatedAt !== n.createdAt}
                  · {m.crm_note_edited({ name: actorName(n.updatedBy), when: when(n.updatedAt) })}{/if}
              </p>
            </div>
            {#if mine(n)}
              <Button type="button" size="icon-xs" variant="ghost" onclick={() => startEdit(n)} aria-label={m.crm_note_edit()}><Pencil aria-hidden="true" /></Button>
              <Button type="button" size="icon-xs" variant="ghost" onclick={() => (removing = n)} aria-label={m.crm_note_delete()}><Trash2 aria-hidden="true" /></Button>
            {/if}
          </div>
        {/if}
      </li>
    {:else}
      <li class="text-sm text-muted-foreground">{m.crm_notes_none()}</li>
    {/each}
  </ol>
</div>

<AlertDialog.Root open={removing !== null} onOpenChange={(o) => !o && (removing = null)}>
  <AlertDialog.Content>
    <AlertDialog.Header>
      <AlertDialog.Title>{m.crm_note_delete_title()}</AlertDialog.Title>
      <AlertDialog.Description>{m.crm_note_delete_body()}</AlertDialog.Description>
    </AlertDialog.Header>
    <AlertDialog.Footer>
      <AlertDialog.Cancel>{m.crm_cancel()}</AlertDialog.Cancel>
      <Button type="button" variant="destructive" onclick={remove}>{m.crm_delete()}</Button>
    </AlertDialog.Footer>
  </AlertDialog.Content>
</AlertDialog.Root>
