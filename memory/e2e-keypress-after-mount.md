---
name: e2e-keypress-after-mount
description: A spec that presses a key right after the URL changes can fire before the viewer mounts its key listener; wait for focus inside it first
type: feedback
applies-to: apps/e2e/tests/**, apps/web/src/components/viewer/**
---

The shared viewer attaches its arrow and Escape listeners in an effect after it mounts, and the URL changes before that. On slow WebKit runs a `keyboard.press` sent right after `expectFile` landed on the previous item and failed (PR #320, mobile 4/5).

**Why:** the URL is not a mount signal; CI mobile runs are slower than desktop and exposed the gap.

**How to apply:** before a key press that a layer must handle, wait for the layer to hold focus (`expect.poll(() => focusIsInViewer(page)).toBe(true)`, helper `pressNextKey` in `viewer-links.spec.ts`). Related: [[swipe-gestures]], [[e2e-test-timeout-budget]].
