<script lang="ts">
  import type { Snippet } from 'svelte'
  import { m } from '../../paraglide/messages.js'
  import type { AreaTab } from '../../shell/area-nav'
  import PageTitle from './page-title.svelte'
  import PillTabs from './pill-tabs.svelte'

  /**
   * The one page header (C3b): the title row (`PageTitle`: the pane's first 80px row —
   * mark, h1, `lead`, actions at its right end), then an optional short subline
   * (`description`, a few words — not an explanation), optional status pill,
   * optional actions on the right, optional sub-nav tabs below. No "?" help
   * button (owner 2026-12-22). Every area page in the shell uses it. `part` (the area's
   * module id) puts the part's mark — its icon on its website colour — next
   * to the title, as on the dashboard's module cards. `lead` is an area's
   * primary switch (Email's Mailbox | Studio), in the title row right after the
   * title (owner 2026-12-22); the tabs follow on their own row in the same pill track as
   * every other set of tabs (owner 2026-12-20: one tab style, no underlines).
   */
  let {
    title,
    part,
    muted = false,
    description,
    status,
    actions,
    lead,
    tabs,
    current,
    navLabel,
    navTestId,
    tabTestId = (id: string) => `area-tab-${id}`,
  }: {
    title: string
    part?: string | null
    /** Grey mark: the part is switched off (the in-shell switched-off page). */
    muted?: boolean
    description?: string | null
    /** @deprecated Not shown since 2026-12-22 (no "?" next to titles); accepted so existing modules keep building. */
    info?: Snippet
    /** @deprecated See `info`. */
    infoLabel?: string
    status?: { label: string; on: boolean } | null
    actions?: Snippet
    lead?: Snippet
    tabs?: readonly Pick<AreaTab, 'id' | 'label' | 'href'>[]
    current?: string | null
    navLabel?: string
    navTestId?: string
    tabTestId?: (id: string) => string
  } = $props()

</script>

<header class="flex min-w-0 flex-col" data-page-head data-testid="page-header">
  <PageTitle {title} {part} {muted} {status} {lead} {actions} />
  {#if description}
    <p class="max-w-[65ch] text-sm text-muted-foreground" data-testid="page-description">
      {description}
    </p>
  {/if}
  {#if tabs && tabs.length > 0}
    <!-- Controls are pills: a pill track, the current tab the white pill sliding on it. On a phone it starts right
         under the title row, whose own 24px is the gap. -->
    <PillTabs
      class={description ? 'mt-5' : 'sm:mt-5'}
      {tabs}
      {current}
      label={navLabel ?? m.nav_page_sections({ title })}
      testId={navTestId}
      {tabTestId}
    />
  {/if}
</header>
