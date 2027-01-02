# Feedback

`POST /feedback` (signed-in users) opens a GitHub issue labelled `feedback` through the `GITHUB` adapter. GitHub credentials never leave the server.

- Body (`feedbackSchema` in `packages/shared/src/feedback.ts`): `message` (required, trimmed, max `FEEDBACK_MESSAGE_MAX` = 61800), optional `title` (max 120; derived from the message when blank), `pageUrl`, `userAgent`, `category`, `area`. Unknown fields are ignored. Returns `201 { ok: true }`.
- The issue body (`buildFeedbackBody`) holds the message, then a details block after the last `---` line: `Reporter ID:` (the `users.id` of the sender), category, area, the page URL and the user agent. The repo is public, so the block holds no name, email or band; only the app database can match the id to a person. No tokens or session data are included.
- The page address in the issue body and in ticket comments goes through `redactPageUrl`: everything after `/files/` becomes `[redacted]`, `/gigs/<title-slug>-<uuid>` keeps only the uuid, only the `date`, `file`, `song` and `tab` query params with id-like values are kept, and the hash is dropped. A route or param that carries a user-chosen name needs a rule there.
- Each details value is collapsed to one line, so a value cannot add a line. The message is free text and can hold look-alike lines, so a reader takes `Reporter ID:` from the block after the last `---` line.
- GitHub rejects issue bodies over 65536 characters. `FEEDBACK_MESSAGE_MAX` is `65536 - FEEDBACK_BODY_OVERHEAD - 1000`, rounded down to 100, where the overhead (2668) is the details block with every field at its maximum (reporter id 36, area 60, page URL 2000, user agent 500). A unit test (`feedback.test.ts`) checks that a max message with max details stays under 65536. The widget shows a live counter past 90 percent of the limit.
- Rate limit: 5 submissions per user per hour, kept in memory per API process. Over the cap returns `429 FEEDBACK_RATE_LIMITED`.
- Real mode without `GITHUB_FEEDBACK_TOKEN` returns `503 FEEDBACK_NOT_CONFIGURED`. A GitHub failure returns 502.
- Env: `GITHUB_FEEDBACK_TOKEN` (fine-grained PAT, Issues write), `GITHUB_FEEDBACK_REPO` (default `naasanov/greenroom`).
- Fake mode records issues in memory; specs read them from `GET /__test__/github/issues`.

## Widget

- With a ticket attached, the widget shows it in place of the Area field and sends no `area`. Removing the ticket brings Area back.

## Retries

- The widget sends `submissionId` (a UUID kept for the same note and ticket until delivered) and `retry`. It retries network errors and 502/503 answers without a JSON body for about a minute, and keeps the note if they all fail.
- The api shares one result per user and `submissionId` in memory. The id is also written as a hidden `<!-- greenroom-feedback-id:... -->` line in the issue or comment; with `retry`, the api looks for it on GitHub first and returns `201` without posting if found. This covers a response lost to a restart.
- Remaining gap: a restart that kills the api mid-write, with GitHub not yet listing the result at the next attempt, can still post twice.

## Ticket feedback (staging)

