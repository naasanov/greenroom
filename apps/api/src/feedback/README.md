# Feedback

`POST /feedback` (signed-in users) opens a GitHub issue labelled `feedback` through the `GITHUB` adapter. GitHub credentials never leave the server.

- Body (`feedbackSchema` in `packages/shared/src/feedback.ts`): `message` (required, trimmed, max `FEEDBACK_MESSAGE_MAX` = 61000), optional `title` (max 120; derived from the message when blank), `pageUrl`, `userAgent`, `bandId`. Returns `201 { ok: true }`.
- The issue body (`buildFeedbackBody`) holds the message, then a details block after a `---` line: the reporter's display name and email, the band name (only when `bandId` is a band the caller is an active member of), category, area, the page URL and the user agent. No tokens or session data are included.
- GitHub rejects issue bodies over 65536 characters. `FEEDBACK_MESSAGE_MAX` is `65536 - FEEDBACK_BODY_OVERHEAD - 1000`, rounded down to 100, where the overhead (3493) is the details block with every field at its maximum (display name bounded at 500, email 254, band name 100, area 60, page URL 2000, user agent 500). A unit test (`feedback.test.ts`) checks that a max message with max details stays under 65536. The widget shows a live counter past 90 percent of the limit.
- Rate limit: 5 submissions per user per hour, kept in memory per API process. Over the cap returns `429 FEEDBACK_RATE_LIMITED`.
- Real mode without `GITHUB_FEEDBACK_TOKEN` returns `503 FEEDBACK_NOT_CONFIGURED`. A GitHub failure returns 502.
- Env: `GITHUB_FEEDBACK_TOKEN` (fine-grained PAT, Issues write), `GITHUB_FEEDBACK_REPO` (default `naasanov/greenroom`).
- Fake mode records issues in memory; specs read them from `GET /__test__/github/issues`.
