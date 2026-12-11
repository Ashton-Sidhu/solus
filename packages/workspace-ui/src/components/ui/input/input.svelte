
<script lang="ts">
	import type { HTMLInputAttributes, HTMLInputTypeAttribute } from "svelte/elements";
	import { cn, type WithElementRef } from "@solus/workspace-ui/lib/utils.js";
	import { createFieldDictation, type FieldSubmitKey } from "@solus/workspace-ui/lib/field-dictation.svelte.js";
	import RecordingControls from "../../input/RecordingControls.svelte";

	type InputType = Exclude<HTMLInputTypeAttribute, "file">;

	type Props = WithElementRef<
		Omit<HTMLInputAttributes, "type"> &
			({ type: "file"; files?: FileList } | { type?: InputType; files?: undefined }),
		HTMLInputElement
	> & {
		dictation?: boolean;
		mic?: boolean;
		vadMinSpeechMs?: number;
		onSubmit?: () => void;
		submitOn?: FieldSubmitKey;
		autofocus?: boolean;
		bare?: boolean;
	};

	let {
		ref = $bindable(null),
		value = $bindable(),
		type,
		files = $bindable(),
		class: className,
		"data-slot": dataSlot = "input",
		dictation,
		mic = false,
		vadMinSpeechMs = 0,
		onSubmit,
		submitOn,
		autofocus = false,
		bare = false,
		disabled = false,
		onkeydown,
		onfocus,
		onblur,
		...restProps
	}: Props = $props();

	const frameClass = $derived(
		bare
			? ""
			: "h-8 rounded-lg border border-input bg-(--solus-form-input-bg) shadow-xs/5 px-2.5 py-1 focus-visible:border-(--solus-accent) focus-visible:ring-2 focus-visible:ring-[color:color-mix(in_srgb,var(--solus-accent)_30%,transparent)] aria-invalid:border-[color:color-mix(in_oklch,var(--destructive)_55%,transparent)] transition-[border-color,box-shadow] duration-150"
	);

	const dictationOn = $derived(
		dictation ?? (type === undefined || ["text", "search", "url", "email"].includes(type))
	);
	const field = createFieldDictation({
		getRef: () => ref,
		getDisabled: () => disabled ?? false,
		getEnabled: () => dictationOn,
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

{#if type === "file"}
	<input
		bind:this={ref}
		data-slot={dataSlot}
		class={cn(
			frameClass,
			"text-[length:inherit] max-md:text-[length:inherit] file:h-6 file:text-sm file:font-medium file:text-foreground placeholder:text-muted-foreground w-full min-w-0 outline-none file:inline-flex file:border-0 file:bg-transparent! disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50",
			className
		)}
		type="file"
		bind:files
		bind:value
		{disabled}
		{onkeydown}
		{onfocus}
		{onblur}
		{...restProps}
	/>
{:else if dictationOn}
	<span data-slot="input-wrap" class="relative flex w-full min-w-0 items-center" class:min-h-6={field.micState === "recording"}>
		<input
			bind:this={ref}
			data-slot={dataSlot}
			class={cn(
				frameClass,
				"text-[length:inherit] max-md:text-[length:inherit] file:h-6 file:text-sm file:font-medium file:text-foreground placeholder:text-muted-foreground w-full min-w-0 outline-none file:inline-flex file:border-0 file:bg-transparent! disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50",
				micShown && "pr-8",
				field.micState === "recording" && "invisible pointer-events-none",
				className
			)}
			{type}
			bind:value
			{disabled}
			onkeydown={field.handleKeydown}
			onfocus={field.handleFocus}
			onblur={field.handleBlur}
			{...restProps}
		/>
		<RecordingControls
			variant="field"
			state={field.micState}
			rmsRef={field.rmsRef}
			partial={field.partialTranscript}
			showMic={micShown}
			disabled={field.micDisabled}
			idleTooltip={field.idleMicTooltip}
			progressPct={field.progressPct}
			onCancel={field.cancel}
			onConfirm={field.confirm}
			onToggle={field.toggle}
		/>
	</span>
{:else}
	<input
		bind:this={ref}
		data-slot={dataSlot}
		class={cn(
			frameClass,
			"text-[length:inherit] max-md:text-[length:inherit] file:h-6 file:text-sm file:font-medium file:text-foreground placeholder:text-muted-foreground w-full min-w-0 outline-none file:inline-flex file:border-0 file:bg-transparent! disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50",
			className
		)}
		{type}
		bind:value
		{disabled}
		{onkeydown}
		{onfocus}
		{onblur}
		{...restProps}
	/>
{/if}
