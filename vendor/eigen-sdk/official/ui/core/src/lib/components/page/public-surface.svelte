<script lang="ts">
  import type { Snippet } from 'svelte'

  /**
   * The signed-out / public background: the app's own white light look. A company's
   * brand style never reaches the app's pages (owner 2026-12-22).
   */
  let { children }: { children: Snippet } = $props()
</script>

<div class="marketing-light-theme min-h-dvh bg-white font-sans text-foreground" data-testid="public-surface">
  {@render children()}
</div>
