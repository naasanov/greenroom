---
name: e2e-specs-run-on-mobile
description: every new spec also runs in CI on the iPhone 15 (393px, WebKit) project; layout and desktop-only specs need an explicit skip
type: project
applies-to: apps/e2e/**
---

A new spec that asserts a wide layout (editor beside preview, side-by-side columns, hover popovers) failed only in CI on the `mobile` project because the iPhone viewport is below the `md` breakpoint (2026-12-28, chords fullscreen edit view). Local runs are desktop only because WebKit crashes on the factory.

**Why:** CI runs desktop and iPhone for every spec file; nothing marks a spec desktop-only unless it says so.

**How to apply:** when a spec depends on viewport width, hover or a wide layout, set the viewport explicitly or add `test.skip(({ isMobile }) => isMobile, "reason")`. State in the brief that specs run on both projects. Related: [[webkit-route-interception]], [[e2e-test-scope]].
