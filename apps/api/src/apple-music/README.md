# Apple Music connection

MusicKit JS signs the person in from the browser; the API stores the resulting user token encrypted and makes every later call itself.

| Route | Answer |
| --- | --- |
| `GET /integrations/apple-music` | `{ available, connected, fake }` |
| `GET /integrations/apple-music/developer-token` | `{ token }`, one hour, limited to the web origin |
| `PUT /integrations/apple-music` `{ userToken }` | 204 once Apple accepts the token; 400 `APPLE_MUSIC_CONNECT_FAILED` |
| `DELETE /integrations/apple-music` | 204 |

`APPLE_MUSIC_KEY_B64` (base64 of the `.p8` file, one line), `APPLE_MUSIC_KEY_ID` and `APPLE_MUSIC_TEAM_ID` are read at startup. With any of them missing or unusable the API logs one warning and `available` is false.

Apple answers a valid developer token with 401 at random, so every call repeats a 401 with jittered backoff, then signs a new token and tries once more. An expired user token may also get a 401, so a user-token call that is still refused then reads a catalog storefront with the developer token alone. If that fails too, it is a 502 and the connection stays; if it works, the 401 is treated like a 403. The API logs how many 401s each call met.

## Export

`POST /bands/:bandId/songs/export/apple-music` and `POST /bands/:bandId/setlists/:setlistId/export/apple-music` create one new playlist, at most 300 songs, and answer `AppleMusicExportResult`.

Each song is matched by its own Apple Music id or "Apple Music" reference, then the cached provider link, then a catalog search in the person's storefront. A search result counts only when the title and recording kind agree, the primary artist matches, and a known length is within 10 seconds; without an artist the length must be within 5. Anything else is skipped and listed.

| Answer | Meaning |
| --- | --- |
| 409 `APPLE_MUSIC_LOGIN_REQUIRED` | Not connected, or the sign-in expired and was removed |
| 409 `APPLE_MUSIC_SUBSCRIPTION_REQUIRED` | Apple refused the write while the sign-in still reads |
| 422 `NOTHING_TO_EXPORT` | Nothing matched, so no playlist was made |
| 502 | Apple failed. With `playlistId`, `playlistUrl` and `exported` when a playlist was already created |

With fake integrations, connecting never loads MusicKit and any token starting `fake-music-user-` is accepted.

## Import

Reading library playlists uses the same sign-in, through the song import routes (`songs/README.md`). Public catalog playlists need only the server's developer token. A 403 (or a 401 put on the user token) on a library read is judged like a refused write: a sign-in that still reads the storefront lacks a subscription, otherwise it is removed.
