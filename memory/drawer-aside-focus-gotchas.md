---
name: drawer-aside-focus-gotchas
description: Focusing inside the setlist library aside, always-mounted sheets, one aside at a time, and Escape in portaled viewers
type: project
applies-to: apps/web/src/components/setlists/**, apps/web/src/components/app/**, apps/web/src/components/files/**, apps/web/src/components/events/**, apps/web/src/components/viewer/**, apps/web/src/components/media/**
---
- The setlist library/copy aside (`SideDrawer` in `components/app/bottom-drawer.tsx`) slides in with a `visibility` transition, so a single `focus()` right after it opens can silently do nothing. Focus the search field with a short requestAnimationFrame retry loop that stops once the field is active or once focus has moved to something else (a delayed focus otherwise steals focus from the Sort menu and closes it) (2026-11-17, #83).
- A hidden right-sheet that stays mounted in a shared drawer collides with specs that locate `getByTestId("right-sheet")` (strict-mode violation): mount a sheet only while something is selected (2026-11-16, #68).
- Register only one aside at a time in a drawer; placeholder rows must not be clickable (2026-11-16, #68).
- A portaled viewer opened from a sheet shares document-level Escape listeners with it: one Escape closes both unless the viewer stops the event (2026-11-16, #69).
- Every file viewer is a `ViewerShell` (z-50, portaled to body), which owns Escape, focus and swipe. The setlist sheet layer is z-60; only the song view (`sheet.songId`), which opens viewers, drops below while a `[data-viewer]` exists, and the add-song sheet (also used by `SongPickerDrawer` over a viewer) stays above; a spec proves stacking only by clicking a viewer control (visibility and name assertions pass on a covered viewer) (2026-12-13, #206).
**Why:** each caused a blocking review finding or CI failure on a shipped unit.
**How to apply:** paste these into briefs for drawer, aside, sheet and viewer work, and ask the reviewer to check them. Related: [[drawer-nonmodal-gotchas]].

Seen again: 2026-12-10, #268. The phone feedback sheet opened with `visibility` still transitioning from hidden, so the focus handoff did nothing (WebKit CI caught it). `RightSheet` delays visibility only on close (#299). A `transition-all` child also animates the inherited visibility and refuses focus, so `Button` uses `transition`.
