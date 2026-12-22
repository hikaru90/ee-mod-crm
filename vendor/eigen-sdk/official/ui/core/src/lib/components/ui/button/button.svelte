<script lang="ts">
  /* eslint-disable svelte/no-navigation-without-resolve -- generic anchor: internal paths use resolve(); external href requires rel="external" */
  import { resolveAppPath } from '../../../navigation/resolve-app-path'
  import { fieldSurface } from '../field-surface'
  import { cn } from '../../../utils.js'
  import { buttonVariants, type ButtonProps } from './button-variants.js'

  let {
    class: className,
    variant = 'default',
    size = 'default',
    ref = $bindable(null),
    href = undefined,
    type = 'button',
    disabled,
    children,
    ...restProps
  }: ButtonProps = $props()

  /** shadcn's combobox trigger is a Button, but to a person it is a field: it looks like one. */
  const field = $derived(restProps.role === 'combobox')
  const look = $derived(
    field
      ? cn(buttonVariants({ variant: 'ghost', size }), fieldSurface, 'px-3 text-base md:text-sm hover:bg-(--field-hover) aria-expanded:bg-(--field-hover)', className)
      : cn(buttonVariants({ variant, size }), className),
  )
</script>

{#if href}
  <a
    bind:this={ref}
    data-slot="button"
    class={cn(buttonVariants({ variant, size }), className)}
    href={typeof href === 'string' && href.startsWith('/') && !href.startsWith('//')
      ? resolveAppPath(href)
      : href}
    aria-disabled={disabled}
    role={disabled ? 'link' : undefined}
    tabindex={disabled ? -1 : undefined}
    {...restProps}
  >
    {@render children?.()}
  </a>
{:else}
  <button
    bind:this={ref}
    data-slot="button"
    class={look}
    {type}
    {disabled}
    {...restProps}
  >
    {@render children?.()}
  </button>
{/if}
