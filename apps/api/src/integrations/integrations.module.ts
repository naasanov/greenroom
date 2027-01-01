import { Global, Module, type Provider } from "@nestjs/common";
import { APPLE_MUSIC } from "./apple-music/apple-music.adapter.js";
import { RealAppleMusicAdapter } from "./apple-music/apple-music.real.js";
import { EMAIL } from "./email/email.adapter.js";
import { RealEmailAdapter } from "./email/email.real.js";
import { FakeIntegrationsRegistry } from "./fake-registry.js";
import { GITHUB } from "./github/github.adapter.js";
import { RealGithubAdapter } from "./github/github.real.js";
import { GITHUB_REPO_READER } from "./github/github-repo.reader.js";
import { RealGithubRepoReader } from "./github/github-repo.real.js";
import { DriveAncestryCache } from "./google-drive/drive-ancestry-cache.js";
import { withAncestryInvalidation } from "./google-drive/google-drive.invalidating.js";
import { GOOGLE_DRIVE } from "./google-drive/google-drive.adapter.js";
import { RealGoogleDriveAdapter } from "./google-drive/google-drive.real.js";
import { GOOGLE_OAUTH } from "./google-oauth/google-oauth.adapter.js";
import { RealGoogleOAuthAdapter } from "./google-oauth/google-oauth.real.js";
import { GOOGLE_PLACES } from "./google-places/google-places.adapter.js";
import { RealGooglePlacesAdapter } from "./google-places/google-places.real.js";
import { MUSICLINK } from "./musiclink/musiclink.adapter.js";
import { RealMusicLinkAdapter } from "./musiclink/musiclink.real.js";
import { SONGSTERR } from "./songsterr/songsterr.adapter.js";
import { RealSongsterrAdapter } from "./songsterr/songsterr.real.js";
import { SuggestionLookupState } from "./suggestion-lookup-state.js";
import { SPOTIFY } from "./spotify/spotify.adapter.js";
import { RealSpotifyAdapter } from "./spotify/spotify.real.js";
import { ULTIMATE_GUITAR } from "./ultimate-guitar/ultimate-guitar.adapter.js";
import { RealUltimateGuitarAdapter } from "./ultimate-guitar/ultimate-guitar.real.js";
import { YOUTUBE } from "./youtube/youtube.adapter.js";
import { RealYoutubeAdapter } from "./youtube/youtube.real.js";

const isFake = (): boolean => process.env.INTEGRATIONS_MODE === "fake";

// The mode is read when the provider is instantiated, after env loading.
function bind(
  token: symbol,
  pickFake: (r: FakeIntegrationsRegistry) => unknown,
  Real: new () => unknown,
): Provider {
  return {
    provide: token,
    inject: [FakeIntegrationsRegistry],
    useFactory: (r: FakeIntegrationsRegistry): unknown =>
      isFake() ? pickFake(r) : new Real(),
  };
}

const providers: Provider[] = [
  FakeIntegrationsRegistry,
  SuggestionLookupState,
  bind(GOOGLE_OAUTH, (r) => r.googleOAuth, RealGoogleOAuthAdapter),
  DriveAncestryCache,
  {
    provide: GOOGLE_DRIVE,
    inject: [FakeIntegrationsRegistry, DriveAncestryCache],
    useFactory: (r: FakeIntegrationsRegistry, cache: DriveAncestryCache) =>
      withAncestryInvalidation(
        isFake() ? r.googleDrive : new RealGoogleDriveAdapter(),
        cache,
      ),
  },
  bind(APPLE_MUSIC, (r) => r.appleMusic, RealAppleMusicAdapter),
  bind(GOOGLE_PLACES, (r) => r.googlePlaces, RealGooglePlacesAdapter),
  bind(SPOTIFY, (r) => r.spotify, RealSpotifyAdapter),
  bind(YOUTUBE, (r) => r.youtube, RealYoutubeAdapter),
  bind(MUSICLINK, (r) => r.musiclink, RealMusicLinkAdapter),
  bind(ULTIMATE_GUITAR, (r) => r.ultimateGuitar, RealUltimateGuitarAdapter),
  bind(SONGSTERR, (r) => r.songsterr, RealSongsterrAdapter),
  bind(GITHUB, (r) => r.github, RealGithubAdapter),
  bind(GITHUB_REPO_READER, (r) => r.githubRepo, RealGithubRepoReader),
  bind(EMAIL, (r) => r.email, RealEmailAdapter),
];

@Global()
@Module({
  providers,
  exports: [
    FakeIntegrationsRegistry,
    APPLE_MUSIC,
    SuggestionLookupState,
    DriveAncestryCache,
    GOOGLE_OAUTH,
    GOOGLE_DRIVE,
    GOOGLE_PLACES,
    SPOTIFY,
    YOUTUBE,
    MUSICLINK,
    ULTIMATE_GUITAR,
    SONGSTERR,
    GITHUB,
    GITHUB_REPO_READER,
    EMAIL,
  ],
})
export class IntegrationsModule {}
