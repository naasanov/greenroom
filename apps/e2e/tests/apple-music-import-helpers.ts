import type { TestApi } from "../src/test-api.js";

export const LIBRARY_LINK = "https://music.apple.com/library/playlist/p.gigSet";
export const CATALOG_LINK =
  "https://music.apple.com/us/playlist/covers/pl.u-covers";

const track = (catalogId: string | null, name: string, artistName: string) => ({
  catalogId,
  name,
  artistName,
  durationMs: 201_000,
  artworkUrl: null,
  url: catalogId ? `https://music.apple.com/us/song/${catalogId}` : null,
});

/** A library playlist and a public one, holding new songs, a seeded one and an upload. */
export async function addPlaylists(testApi: TestApi): Promise<void> {
  await testApi.addAppleMusicPlaylist({
    id: "p.gigSet",
    name: "Gig Set",
    tracks: [
      track("501", "Neon Harbor", "The Fakes"),
      track("502", "Harbor Lights", "The Dockhands"),
      track(null, "Garage Demo", "The Night Owls"),
    ],
  });
  await testApi.addAppleMusicPlaylist({
    id: "pl.u-covers",
    storefront: "us",
    name: "Covers",
    tracks: [track("601", "Paper Lantern", "Somebody")],
  });
}
