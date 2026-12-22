<script lang="ts">
  import type { ComponentProps } from 'svelte'
  import { AlertDialog as AlertDialogPrimitive } from 'bits-ui'
  import { cn, type WithoutChild, type WithoutChildrenOrChild } from '../../../utils.js'
  import { dialogSurfaceClass } from '../dialog/dialog-surface'
  import AlertDialogOverlay from './alert-dialog-overlay.svelte'
  import AlertDialogPortal from './alert-dialog-portal.svelte'

  /** The same panel as Dialog (owner 2026-12-22): surface, corners, text and footer order; `sm` is only narrower. */
  let {
    ref = $bindable(null),
    class: className,
    size = 'default',
    portalProps,
    overlayClass,
    ...restProps
  }: WithoutChild<AlertDialogPrimitive.ContentProps> & {
    size?: 'default' | 'sm'
    portalProps?: WithoutChildrenOrChild<ComponentProps<typeof AlertDialogPortal>>
    overlayClass?: string
  } = $props()
</script>

<AlertDialogPortal {...portalProps}>
  <AlertDialogOverlay class={overlayClass} />
  <AlertDialogPrimitive.Content
    bind:ref
    data-slot="alert-dialog-content"
    data-size={size}
    class={cn(
      dialogSurfaceClass,
      'focus-panel group/alert-dialog-content fixed top-1/2 left-1/2 z-[60] -translate-x-1/2 -translate-y-1/2 outline-hidden',
      size === 'sm' && 'max-w-xs',
      className,
    )}
    {...restProps}
  />
</AlertDialogPortal>
