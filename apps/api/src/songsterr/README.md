# Songsterr links

`GET /bands/:bandId/songs/:songId/songsterr` returns `{ versions }`: up to 3 links with guitar and bass flags. Any failure returns an empty list.

## Settings
`SONGSTERR_REFRESH_TOKEN`, `SONGSTERR_CLIENT_ID` and `SONGSTERR_TOKEN_ENDPOINT` (https on songsterr.com). Without all three the feature is off. `OAUTH_TOKEN_KEY` encrypts the stored tokens. Each environment needs its own sign-in.

## Token
The refresh token rotates on every use, so `songsterr_token` is its only home. The env value seeds the row, and a value not seen before replaces it (a new sign-in). Refreshes hold a row lock and commit the new token before it is used. If the reply is lost in transit, sign in again and set the new values.

## Searches
- Made only when a song is opened; results are cached 30 days under the `title|artist` key, empty ones included, failures never.
- `songsterr_search_days` counts searches and refusals per UTC day. A refusal pauses searching for an hour (or the server's Retry-After) and logs the day's count.
