<script lang="ts">
	import type { WithElementRef } from "../../../utils.js";
	import { cn } from "../../../utils.js";
	import type { HTMLAttributes } from "svelte/elements";
	import { m } from '../../../paraglide/messages.js';

	let {
		ref = $bindable(null),
		class: className,
		children,
		...restProps
	}: WithElementRef<HTMLAttributes<HTMLElement>> = $props();
</script>

<nav
	bind:this={ref}
	data-slot="breadcrumb"
	aria-label={m.ui_breadcrumb()}
	class={cn(className)}
	{...restProps}
>
	{@render children?.()}
</nav>
