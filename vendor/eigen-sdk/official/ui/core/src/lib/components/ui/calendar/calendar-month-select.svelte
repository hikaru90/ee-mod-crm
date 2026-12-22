<script lang="ts">
	import { Calendar as CalendarPrimitive } from "bits-ui";
	import { NativeSelect } from "../native-select/index.js";
	import type { WithoutChildrenOrChild } from "../../../utils.js";

	// The kit's own drop-down (its glass menu) instead of shadcn's invisible browser select.
	let {
		ref = $bindable(null),
		class: className,
		value,
		onchange,
		...restProps
	}: WithoutChildrenOrChild<CalendarPrimitive.MonthSelectProps> = $props();
</script>

<CalendarPrimitive.MonthSelect bind:ref {...restProps}>
	{#snippet child({ props, monthItems, selectedMonthItem })}
		<NativeSelect {...props} {onchange} size="xs" class={className as string} value={value ?? selectedMonthItem?.value}>
			{#each monthItems as item (item.value)}
				<option value={item.value}>{item.label}</option>
			{/each}
		</NativeSelect>
	{/snippet}
</CalendarPrimitive.MonthSelect>
