
<script lang="ts">
	import type { HTMLTextareaAttributes } from "svelte/elements";
	import { cn, type WithElementRef } from "@solus/workspace-ui/lib/utils.js";
	import { createFieldDictation, type FieldSubmitKey } from "@solus/workspace-ui/lib/field-dictation.svelte.js";
	import RecordingControls from "../../input/RecordingControls.svelte";

	type Props = WithElementRef<HTMLTextareaAttributes, HTMLTextAreaElement> & {
		dictation?: boolean;
		mic?: boolean;
		vadMinSpeechMs?: number;
		onSubmit?: () => void;
		submitOn?: FieldSubmitKey;
		autofocus?: boolean;
	};

	let {
		ref = $bindable(null),
		value = $bindable(),
		class: className,
		"data-slot": dataSlot = "textarea",
		dictation = true,
		mic = false,
		vadMinSpeechMs = 0,
		onSubmit,
		submitOn,
		autofocus = false,
		disabled = false,
		rows = 1,
		onkeydown,
		onfocus,
		onblur,
		...restProps
	}: Props = $props();

	const field = createFieldDictation({
		getRef: () => ref,
		getDisabled: () => disabled ?? false,
		getEnabled: () => dictation,
		getOnSubmit: () => onSubmit,
		getSubmitOn: () => submitOn,
		getVadMinSpeechMs: () => vadMinSpeechMs,
		getOnkeydown: () => onkeydown,
		getOnfocus: () => onfocus,
		getOnblur: () => onblur,
	});
	const micShown = $derived(mic && field.micVisible);

	$effect(() => {
		if (autofocus) ref?.focus({ preventScroll: true });
	});
</script>

{#if dictation}
	<span data-slot="textarea-wrap" class="relative flex w-full min-w-0 items-center" class:min-h-6={field.micState === "recording"}>
		<textarea
			bind:this={ref}
			data-slot={dataSlot}
			class={cn(
				"placeholder:text-muted-foreground border-0 bg-card shadow-[shadow:var(--elev-ring)] focus-visible:ring-1 focus-visible:ring-[color:color-mix(in_oklch,var(--primary)_45%,transparent)] aria-invalid:shadow-[0_0_0_1px_color-mix(in_oklch,var(--destructive)_55%,transparent)] field-sizing-content min-h-16 w-full resize-none rounded-lg px-2.5 py-2 text-xs leading-4! placeholder:text-xs! placeholder:leading-[1.125rem]! outline-none transition-shadow duration-150 disabled:cursor-not-allowed disabled:opacity-50",
				micShown && "pr-8",
				field.micState === "recording" && "invisible pointer-events-none",
				className
			)}
			bind:value
			{disabled}
			{rows}
			onkeydown={field.handleKeydown}
			onfocus={field.handleFocus}
			onblur={field.handleBlur}
			{...restProps}
		></textarea>
		<RecordingControls
			variant="field"
			state={field.micState}
			rmsRef={field.rmsRef}
			partial={field.partialTranscript}
			showMic={micShown}
			micTextarea
			disabled={field.micDisabled}
			idleTooltip={field.idleMicTooltip}
			progressPct={field.progressPct}
			onCancel={field.cancel}
			onConfirm={field.confirm}
			onToggle={field.toggle}
		/>
	</span>
{:else}
	<textarea
		bind:this={ref}
		data-slot={dataSlot}
		class={cn(
			"placeholder:text-muted-foreground border-0 bg-card shadow-[shadow:var(--elev-ring)] focus-visible:ring-1 focus-visible:ring-[color:color-mix(in_oklch,var(--primary)_45%,transparent)] aria-invalid:shadow-[0_0_0_1px_color-mix(in_oklch,var(--destructive)_55%,transparent)] field-sizing-content min-h-16 w-full resize-none rounded-lg px-2.5 py-2 text-xs leading-4! placeholder:text-xs! placeholder:leading-[1.125rem]! outline-none transition-shadow duration-150 disabled:cursor-not-allowed disabled:opacity-50",
			className
		)}
		bind:value
		{disabled}
		{rows}
		{onkeydown}
		{onfocus}
		{onblur}
		{...restProps}
	></textarea>
{/if}
