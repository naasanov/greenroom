import { Logger } from "@nestjs/common";
import {
  SongsterrInvalidGrantError,
  SongsterrRefusedError,
  SongsterrUnauthorizedError,
  SongsterrUnavailableError,
  type SongsterrAdapter,
  type SongsterrRefreshInput,
  type SongsterrResult,
  type SongsterrTokens,
} from "./songsterr.adapter.js";
import { parseSongsterrResults, sanitizeReply } from "./songsterr.parse.js";
import { bodySnippet, httpRequest, parseRetryAfterSeconds } from "../http.js";

const log = new Logger("SongsterrAdapter");

const MCP_URL = "https://www.songsterr.com/mcp";
const PROTOCOL_VERSION = "2025-03-26";
const CLIENT_INFO = { name: "Greenroom", version: "1.0" };
const SEARCH_TIMEOUT_MS = 10_000;
// Generous on purpose: giving up after the server rotated the token would lose it.
const REFRESH_TIMEOUT_MS = 30_000;
const MAX_REPLY_CHARS = 500_000;
const LIMIT_PHRASES = /daily limit|rate limit|too many requests|quota/i;

interface RpcMessage {
  id?: unknown;
  method?: string;
  result?: Record<string, unknown>;
  error?: { code?: number; message?: string };
}

function rpcMessage(json: string, id: number): RpcMessage | undefined {
  try {
    return [JSON.parse(json) as RpcMessage | RpcMessage[]]
      .flat()
      .find((m) => m?.id === id && !m.method);
  } catch {
    return undefined;
  }
}

/** The reply for `id` from a JSON body or an SSE stream, which may stay open after it. */
async function readReply(res: Response, id: number): Promise<RpcMessage> {
  const sse = res.headers.get("content-type")?.includes("text/event-stream");
  const fromEvent = (block: string) =>
    rpcMessage(
      block
        .split(/\r\n|\r|\n/)
        .filter((l) => l.startsWith("data:"))
        .map((l) => l.slice(5).replace(/^ /, ""))
        .join("\n"),
      id,
    );
  const decoder = new TextDecoder();
  let buffer = "";
  // Returning from inside the loop cancels the rest of the stream.
  for await (const chunk of res.body ?? []) {
    buffer += decoder.decode(chunk, { stream: true });
    if (buffer.length > MAX_REPLY_CHARS) break;
    if (!sse) continue;
    const blocks = buffer.split(/\r\n\r\n|\n\n|\r\r/);
    buffer = blocks.pop()!;
    for (const block of blocks) {
      const msg = fromEvent(block);
      if (msg) return msg;
    }
  }
  const msg = sse ? fromEvent(buffer) : rpcMessage(buffer, id);
  if (!msg) throw new SongsterrUnavailableError("no readable reply");
  return msg;
}

/** One MCP session: initialize, initialized, then calls. A session id is echoed only if sent. */
function session(accessToken: string) {
  let sessionId: string | null = null;
  let version: string | undefined;

  const post = async (body: object): Promise<Response> => {
    const res = await httpRequest(
      MCP_URL,
      {
        method: "POST",
        redirect: "error",
        headers: {
          authorization: `Bearer ${accessToken}`,
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          ...(sessionId ? { "mcp-session-id": sessionId } : {}),
          ...(version ? { "mcp-protocol-version": version } : {}),
        },
        body: JSON.stringify({ jsonrpc: "2.0", ...body }),
      },
      { timeoutMs: SEARCH_TIMEOUT_MS },
    );
    if (res.status === 401) {
      await res.body?.cancel();
      throw new SongsterrUnauthorizedError("access token not accepted");
    }
    if (res.status === 429) {
      throw new SongsterrRefusedError(
        `HTTP 429 ${sanitizeReply(await bodySnippet(res, 2000))}`,
        parseRetryAfterSeconds(res.headers.get("retry-after")),
      );
    }
    if (!res.ok) {
      await res.body?.cancel();
      throw new SongsterrUnavailableError(`HTTP ${res.status}`);
    }
    sessionId = res.headers.get("mcp-session-id") ?? sessionId;
    return res;
  };

  let nextId = 1;
  const call = async (
    method: string,
    params: object,
  ): Promise<Record<string, unknown>> => {
    const id = nextId++;
    const msg = await readReply(await post({ id, method, params }), id);
    if (msg.error) {
      const detail = sanitizeReply(String(msg.error.message ?? ""));
      if (LIMIT_PHRASES.test(detail)) throw new SongsterrRefusedError(detail);
      throw new SongsterrUnavailableError(`rpc error ${msg.error.code}`);
    }
    return msg.result ?? {};
  };

  return {
    async open(): Promise<void> {
      const result = await call("initialize", {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: CLIENT_INFO,
      });
      if (typeof result.protocolVersion === "string") {
        version = result.protocolVersion;
      }
      const ack = await post({ method: "notifications/initialized" });
      await ack.body?.cancel();
    },
    call,
  };
}

