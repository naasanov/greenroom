import {
  AppleMusicTokenRejectedError,
  type AppleMusicAdapter,
  type AppleMusicStorefrontResult,
} from "./apple-music.adapter.js";

/** Every user token the fake accepts starts with this; the web app's fake connect makes them. */
export const FAKE_APPLE_MUSIC_TOKEN_PREFIX = "fake-music-user-";

export class FakeAppleMusicAdapter implements AppleMusicAdapter {
  private available = true;
  private refusals = 0;

  configured(): boolean {
    return this.available;
  }

  browserToken(origin: string): string | null {
    return this.available ? `fake-developer-token:${origin}` : null;
  }

  async storefront(userToken: string): Promise<AppleMusicStorefrontResult> {
    this.refuseIfAsked();
    if (!userToken.startsWith(FAKE_APPLE_MUSIC_TOKEN_PREFIX))
      return { status: "unauthorized" };
    return { status: "ok", storefront: "us" };
  }

  /** Test control: false behaves like a server without Apple Music settings. */
  setAvailable(available: boolean): void {
    this.available = available;
  }

  /** Test control: the next call fails as if Apple kept refusing the developer token. */
  refuseDeveloperToken(): void {
    this.refusals = 1;
  }

  reset(): void {
    this.refusals = 0;
    this.available = true;
  }

  private refuseIfAsked(): void {
    if (!this.refusals) return;
    this.refusals -= 1;
    throw new AppleMusicTokenRejectedError();
  }
}
