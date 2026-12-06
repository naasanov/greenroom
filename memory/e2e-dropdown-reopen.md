---
name: e2e-dropdown-reopen
description: Pressing a dropdown trigger during the menu's exit animation does not reopen it; specs must wait for the menu to be gone
type: project
applies-to: apps/e2e/**
---

A Radix dropdown stays mounted for its exit animation after an item is chosen. A spec that presses the trigger again within that window gets no menu and times out on the next item. It passed on the slow factory box and failed twice in CI (2026-12-05, #233).

**Why:** local runs are too slow to hit the window, so only CI shows it.

**How to apply:** in a helper that picks from a dropdown more than once, wait with `await expect(page.getByRole("menu")).toHaveCount(0)` after the item click or before the next trigger press. Related: [[local-run-gotchas]].
