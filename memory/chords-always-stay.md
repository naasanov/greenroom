---
name: chords-always-stay
description: Chords always stay on a song; there is no remove option in the UI or API
type: feedback
applies-to: apps/web/src/components/chords/**, apps/api/src/chords/**
---

Chords stay on a song once added and cannot be removed by any path. Anyone who does not want chords can just not open them.

**Why:** owner decision, 2026-12-30 (#364).

**How to apply:** do not add a remove action, endpoint or opt-out flag for chord sheets. Edit, Refresh and Change version are the ways to alter one.
