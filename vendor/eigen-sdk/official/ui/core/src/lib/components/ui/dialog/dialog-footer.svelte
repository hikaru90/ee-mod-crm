<script lang="ts">
  import type { HTMLAttributes } from 'svelte/elements'
  import { cn } from '../../../utils.js'
  import { dialogFooterClass } from './dialog-surface'

  let { class: className, children, ...restProps }: HTMLAttributes<HTMLDivElement> = $props()
</script>

<div
  data-slot="dialog-footer"
  class={cn(dialogFooterClass, className)}
  {...restProps}
>
  {@render children?.()}
</div>
