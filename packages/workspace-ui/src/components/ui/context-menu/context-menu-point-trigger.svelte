<script lang="ts">
	import { ownerWindowOf } from "@solus/workspace-ui/lib/owner-window";
	import Trigger from "./context-menu-trigger.svelte";

	interface Props {
		x: number;
		y: number;
	}

	let { x, y }: Props = $props();
	let triggerEl: HTMLDivElement | null = null;

	$effect(() => {
		const ownerWindow = triggerEl ? ownerWindowOf(triggerEl) : window;
		const frame = ownerWindow.requestAnimationFrame(() => {
			triggerEl?.dispatchEvent(
				new MouseEvent("contextmenu", {
					bubbles: true,
					cancelable: true,
					button: 2,
					clientX: x,
					clientY: y,
				})
			);
		});
		return () => ownerWindow.cancelAnimationFrame(frame);
	});
</script>

<Trigger class="contents">
	<div
		bind:this={triggerEl}
		class="pointer-events-none fixed size-px"
		style:left="{x}px"
		style:top="{y}px"
		aria-hidden="true"
	></div>
</Trigger>
