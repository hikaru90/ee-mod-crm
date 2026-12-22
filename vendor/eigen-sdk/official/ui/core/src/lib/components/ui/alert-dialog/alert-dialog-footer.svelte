<script lang="ts">
  import type { HTMLAttributes } from 'svelte/elements'
  import { cn, type WithElementRef } from '../../../utils.js'
  import { dialogFooterClass } from '../dialog/dialog-surface'

  let {
    ref = $bindable(null),
    class: className,
    children,
    ...restProps
  }: WithElementRef<HTMLAttributes<HTMLDivElement>> = $props()
</script>

<div
  bind:this={ref}
  data-slot="alert-dialog-footer"
  class={cn(dialogFooterClass, className)}
  {...restProps}
>
  {@render children?.()}
</div>
