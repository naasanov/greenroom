import type {
  GooglePlacesAdapter,
  PlaceDetailsResult,
  PlacePrediction,
} from "./google-places.adapter.js";
import { httpRequest, type HttpOptions } from "../http.js";

const BASE_URL = "https://places.googleapis.com/v1";
const TIMEOUT_MS = 5000;
// A single retry on 429/5xx, kept short so lookups stay responsive.
const HTTP: HttpOptions = {
  timeoutMs: TIMEOUT_MS,
  maxRetries: 1,
  fallbackDelayMs: 500,
  maxDelayMs: 2000,
};
const MAX_PREDICTIONS = 5;
const DETAILS_FIELDS = "id,displayName,formattedAddress";

function asRecord(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" ? (v as Record<string, unknown>) : {};
}

function apiKey(): string {
  const key = process.env.GOOGLE_PLACES_API_KEY;
  if (!key) throw new Error("GOOGLE_PLACES_API_KEY is not set");
  return key;
}

/** Talks to the Places API (New) over fetch; the key travels only in headers. */
export class RealGooglePlacesAdapter implements GooglePlacesAdapter {
  async autocomplete(query: string): Promise<PlacePrediction[]> {
    const input = query.trim();
    if (!input) return [];
    const res = await httpRequest(
      `${BASE_URL}/places:autocomplete`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Goog-Api-Key": apiKey(),
        },
        body: JSON.stringify({ input }),
      },
      HTTP,
    );
    if (!res.ok) {
      throw new Error(`Places autocomplete failed with status ${res.status}`);
    }
    const suggestions = asRecord(await res.json()).suggestions;
    if (!Array.isArray(suggestions)) return [];
    const out: PlacePrediction[] = [];
    for (const s of suggestions) {
      const p = asRecord(asRecord(s).placePrediction);
      const text = asRecord(p.text).text;
      if (typeof p.placeId === "string" && typeof text === "string") {
        out.push({ placeId: p.placeId, description: text });
      }
      if (out.length >= MAX_PREDICTIONS) break;
    }
    return out;
  }

  async getDetails(placeId: string): Promise<PlaceDetailsResult> {
    const res = await httpRequest(
      `${BASE_URL}/places/${encodeURIComponent(placeId)}`,
      {
        headers: {
          "X-Goog-Api-Key": apiKey(),
          "X-Goog-FieldMask": DETAILS_FIELDS,
        },
      },
      HTTP,
    );
    if (res.status === 404 || res.status === 400) {
      return { status: "not-found" };
    }
    if (!res.ok) {
      throw new Error(`Places details failed with status ${res.status}`);
    }
    const data = asRecord(await res.json());
    if (typeof data.id !== "string") return { status: "not-found" };
    const address =
      typeof data.formattedAddress === "string" ? data.formattedAddress : "";
    const name = asRecord(data.displayName).text;
    return {
      status: "ok",
      place: {
        placeId: data.id,
        name: typeof name === "string" && name ? name : address,
        address,
      },
    };
  }
}
