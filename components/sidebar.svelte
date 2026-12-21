<script lang="ts">
  /* eslint-disable svelte/no-navigation-without-resolve -- hrefs are built with resolve() plus the query string */
  import Building2 from '@lucide/svelte/icons/building-2'
  import Handshake from '@lucide/svelte/icons/handshake'
  import ListIcon from '@lucide/svelte/icons/list'
  import Lock from '@lucide/svelte/icons/lock'
  import Plus from '@lucide/svelte/icons/plus'
  import RefreshCw from '@lucide/svelte/icons/refresh-cw'
  import UserRound from '@lucide/svelte/icons/user-round'
  import Box from '@lucide/svelte/icons/box'
  import { resolve, Heading } from 'eigen-sdk/official/ui'
  import { m } from '../ui/words'
  import type { Lens, ListWire, ObjectWire } from '../ui/wire'

  /**
   * The CRM's left navigation (Attio's): Records (People, Companies, Deals and any custom object) and
   * Lists (every list the member sees), with "New list"; then Import & sync (/m/crm/sync).
   */
  let { objects, lists, lens, onNewList }: { objects: ObjectWire[]; lists: ListWire[]; lens: Lens; onNewList: () => void } = $props()

  const ICONS = { people: UserRound, companies: Building2, deals: Handshake } as const
  const iconOf = (slug: string) => (slug in ICONS ? ICONS[slug as keyof typeof ICONS] : Box)
  const href = (q: string) => `${resolve('/m/crm')}?${q}`
  const item = 'flex items-center gap-2 rounded-md px-2 py-1.5 text-sm'
</script>

<nav class="flex flex-col gap-5" aria-label={m.crm_title()} data-testid="crm-nav">
  <div class="flex flex-col gap-0.5">
    <Heading level={3} as="h2" class="px-2 pb-1 text-muted-foreground">{m.crm_nav_records()}</Heading>
    {#each objects as o (o.id)}
      {@const Icon = iconOf(o.slug)}
      {@const current = lens.kind === 'object' && lens.object === o.slug}
      <a
        href={href(`object=${encodeURIComponent(o.slug)}`)}
        aria-current={current ? 'page' : undefined}
        class={[item, current ? 'bg-muted font-medium text-foreground' : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground']}
        data-testid="crm-nav-object"
        data-object={o.slug}
      >
        <Icon class="size-4 shrink-0" aria-hidden="true" />
        <span class="truncate">{o.plural}</span>
        {#if o.recordCount !== undefined}<span class="ml-auto text-xs tabular-nums opacity-70">{o.recordCount}</span>{/if}
      </a>
    {/each}
  </div>

  <div class="flex flex-col gap-0.5">
    <Heading level={3} as="h2" class="px-2 pb-1 text-muted-foreground">{m.crm_nav_lists()}</Heading>
    {#each lists as l (l.id)}
      {@const current = lens.kind === 'list' && lens.list === l.slug}
      <a
        href={href(`list=${encodeURIComponent(l.slug)}`)}
        aria-current={current ? 'page' : undefined}
        class={[item, current ? 'bg-muted font-medium text-foreground' : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground']}
        data-testid="crm-nav-list"
        data-list={l.slug}
      >
        <ListIcon class="size-4 shrink-0" aria-hidden="true" />
        <span class="truncate">{l.title}</span>
        {#if l.visibility === 'private'}<Lock class="size-3 shrink-0 opacity-60" aria-label={m.crm_list_private()} />{/if}
        <span class="ml-auto text-xs tabular-nums opacity-70">{l.entryCount}</span>
      </a>
    {:else}
      <p class="px-2 text-xs text-muted-foreground">{m.crm_nav_no_lists()}</p>
    {/each}
    <button type="button" class={[item, 'text-muted-foreground hover:bg-muted/60 hover:text-foreground']} onclick={onNewList} data-testid="crm-new-list">
      <Plus class="size-4 shrink-0" aria-hidden="true" />
      {m.crm_new_list()}
    </button>
  </div>

  <div class="flex flex-col gap-0.5">
    <a href={resolve('/m/crm/sync')} class={[item, 'text-muted-foreground hover:bg-muted/60 hover:text-foreground']} data-testid="crm-nav-sync">
      <RefreshCw class="size-4 shrink-0" aria-hidden="true" />
      <span class="truncate">{m.crm_nav_sync()}</span>
    </a>
  </div>
</nav>
