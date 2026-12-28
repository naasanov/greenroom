"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { useCallback, useState } from "react";

/** Marks a history entry pushed to open a file, so closing can pop it. */
const PUSHED = "grFile";
let leaving = false;

/** The current URL with these query params set, or removed when null. */
function urlWith(changes: Record<string, string | null>): string {
  const url = new URL(window.location.href);
  for (const [key, value] of Object.entries(changes)) {
    if (value === null) url.searchParams.delete(key);
    else url.searchParams.set(key, value);
  }
  return `${url.pathname}${url.search}${url.hash}`;
}

/**
 * The open viewer file, held in `?file=`. A song sheet passes `songId`; outside
 * `/songs/:id` the URL also carries `?song=` so a link can reopen the sheet.
 */
export function useFileParam(songId?: string) {
  const pathname = usePathname();
  const params = useSearchParams();
  const mine =
    songId === undefined ||
    pathname === `/songs/${songId}` ||
    params.get("song") === songId;
  const id = mine ? params.get("file") : null;

  // The id this surface arrived at its path with, which a shared link, a reload or
  // history navigation supplied; moving to another path starts over from the current id.
  const [arrival, setArrival] = useState({ pathname, linked: id });
  let linked = arrival.linked;
  if (arrival.pathname !== pathname) {
    linked = id;
    setArrival({ pathname, linked });
  } else if (linked !== null && linked !== id) {
    linked = null;
    setArrival({ pathname, linked });
  }

  const open = useCallback(
    (fileId: string) => {
      // A double press must not stack a second entry that one close leaves behind.
      const current = new URLSearchParams(window.location.search).get("file");
      if (current === fileId) return;
      const song =
        songId && window.location.pathname !== `/songs/${songId}`
          ? songId
          : null;
      window.history.pushState(
        { [PUSHED]: true },
        "",
        urlWith({ file: fileId, song }),
      );
    },
    [songId],
  );
  const show = useCallback((fileId: string) => {
    window.history.replaceState(
      { [PUSHED]: window.history.state?.[PUSHED] },
      "",
      urlWith({ file: fileId }),
    );
  }, []);
  const close = useCallback(() => {
    if (!window.history.state?.[PUSHED]) {
      window.history.replaceState(
        null,
        "",
        urlWith({ file: null, song: null }),
      );
    } else if (!leaving) {
      // Back is asynchronous, so a second close must not pop another entry.
      leaving = true;
      window.addEventListener("popstate", () => (leaving = false), {
        once: true,
      });
      window.history.back();
    }
  }, []);

  return { id, fromLink: id !== null && linked === id, open, show, close };
}
