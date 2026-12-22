<script lang="ts">
	import { Calendar as CalendarPrimitive } from "bits-ui";
	import { NativeSelect } from "../native-select/index.js";
	import type { WithoutChildrenOrChild } from "../../../utils.js";

	// The kit's own drop-down (its glass menu) instead of shadcn's invisible browser select.
	let {
		ref = $bindable(null),
		class: className,
		value,
		...restProps
	}: WithoutChildrenOrChild<CalendarPrimitive.YearSelectProps> = $props();
</script>

<CalendarPrimitive.YearSelect bind:ref {...restProps}>
	{#snippet child({ props, yearItems, selectedYearItem })}
		<NativeSelect {...props} size="xs" class={className as string} value={value ?? selectedYearItem?.value}>
			{#each yearItems as item (item.value)}
				<option value={item.value}>{item.label}</option>
			{/each}
		</NativeSelect>
	{/snippet}
</CalendarPrimitive.YearSelect>
