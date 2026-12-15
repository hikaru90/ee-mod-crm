<script lang="ts">
  import { Button, resolve } from 'eigen-sdk/official/ui'
  import { m } from '../ui/words'

  /**
   * The calm state when the company's plan has no CRM (the tools refuse with `plan_limit`): what the
   * plan says, and the way to the plan (Settings → Members holds it; only the owner changes it).
   * Never a crash, never an empty page.
   */
  let { message, compact = false }: { message: string; compact?: boolean } = $props()
</script>

<section class={['rounded-xl border border-border bg-card', compact ? 'p-4' : 'mt-6 max-w-2xl p-6']} data-testid="crm-plan-gate">
  <h2 class="text-base font-medium">{m.crm_plan_title()}</h2>
  <p class="mt-1 text-sm text-muted-foreground">{m.crm_plan_body()}</p>
  <p class="mt-2 text-xs text-muted-foreground">{message}</p>
  <Button href={resolve('/settings/members')} variant="outline" size="sm" class="mt-4" data-testid="crm-plan-upgrade">{m.crm_plan_upgrade()}</Button>
</section>