- `feedbackSchema` also takes optional `ticket` (issue number) and `buildSha` (7 to 40 hex chars). Without `ticket` nothing above changes.
- With `ticket`, the api posts a comment on that issue instead of opening one, through `GithubAdapter.getIssue` and `createIssueComment`. Order: owner check (`403 FEEDBACK_TICKET_NOT_ALLOWED` unless `isTicketFeedbackOwner`, which needs `STAGING=1` and the user id in `STAGING_FEEDBACK_OWNER_IDS`), the same rate check as normal feedback (so `FEEDBACK_RATE_LIMIT_EXEMPT_EMAILS` applies), then the issue must exist, be an issue (not a PR) and carry `factory:in-staging` (`409 FEEDBACK_TICKET_NOT_STAGED`). Response is still `201 { ok: true }`; errors map like issue creation (503 not configured, 502 GitHub failure).
- `buildStagingFeedbackComment` (shared) writes the body: line 1 is `<!-- greenroom-staging-feedback v1 -->`, then `- Page:` and `- Build:` fields the api fills (page path from `pageUrl`, build SHA from the request or the api's `BUILD_SHA`), then the note as an HTML-escaped blockquote (`&`, `<`, `>` escaped, every line prefixed `> `), so a note cannot forge the marker or fields. A note too long for a 65536 character comment is cut and ends with `(truncated)`.
- Specs: fake comments and seeded issues via `/__test__/github-tickets` (`POST issues`, `GET comments`, `POST owners` to override the owner list, testing mode only).

## Feedback status (staging)

`GET /feedback/status` (same `isTicketFeedbackOwner` gate as sending, else `403 FEEDBACK_TICKET_NOT_ALLOWED`) returns `{ notes, checklist, approvals }` (the last two are described under Test checklist and Prod approval): `notes` holds every comment starting with the `greenroom-staging-feedback v1` marker on each issue in the staging changelog, each with `id` (GitHub comment id), `issue`, `submissionId` (from the `greenroom-feedback-id` line, or null), the unescaped `note` and a `status`. The web panel polls it every 5 seconds only while the changelog sheet is open and shows a just-sent note as `none` until the api lists it. Parsing and status live in `feedback-status.ts`; the factory dashboard must match them.

| Status | Icon | Meaning | Reactions on the comment |
| --- | --- | --- | --- |
| `none` | hollow circle | not seen | none from the pipeline login |
| `eyes` | eyes | picked up by the agent | `eyes` by the pipeline login |
| `rocket` | rocket | fix live on staging | `rocket` by the pipeline login (beats `eyes`) |
| `tested` | check mark | checklist item tested (checklist items only) | `rocket` by the pipeline login and `+1` by the app login (beats `rocket`) |

- Marker contract: the first line of the comment body is exactly `<!-- greenroom-staging-feedback v1 -->`. The note is the `> `-quoted lines (HTML-escaped: `&`, `<`, `>`). Any other comment is ignored.
- Reaction contract: only reactions by `STAGING_PIPELINE_GITHUB_LOGIN` (the pipeline's GitHub login, compared case-insensitively) count. Reactions by anyone else, and every status when the variable is unset, give `none`. The factory sets `eyes` on pickup and `rocket` once the fix is live on staging.
- Author contract: the repo is public, so only comments written by the app's own GitHub login count (`GithubAdapter.appLogin()`, the login of `GITHUB_FEEDBACK_TOKEN` via `GET /user`, read once and cached; the fake returns `greenroom-app`). Marked comments by anyone else are ignored.
- Adapter: `listIssueComments(number, wantReactions)` returns comments with `author` and each reaction's `content` and `login`. The real adapter reads a comment's reactions (100 per page, at most 5 pages) only when its summary counts any and `wantReactions` accepts it, 4 at a time; it scans at most 10 pages of 100 comments per issue. The service accepts only its own marked comments and at most 50 reaction reads per refresh across all issues; past that a comment shows `none`. A failing issue (404 or GitHub error) is logged and yields no notes without failing the endpoint. The fake records reactions; specs add them through `POST /__test__/github-tickets/reactions` (`commentId`, `content`, `login`).
- Cache: one single-flight `TtlCache` (stale value kept on GitHub errors) holds all notes for 6 seconds, above the 5 second web poll, so cost does not depend on the number of viewers. A refresh costs one comments call per staged issue plus one reactions call per marked comment that has any reaction (at most 50), so a few staged issues stay far below a PAT's 5000 requests per hour. The test controller's reset and its ticket seeding endpoints clear it.

### Prod approval

`POST /feedback/tickets/:issue/approval` with `{ headSha }` (7 to 40 hex chars) records the owner's approval as a comment on the issue. The api never changes labels and never deploys; an external watcher reads the comment and ships only if the SHA equals the staged PR's current head.

- Marker contract: the app posts exactly these lines, the staging line only when `BUILD_SHA` is set. `Build` is the head SHA of the staged PR that closes the issue; `Staging build` is the api's synthetic merge commit and matches no PR head.

  ```
  <!-- greenroom-staging-approval v1 -->
  **Approved for prod**

  - Build: `<head sha>`
  - Staging build: `<build sha>`
  ```

- Checks, in order: feedback owner (`403 FEEDBACK_TICKET_NOT_ALLOWED`), the issue exists, is not a PR and carries `factory:in-staging`, and `headSha` is the current head of a PR closing it that staging serves (both `409 FEEDBACK_TICKET_NOT_STAGED`). Staging serves that head when its `staging` status is `success`, or when `STAGED_PRS` lists it for the PR. A web-only deploy does not redeploy the api, so `STAGED_PRS` alone would lag behind.
- The approval reads the changelog from GitHub past the 30 second cache (`StagingService.freshChangelog()`) and fails rather than use a stale one. The read refreshes the cache, so the client's refetch after a refusal gets the new head.
- One comment per issue and head: approvals of one issue run one at a time, and an existing app-authored approval with the same `Build` answers `200 { ok: true }` without posting. A new head can be approved again.
- Author contract: only marked comments by the app's own login count, as for notes. Trust assumption: the watcher trusts comments by that GitHub login, so anything that holds a write token for the account can also approve. The staging agent token cannot reach the route (`apps/api/src/agent/README.md`).
- Status: `approvals` in the status response lists `{ id, issue, sha, status }` for approvals of the current head of a staged PR, within the same refresh, cache and reaction cap. Reactions follow the note contract (`STAGING_PIPELINE_GITHUB_LOGIN` only): `none`, `eyes`, and `rocket`, which here means live on prod.
- Web: each staged group has an "Approve for prod" button per issue while its head is live. The confirm shows the short SHA of the head it opened on and sends only that head; if the listed head changes meanwhile, it says so and disables Approve (a new head that is not live yet removes the button and its confirm). When the PR closes several issues, it says that approving ships the whole PR and names the others. It shows the count of untested checklist items across all of them without blocking. The status icon replaces the button for that head; a failure shows a toast.

### Test checklist

- Each checklist item is its own comment on the staged issue, written by the pipeline agent (a reaction belongs to one comment). `checklist` in the status response lists them as `{ id, issue, text, status }`, read in the same refresh, cache and reaction cap (the 50 reads are shared with notes) as `notes`.
- Marker contract: the first line is exactly `<!-- greenroom-staging-checklist v1 -->`, then the item text as `> `-quoted lines, HTML-escaped (`&`, `<`, `>`) like the feedback note (`STAGING_CHECKLIST_MARKER` in `packages/shared`). Any other comment is ignored.
- Author contract: the repo is public, so only marked comments by `STAGING_PIPELINE_GITHUB_LOGIN` count (the mirror of the note author contract). With the variable unset there are no items.
- Reaction contract: status starts as for notes (`none`, `eyes`, `rocket` from the pipeline login's reactions; the agent sets `rocket` once the item is deployed). `tested` needs that `rocket` plus a `+1` by the app login (`GithubAdapter.appLogin()`), which only `POST /feedback/checklist/:commentId/tested` adds.
- `POST /feedback/checklist/:commentId/tested` (feedback owner only, else `403 FEEDBACK_TICKET_NOT_ALLOWED`) takes only the comment id (digits, else `400`). The api reads the comment (`getIssueComment`): it must be a marked item by the pipeline login (else `404`) on an issue that exists, is not a PR and carries `factory:in-staging` (else `409 FEEDBACK_TICKET_NOT_STAGED`). It then adds `+1` (`addCommentReaction`; GitHub ignores a repeat, so the call is idempotent), drops the status cache and returns `200 { ok: true }`.
- Web: the changelog panel lists each staged group's items under its notes with the status icon and, while the item is `rocket`, a "Mark tested" button (disabled per item while its request runs). The icon flips at once, reverts if the request fails and the next read confirms it.
- Specs: `POST /__test__/github-tickets/comments` (`issue`, `body`, optional `author`) seeds a comment as the app login by default, so callers pass `author` (the pipeline login) for a checklist item; the fake adapter records `+1` reactions like any other.
