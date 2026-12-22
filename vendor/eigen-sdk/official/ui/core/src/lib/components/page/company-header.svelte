<script lang="ts">
  import type { Snippet } from 'svelte'
  import type { Capabilities } from '../../access/capabilities'
  import { m } from '../../paraglide/messages.js'
  import { companySections } from '../../shell/company-nav'
  import PageHeader from './page-header.svelte'

  /**
   * The Company area's one header (Contribute 0e10c045, d432ec2c, 8a2ddc1d): the title
   * "Company" with its sections as tabs — Company, Members & invites, Org chart,
   * AI Co-workers, Brand, Company brain — only the ones this person may open. Settings' layout wears it on
   * /settings/company, /settings/members and /settings/org; the AI Co-workers and Brand pages
   * (their own addresses, /coworkers and /brand) wear it too, so all five read as one area.
   */
  let {
    capabilities,
    current,
    description,
    actions,
    status,
  }: {
    /** null outside the signed-in shell: no tabs (a page never offers one that answers 403). */
    capabilities: Capabilities | null
    current: string | null
    description?: string | null
    actions?: Snippet
    /** A section's own status pill (the company brain: Memory active or not). */
    status?: { label: string; on: boolean } | null
    /** @deprecated Not shown since 2026-12-22 (no "?" next to titles); accepted so existing modules keep building. */
    info?: Snippet
  } = $props()

  const tabs = $derived(
    (capabilities ? companySections(capabilities) : []).map((s) => ({
      id: s.id,
      label: s.name,
      href: s.href,
    })),
  )
</script>

<PageHeader
  title={m.nav_company()}
  part="company"
  {tabs}
  {current}
  {description}
  {actions}
  {status}
  navLabel={m.nav_company_sections()}
  navTestId="company-nav"
  tabTestId={(id) => `company-nav-${id}`}
/>
