# Audio markers

Markers on Drive audio files, shared with the band unless private. Types and Zod schemas: `packages/shared/src/audio.ts`. All routes use `@BandMember()`; any member can edit or delete any public marker.

| Route                                         | Purpose                                                                                              |
| --------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `GET /bands/:bandId/files/items/:fileId/markers`  | Public markers plus the caller's own private ones, ordered by `positionMs` then `createdAt`.                                       |
| `POST /bands/:bandId/files/items/:fileId/markers` | `{ positionMs, title, isPrivate?, note? }` (`isPrivate` defaults to false, `note` to ""). The file must be reachable in the band's Drive and `audio/*` (else 400); at most 200 markers per file (else 400). 201. |
| `PATCH /bands/:bandId/audio-markers/:markerId`    | Partial `{ positionMs, title, isPrivate, note }`, at least one field. `isPrivate` from a non-creator is 403.                                                 |
| `DELETE /bands/:bandId/audio-markers/:markerId`   | 204.                                                                                                 |

`note` is optional free text (trimmed, at most 1000 chars, over-max is 400); any member who can edit a marker can edit its note.

Marker ids are uuids; a malformed id or a marker of another band is 404. `createdBy` joins `users.display_name` and is `null` when the creator was deleted.

A private marker (`isPrivate`) exists only for its creator: others do not see it in the list and get 404 on PATCH and DELETE. Only the creator can change `isPrivate`. A marker whose creator was deleted (`createdBy: null`) becomes public. The 200-per-file cap counts all markers.
