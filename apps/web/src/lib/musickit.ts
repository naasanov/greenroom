/** Loads MusicKit JS and signs a person in without keeping their token in the browser. */

export const MUSICKIT_SCRIPT_URL =
  "https://js-cdn.music.apple.com/musickit/v3/musickit.js";

interface MusicKitInstance {
  isAuthorized: boolean;
  authorize(): Promise<string | undefined>;
}

export interface MusicKitGlobal {
  configure(options: {
    developerToken: string;
    app: { name: string; build: string };
  }): Promise<unknown>;
  getInstance(): MusicKitInstance;
}

/** The parts of `window` used here, so tests can stand in for the browser. */
export interface MusicKitHost {
  MusicKit?: MusicKitGlobal;
  localStorage: Storage;
  sessionStorage: Storage;
  location: { hash: string; pathname: string; search: string };
  history: { replaceState(data: unknown, unused: string, url: string): void };
  document: Document;
}

// MusicKit prefixes what it stores with "music." and reads a token from a long base64 hash.
const STORED_KEY = /^music\.|(media|music)-user-token/i;
const TOKEN_HASH = /^#[a-zA-Z0-9+/]{200,}={0,2}$/;

/** Removes every sign-in MusicKit left here, so nobody inherits another person's. */
export function clearMusicKitSignIn(host: MusicKitHost): void {
  for (const storage of [host.localStorage, host.sessionStorage]) {
    const keys = Array.from({ length: storage.length }, (_, i) =>
      storage.key(i),
    );
    for (const key of keys) {
      if (key && STORED_KEY.test(key)) storage.removeItem(key);
    }
  }
  for (const part of host.document.cookie.split(";")) {
    const name = part.split("=")[0]?.trim();
    if (name && STORED_KEY.test(name)) {
      host.document.cookie = `${name}=; path=/; max-age=0`;
    }
  }
  const { hash, pathname, search } = host.location;
  if (TOKEN_HASH.test(hash)) {
    host.history.replaceState(null, "", `${pathname}${search}`);
  }
}

let script: Promise<MusicKitGlobal> | null = null;

function loadMusicKit(host: MusicKitHost): Promise<MusicKitGlobal> {
  if (host.MusicKit) return Promise.resolve(host.MusicKit);
  script ??= new Promise<MusicKitGlobal>((resolve, reject) => {
    const doc = host.document;
    const tag = doc.createElement("script");
    const fail = () => {
      script = null;
      tag.remove();
      reject(new Error("MusicKit did not load"));
    };
    const timer = setTimeout(fail, 15_000);
    doc.addEventListener(
      "musickitloaded",
      () => {
        clearTimeout(timer);
        if (host.MusicKit) resolve(host.MusicKit);
        else fail();
      },
      { once: true },
    );
    tag.src = MUSICKIT_SCRIPT_URL;
    tag.async = true;
    tag.onerror = () => {
      clearTimeout(timer);
      fail();
    };
    doc.head.appendChild(tag);
  });
  return script;
}

export interface MusicKitSignIn {
  /** Opens Apple's window, so call it directly from a click. Resolves to the user token. */
  authorize(): Promise<string>;
}

export async function prepareMusicKit(
  developerToken: string,
  host: MusicKitHost = window as unknown as MusicKitHost,
): Promise<MusicKitSignIn> {
  const kit = await loadMusicKit(host);
  clearMusicKitSignIn(host);
  await kit.configure({
    developerToken,
    app: { name: "Greenroom", build: "1" },
  });
  const instance = kit.getInstance();
  // A fresh instance with a sign-in already took it from somewhere other than this person.
  if (instance.isAuthorized) {
    clearMusicKitSignIn(host);
    throw new Error("MusicKit started signed in");
  }
  return {
    authorize() {
      return instance
        .authorize()
        .then((token) => {
          if (!token) throw new Error("No Apple Music sign-in");
          return token;
        })
        .finally(() => clearMusicKitSignIn(host));
    },
  };
}
