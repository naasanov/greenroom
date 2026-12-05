---
name: submit-button-double-fire
description: A type=submit button with its own onClick inside a form runs the action twice; export specs that destructure the first created playlist hide it
type: feedback
applies-to: apps/web/src/components/**, apps/e2e/tests/*export*
---

In the export dialog rework (#167) the Spotify export button was `type="submit"` with an `onClick` that ran the export, inside a `<form onSubmit>` that ran it again. One click (or Enter in the name field) created two playlists. The specs did `const [playlist] = await testApi.spotifyCreatedPlaylists()`, which ignores extras, so they passed.

**Why:** caught only by the build's review round (2026-11-27).

**How to apply:** any async click handler that starts a side effect (not only forms) needs the in-flight guard. Give a form action one trigger path: either `type="button"` with `onClick`, or a submit button with only `onSubmit`, plus an in-flight guard (ref or pending flag) in the handler. In specs that create external resources, assert the exact count (`toHaveLength(1)`) before destructuring. Also add a press-Enter case. Related: [[pending-save-vs-edit-mode]].
Seen again: 2026-11-30, #205. The new async download handler ran one request and one download per click and had no in-flight guard, so a double click started two; the entry was not in the implementer brief and only the review round caught it. Escalated in a `[factory]` issue (shared single-flight helper).
Guard async click handlers with `useSingleFlight` from `apps/web/src/lib/use-single-flight.ts` (returns `run` and `pending`) instead of a hand-rolled ref.
