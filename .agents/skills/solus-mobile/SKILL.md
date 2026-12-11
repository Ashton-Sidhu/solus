---
name: solus-mobile
description: Change the Solus mobile app (apps/mobile): screens that read Solus stores and Solus types directly.
---

Read `apps/mobile/AGENTS.md` and `docs/plans/mobile-native.md` first. The mobile app is Solus code and does not follow T3 Code upstream.

Start from the screen and its normal entry points in `apps/mobile/src/features`. Find the Solus store in `apps/mobile/solus-core/features` that owns the data, or the operation in `@solus/contracts` that the host gives. The screen reads the store with `useListened` and calls its commands. Add an answer or a command to the store when the screen needs one. Do not put a translation layer between the store and the screen. Put a new screen file or helper in the feature folder that owns it; `src/lib/` is only for a helper that three or more unrelated features use.

Use the same screen for the phone and the tablet entry points.

Keep authorization and resource access on the host. Key host data and outstanding requests by account, organization, host, and connection. Check that an old reply cannot fill a new scope.

When a change affects loading or scrolling, check the time to first readable text and the movement after it shows. A streamed token must render one row. A keystroke must render only the composer input. Measure on a device before you state a performance result; the typecheck does not prove it.
