# Staging agent access

Lets an automation agent call the API as the owner on staging, restricted to one test band by an explicit route allowlist. Prod never sets the env, so it is inert there.

## Env (read at call time by `agent.config.ts`)
- `STAGING=1`, `STAGING_AGENT_TOKEN` (secret, 32+ chars), `STAGING_AGENT_BAND_ID` (Agent test band uuid), `STAGING_AGENT_USER_ID` (the owner's uuid).
- Enabled only when all four are valid; startup logs `Agent access enabled for band <id>` or `Agent access disabled (<reason>)`. Nothing logs or returns the token.
- `isAgentTestBand(bandId)` is true only for the agent band on staging.

## Credentials (checked in `AuthGuard` before the `@Public` short-circuit)
- `Authorization: Bearer <token>`: compared by sha256 digest, constant time. A wrong token is ignored (normal cookie auth or 401).
- Session cookie `agent1.<expMs>.<nonce>.<sig>` in the normal session cookie: HMAC-SHA256 keyed with the token, valid at most one hour. A forged `agent1.` cookie is 401. Rotating the token invalidates sessions.
- `POST /staging/agent/session` (bearer only, 404 when disabled) returns `{ name, value, domain, path, expiresAt, httpOnly, secure, sameSite }`. It exists for Playwright on the box (`context.addCookies([{ name, value, domain, path, expires, httpOnly, secure, sameSite }])`, `expires` in seconds); never put the value in a link. `domain` has a leading dot when `COOKIE_DOMAIN` is set, so the cookie reaches both the web and api hosts.
- A valid credential acts as `STAGING_AGENT_USER_ID`, and `GET /bands` lists only the agent band.

## Allowlist (`agent-routes.ts`)
- One array of `{ method, path, scope }`, matched on method plus the Express route pattern (`req.route.path`). No pattern or no entry means 403 `AGENT_ROUTE_NOT_ALLOWED`.
- `band` scope also requires `:bandId` to be the agent band. `shell` scope has no band param; `PUT /me/current-band` additionally needs `body.bandId` to be the agent band.
- The file header lists what is excluded by name (Drive picker, linking existing Drive items, invites and link tokens, account, connect and export routes, band deletion).

## Adding a route
Do nothing and it is refused. To allow one, add an entry to `AGENT_ROUTES` only if it creates or edits test data inside the agent band and never takes a raw Drive id, returns a credential, or reaches outside the band.

## e2e walk
`apps/e2e/tests/api-agent-access.spec.ts` lists every live route through `GET /__test__/agent/routes`, then asserts the token is refused on each route not on the allowlist and on every band route for another band. `POST /__test__/agent/config` points the agent at a freshly seeded band.
