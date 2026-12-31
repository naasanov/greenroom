import { test } from "node:test";
import assert from "node:assert/strict";
import {
  clearMusicKitSignIn,
  prepareMusicKit,
  type MusicKitHost,
} from "./musickit";

const KEY = "music.teamid1234.media-user-token";

class MemoryStorage {
  private map = new Map<string, string>();
  get length() {
    return this.map.size;
  }
  key(i: number) {
    return [...this.map.keys()][i] ?? null;
  }
  getItem(key: string) {
    return this.map.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    this.map.set(key, value);
  }
  removeItem(key: string) {
    this.map.delete(key);
  }
}

/** A browser whose MusicKit keeps tokens the way the real one does: a stored one skips the window. */
function browser() {
  const localStorage = new MemoryStorage();
  const state = { popupUser: "", popups: 0 };
  let current: { isAuthorized: boolean; authorize(): Promise<string> };
  const host = {
    localStorage,
    sessionStorage: new MemoryStorage(),
    location: { hash: "", pathname: "/settings", search: "" },
    history: {
      replaceState: () => {
        host.location.hash = "";
      },
    },
    document: { cookie: "" },
    MusicKit: {
      async configure() {
        let memory = localStorage.getItem(KEY);
        current = {
          get isAuthorized() {
            return !!memory;
          },
          async authorize() {
            if (memory) return memory;
            state.popups += 1;
            memory = `token-of-${state.popupUser}`;
            localStorage.setItem(KEY, memory);
            return memory;
          },
        };
      },
      getInstance: () => current,
    },
  };
  return { state, localStorage, host: host as unknown as MusicKitHost };
}

async function signIn(b: ReturnType<typeof browser>, user: string) {
  b.state.popupUser = user;
  const kit = await prepareMusicKit("developer-token", b.host);
  return kit.authorize();
}

test("two people on one browser each sign in for themselves", async () => {
  const b = browser();
  assert.equal(await signIn(b, "ana"), "token-of-ana");
  assert.equal(b.localStorage.length, 0);
  assert.equal(await signIn(b, "ben"), "token-of-ben");
  assert.equal(b.state.popups, 2);
});

test("a sign-in left behind by someone else is removed before use", async () => {
  const b = browser();
  b.localStorage.setItem(KEY, "token-of-ana");
  b.localStorage.setItem("gr:view", "kept");
  assert.equal(await signIn(b, "ben"), "token-of-ben");
  assert.equal(b.localStorage.getItem("gr:view"), "kept");
});

test("a token planted in the address is dropped", () => {
  const b = browser();
  b.host.location.hash = `#${"A".repeat(240)}`;
  clearMusicKitSignIn(b.host);
  assert.equal(b.host.location.hash, "");
  b.host.location.hash = "#chords";
  clearMusicKitSignIn(b.host);
  assert.equal(b.host.location.hash, "#chords");
});
