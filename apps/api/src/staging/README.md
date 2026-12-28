# Staging

`GET /staging/changelog` and `GET /staging/build` exist only when `STAGING=1`.

- The changelog is read from GitHub (`GithubRepoReader`) and cached briefly and shared across users; the cache holds no per-user data.
- `groups` lists every staged PR, so feedback stays possible during a deploy. `status` is `live` (head's `staging` status succeeded), `updating` (no status yet, or pending) or `off` (failed or skipped, with the status text in `statusReason`). Anything meaning "what is live" (`liveKey`, the unread dot) counts `live` groups only.
- The panel keeps showing the last list when a poll fails, since a deploy restarts the api.
- `issues[].openPath`: the Open link for a ticket. The agent keeps it in the issue body between `<!-- greenroom-staging-link v1 -->` and `<!-- /greenroom-staging-link -->` as `[Open on staging](/songs/<id>?file=<fileId>)`. `parseStagingLink` (shared) returns the path only if `isSafeRelativePath` accepts it (single leading `/`, no backslash, whitespace or control characters, max 500 chars, same origin); anything else becomes `null`, since an issue author can edit the body.
- `issues[].slug`: the ticket slug from the issue's `slug:<name>` label (set by `ticket-slug`), or null when the issue has none.
- `ticketFeedback`: set by the controller per request (not cached). True when the user may send ticket feedback: `isTicketFeedbackOwner(user.id)`, i.e. staging and the id is in `STAGING_FEEDBACK_OWNER_IDS` (comma-separated user ids). The web shows "Send feedback on this" only then. See `../feedback/README.md` for how the api handles it.
- Specs can seed issue bodies through `POST /__test__/github/changelog` (`issues[].body`, or a preset `issues[].openPath`).
