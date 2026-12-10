---
name: oauth-401-expiry-vs-revoked
description: A 401 from a Google or YouTube write can mean an expired access token, not a revoked grant; confirm with a forced refresh before dropping a connection
type: feedback
applies-to: apps/api/src/youtube-connect/**, apps/api/src/integrations/**, apps/api/src/songs/youtube-export*
---

An `unauthorized` result from a provider write (401, or a 403 `authError`) does not mean the user revoked access. Export tokens are refreshed only when under 60 seconds remain, so a long export can outlast the access token, and Google can return a transient 401. Deleting the stored connection on every 401 throws away a still-valid grant and forces a reconnect (caught in review of #262, 2026-12-06).

**Why:** the first implementation deleted the `oauth_connections` row on any unauthorized write.
**How to apply:** on unauthorized, force one refresh (`confirmRevoked`): only `invalid_grant` from the refresh means revoked and removes the row; a successful refresh keeps the connection and the export returns the retryable 409 with the partial body. Drop the row directly only for a missing-scope 403, and only if the stored token is the one that failed. E2E specs that simulate a revoke must also revoke the fake Google refresh token (`testApi.revokeGoogleRefreshTokens()`), because the fake adapter's item failure alone leaves the grant valid. Related: [[grep-specs-for-changed-behavior]].
