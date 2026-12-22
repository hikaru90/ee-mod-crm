<script lang="ts">
  import ChevronDownIcon from '@lucide/svelte/icons/chevron-down'
  import type { HTMLSelectAttributes } from 'svelte/elements'
  import { cn, type WithElementRef } from '../../../utils.js'

  /**
   * shadcn's Native Select: the browser's own <select> in the look of the kit's Select trigger. For a form's
   * drop-down of plain words (it posts by `name`, opens the phone's own picker); an option that needs an icon, a
   * description or search is Select / Command. `size="xs"` (24px) only in a tight row, like Button.
   */
  let {
    ref = $bindable(null),
    value = $bindable(),
    size = 'default',
    class: className,
    containerClass,
    children,
    ...restProps
  }: Omit<WithElementRef<HTMLSelectAttributes, HTMLSelectElement>, 'size'> & {
    size?: 'default' | 'xs'
    /** Classes for the wrapper that carries the arrow (its `flex-1`, a fixed width). */
    containerClass?: string
  } = $props()
</script>

<span
  data-slot="native-select-wrapper"
  class={cn('relative inline-flex w-fit max-w-full min-w-0 items-center has-[select:disabled]:opacity-50', containerClass)}
>
  <select
    bind:this={ref}
    bind:value
    data-slot="native-select"
    data-size={size}
    class={cn(
      'border-input text-foreground dark:bg-input/10 dark:hover:bg-input/25 focus-visible:border-ring focus-visible:ring-ring aria-invalid:ring-destructive/20 aria-invalid:border-destructive w-full min-w-0 cursor-pointer appearance-none truncate border bg-transparent transition-colors outline-hidden select-none focus-visible:ring-1 aria-invalid:ring-1 disabled:pointer-events-none disabled:cursor-not-allowed [&_option]:bg-popover [&_option]:text-popover-foreground',
      size === 'xs' ? 'h-(--control-h-xs) rounded-sm pr-6 pl-2 text-xs' : 'h-(--control-h) rounded-md pr-8 pl-3 text-base md:text-sm',
      className,
    )}
    {...restProps}
  >
    {@render children?.()}
  </select>
  <ChevronDownIcon
    class="text-muted-foreground pointer-events-none absolute {size === 'xs' ? 'right-1.5 size-3' : 'right-2.5 size-4'}"
    aria-hidden="true"
  />
</span>