/** Text of a tool result's text blocks. */
function resultText(result: Record<string, unknown>): string {
  const content = Array.isArray(result.content) ? result.content : [];
  return content
    .map((c: { type?: string; text?: unknown }) =>
      c?.type === "text" && typeof c.text === "string" ? c.text : "",
    )
    .join("\n");
}

/** Talks to Songsterr's MCP server, plus its token endpoint for refreshes. */
export class RealSongsterrAdapter implements SongsterrAdapter {
  async refresh(input: SongsterrRefreshInput): Promise<SongsterrTokens> {
    let status: number;
    let body: Record<string, unknown>;
    try {
      const res = await httpRequest(
        input.tokenEndpoint,
        {
          method: "POST",
          redirect: "error",
          headers: {
            "content-type": "application/x-www-form-urlencoded",
            accept: "application/json",
          },
          body: new URLSearchParams({
            grant_type: "refresh_token",
            refresh_token: input.refreshToken,
            client_id: input.clientId,
            resource: MCP_URL,
          }),
        },
        { timeoutMs: REFRESH_TIMEOUT_MS },
      );
      status = res.status;
      body = (await res.json()) as Record<string, unknown>;
    } catch (err) {
      // Only the error's name: messages can quote the reply body.
      const name = err instanceof Error ? err.name : "unknown";
      throw new SongsterrUnavailableError(`token request failed (${name})`);
    }
    if (body?.error === "invalid_grant") {
      throw new SongsterrInvalidGrantError("invalid_grant");
    }
    const accessToken = body?.access_token;
    if (status >= 300 || typeof accessToken !== "string" || !accessToken) {
      throw new SongsterrUnavailableError(`token request answered ${status}`);
    }
    const rotated = body.refresh_token;
    const expires = Number(body.expires_in);
    return {
      accessToken,
      refreshToken: typeof rotated === "string" && rotated ? rotated : null,
      expiresInSeconds: expires > 0 ? expires : 3600,
    };
  }

  async search(accessToken: string, query: string): Promise<SongsterrResult[]> {
    try {
      const mcp = session(accessToken);
      await mcp.open();
      const result = await mcp.call("tools/call", {
        name: "search_songs",
        arguments: { query: query.slice(0, 200) },
      });
      const text = resultText(result);
      if (result.isError) {
        throw new SongsterrRefusedError(sanitizeReply(text));
      }
      const results = parseSongsterrResults(text);
      if (results.length > 0) return results;
      if (LIMIT_PHRASES.test(text)) {
        throw new SongsterrRefusedError(sanitizeReply(text));
      }
      if (/song_id \d/.test(text)) {
        throw new SongsterrUnavailableError("result lines were not understood");
      }
      // The reply shape for "no matches" is logged so a format change shows.
      log.log(`no result lines: ${sanitizeReply(text)}`);
      return [];
    } catch (err) {
      if (
        err instanceof SongsterrRefusedError ||
        err instanceof SongsterrUnauthorizedError ||
        err instanceof SongsterrUnavailableError
      ) {
        throw err;
      }
      const name = err instanceof Error ? err.name : "unknown";
      throw new SongsterrUnavailableError(`request failed (${name})`);
    }
  }
}
