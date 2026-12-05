---
name: soft-deleted-song-refs
description: Song delete is soft, so media and other rows keep a songId that the song list no longer resolves
type: project
applies-to: apps/web/src/components/media/**, apps/web/src/components/library/**, apps/api/src/songs/**, apps/api/src/media/**
---

Deleting a song only sets `deletedAt`, so `media_items.songId` still points at it while the web song list leaves it out. A grouped media view gave each such id its own "Unknown song" section (2026-12-05, #233, caught in review).

**Why:** a songId that is set does not mean the song can be shown.

**How to apply:** treat an id missing from a loaded song list as unlinked, and keep "list not loaded yet" separate so live links are not shown as unlinked. Cover a deleted song in tests.
