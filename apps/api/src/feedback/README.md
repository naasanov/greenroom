# Feedback

`POST /feedback` (signed-in users) opens a GitHub issue labelled `feedback` through the `GITHUB` adapter. GitHub credentials never leave the server.

- Body (`feedbackSchema` in `packages/shared/src/feedback.ts`): `message` (required, trimmed, max `FEEDBACK_MESSAGE_MAX` = 61000), optional `title` (max 120; derived from the message when blank), `pageUrl`, `userAgent`, `bandId`. Returns `201 { ok: true }`.
- The issue body (`buildFeedbackBody`) holds the message, then a details block after a `---` line: the reporter's display name and email, the band name (only when `bandId` is a band the caller is an active member of), category, area, the page URL and the user agent. No tokens or session data are included.
- GitHub rejects issue bodies over 65536 characters. `FEEDBACK_MESSAGE_MAX` is `65536 - FEEDBACK_BODY_OVERHEAD - 1000`, rounded down to 100, where the overhead (3493) is the details block with every field at its maximum (display name bounded at 500, email 254, band name 100, area 60, page URL 2000, user agent 500). A unit test (`feedback.test.ts`) checks that a max message with max details stays under 65536. The widget shows a live counter past 90 percent of the limit.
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

`GET /feedback/status` (same `isTicketFeedbackOwner` gate as sending, else `403 FEEDBACK_TICKET_NOT_ALLOWED`) returns `{ notes }`: every comment starting with the `greenroom-staging-feedback v1` marker on each issue in the staging changelog, each with `id` (GitHub comment id), `issue`, `submissionId` (from the `greenroom-feedback-id` line, or null), the unescaped `note` and a `status`. The web panel polls it every 5 seconds only while the changelog sheet is open and shows a just-sent note as `none` until the api lists it. Parsing and status live in `feedback-status.ts`; the factory dashboard must match them.

| Status | Icon | Meaning | Reactions on the comment |
| --- | --- | --- | --- |
| `none` | hollow circle | not seen | none from the pipeline login |
| `eyes` | eyes | picked up by the agent | `eyes` by the pipeline login |
| `rocket` | rocket | fix live on staging | `rocket` by the pipeline login (beats `eyes`) |

- Marker contract: the first line of the comment body is exactly `<!-- greenroom-staging-feedback v1 -->`. The note is the `> `-quoted lines (HTML-escaped: `&`, `<`, `>`). Any other comment is ignored.
- Reaction contract: only reactions by `STAGING_PIPELINE_GITHUB_LOGIN` (the pipeline's GitHub login, compared case-insensitively) count. Reactions by anyone else, and every status when the variable is unset, give `none`. The factory sets `eyes` on pickup and `rocket` once the fix is live on staging.
- Adapter: `GithubAdapter.listIssueComments(number)` returns comments with each reaction's `content` and `login` (the real adapter reads reactions only for comments whose summary counts any). The fake records reactions; specs add them through `POST /__test__/github-tickets/reactions` (`commentId`, `content`, `login`).
- Cache: notes are cached per issue for 4 seconds in the api process, so polling clients share GitHub reads. While the panel is open, each staged issue costs one list call plus one reactions call per reacted comment every few seconds, which fits a PAT's 5000 requests per hour for a handful of staged issues.
- Not built yet (spec: the staging feedback status ticket, parts 2 and 3): checklist items with a `tested` status and mark-as-tested button, and the "Approve for prod" action with the `greenroom-staging-approval v1` comment.
