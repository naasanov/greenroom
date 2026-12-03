import { agentBandId } from "./agent.config.js";

export type AgentRouteScope = "band" | "shell";

export interface AgentRoute {
  method: string;
  /** The Express route pattern, e.g. /bands/:bandId/songs/:songId. */
  path: string;
  scope: AgentRouteScope;
}

// The allowlist is the only way a route is reachable with an agent credential; anything absent is refused.
// Excluded by name, each one deliberately: the Drive picker config (returns a raw Google access token),
// linking an existing Drive folder or file (link-folder, drive/folder, drive/gigs-folder, drive/folders),
// invite and upload-link tokens and public upload routes, calendar feed tokens and the public calendar,
// account and me/* routes (except the current-band shell entry), Google/Spotify/YouTube connect, disconnect
// and export, song import and URL resolving, band update, leave, member removal and role changes, band deletion,
// photo writes, feedback, chords, places, file rename/trash/zip, media trash, test routes and webhooks.
const band = (method: string, path: string): AgentRoute => ({
  method,
  path: `/bands/:bandId${path}`,
  scope: "band",
});
const shell = (method: string, path: string): AgentRoute => ({
  method,
  path,
  scope: "shell",
});

export const AGENT_ROUTES: readonly AgentRoute[] = [
  shell("GET", "/health"),
  shell("GET", "/auth/me"),
  shell("GET", "/bands"),
  shell("PUT", "/me/current-band"),
  shell("GET", "/staging/build"),
  shell("GET", "/staging/changelog"),

  band("GET", ""),
  band("GET", "/members"),
  band("POST", "/placeholders"),
  band("PATCH", "/placeholders/:userId"),
  band("GET", "/photo"),
  band("GET", "/members/:userId/photo"),
  band("GET", "/integrations/google/drive/status"),

  band("POST", "/gigs"),
  band("GET", "/gigs/:gigId"),
  band("PATCH", "/gigs/:gigId"),
  band("DELETE", "/gigs/:gigId"),
  band("GET", "/gigs/:gigId/lineup"),
  band("PUT", "/gigs/:gigId/lineup"),
  band("POST", "/gigs/:gigId/lineup/copy-from-last"),
  band("POST", "/gigs/:gigId/lineup/copy"),
  band("GET", "/gigs/:gigId/setlist"),
  band("GET", "/lineups/history"),

  band("POST", "/practices"),
  band("GET", "/practices/:seriesId"),
  band("GET", "/practices/:seriesId/occurrences/:key"),
  band("PATCH", "/practices/:seriesId/occurrences/:key"),
  band("DELETE", "/practices/:seriesId/occurrences/:key"),
  band("PUT", "/practices/:seriesId/occurrences/:key/rsvp"),
  band("PUT", "/practices/:seriesId/occurrences/:key/setlist"),
  band("POST", "/practices/:seriesId/occurrences/:key/setlist"),
  band("DELETE", "/practices/:seriesId/occurrences/:key/setlist"),
  band("GET", "/events"),

  band("GET", "/songs"),
  band("GET", "/songs/reference-tags"),
  band("POST", "/songs"),
  band("GET", "/songs/:songId"),
  band("PATCH", "/songs/:songId"),
  band("DELETE", "/songs/:songId"),
  band("GET", "/songs/:songId/files"),
  band("GET", "/songs/:songId/media"),

  band("GET", "/setlists/history"),
  band("GET", "/setlists/:setlistId"),
  band("PUT", "/setlists/:setlistId/items"),
  band("POST", "/setlists/:setlistId/items"),
  band("DELETE", "/setlists/:setlistId/items/:songId"),
  band("POST", "/setlists/:setlistId/copy"),
  band("POST", "/setlists/:setlistId/songs"),

  band("GET", "/files/folder"),
  band("GET", "/files/folder/:folderId"),
  band("POST", "/files/folders"),
  band("GET", "/files/items/:fileId/thumbnail"),
  band("GET", "/files/items/:fileId/content"),

  band("POST", "/files/uploads"),
  band("GET", "/files/uploads"),
  band("POST", "/gigs/:gigId/uploads"),
  band("GET", "/gigs/:gigId/uploads"),
  band("PATCH", "/uploads"),
  band("GET", "/uploads/:sessionId"),
  band("PUT", "/uploads/:sessionId"),
  band("PATCH", "/uploads/:sessionId"),
  band("DELETE", "/uploads/:sessionId"),

  band("GET", "/gigs/:gigId/media"),
  band("POST", "/gigs/:gigId/media/folders"),
  band("PUT", "/gigs/:gigId/media/folders/order"),
  band("PATCH", "/media/folders/:folderId"),
  band("POST", "/media/move"),
  band("PUT", "/media/items/song"),
  band("PATCH", "/media/:itemId"),
  band("GET", "/media/:itemId/thumbnail"),
  band("GET", "/media/:itemId/content"),
];

const key = (method: string, path: string): string =>
  `${method.toUpperCase()} ${path}`;
const BY_KEY = new Map(AGENT_ROUTES.map((r) => [key(r.method, r.path), r]));

export interface AgentRouteQuery {
  method: string;
  /** The matched Express route pattern; undefined when no route matched. */
  pattern: string | undefined;
  params: Record<string, unknown>;
  body: unknown;
}

/** True only for an allowlisted method and pattern that also satisfies its scope rule. */
export function isAgentRouteAllowed(
  q: AgentRouteQuery,
  bandId: string | null = agentBandId(),
): boolean {
  if (!q.pattern || !bandId) return false;
  const route = BY_KEY.get(key(q.method, q.pattern));
  if (!route) return false;
  if (route.scope === "band") {
    const given = q.params["bandId"];
    return typeof given === "string" && given.toLowerCase() === bandId;
  }
  if (route.method === "PUT" && route.path === "/me/current-band") {
    const given = (q.body as { bandId?: unknown } | undefined)?.bandId;
    return typeof given === "string" && given.toLowerCase() === bandId;
  }
  return true;
}
