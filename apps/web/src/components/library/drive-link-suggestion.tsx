"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { driveItemId } from "@/components/app/parse-link";
import { Button } from "@/components/ui/button";
import {
  driveItemQuery,
  useBandDriveItem,
  useSetFileSongs,
} from "@/lib/queries/files";
import { useSingleFlight } from "@/lib/use-single-flight";
import { useDebounced } from "./use-debounced";

const keptKey = (songId: string, itemId: string) =>
  `greenroom:keep-link:${songId}:${itemId}`;

function readKept(songId: string, itemId: string | null): boolean {
  if (!itemId || typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(keptKey(songId, itemId)) === "1";
  } catch {
    return false;
  }
}

/**
 * Offers to link the song to the Drive file or folder a reference row points at
 * (a Google link or a greenroom Files link), when that item is inside the band's Drive. Renders nothing for any other value.
 * Linking drops the row through `onLinked`; keeping the link hides the offer for that
 * song and item from then on, remembered in this browser.
 */
export function DriveLinkSuggestion({
  bandId,
  songId,
  value,
  onLinked,
}: {
  bandId: string;
  songId: string;
  value: string;
  onLinked: () => void;
}) {
  const qc = useQueryClient();
  const settledId = driveItemId(useDebounced(value, 500));
  const itemId = settledId === driveItemId(value) ? settledId : null;
  const item = useBandDriveItem(bandId, itemId);
  const setSongs = useSetFileSongs(bandId, songId);
  const [kept, setKept] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const link = useSingleFlight(async () => {
    if (!itemId) return;
    setFailed(false);
    try {
      // Fresh links, since the PUT replaces the file's whole song set.
      const fresh = await qc.fetchQuery({
        ...driveItemQuery(bandId, itemId),
        staleTime: 0,
      });
      await setSongs.mutateAsync({
        fileId: fresh.id,
        songIds: [
          ...new Set([...fresh.songLinks.map((l) => l.songId), songId]),
        ],
      });
      if (mounted.current) onLinked();
    } catch {
      if (mounted.current) setFailed(true);
    }
  });

  if (!itemId || !item.data || kept === itemId || readKept(songId, itemId))
    return null;
  return (
    <div
      data-testid="drive-link-suggestion"
      className="flex flex-col gap-2 rounded-xl bg-muted px-3 py-2 text-sm"
    >
      <p>This file is in the band Drive. Link it to the song instead?</p>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          size="sm"
          disabled={link.pending}
          onClick={() => void link.run()}
        >
          Link file
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={link.pending}
          onClick={() => {
            try {
              window.localStorage.setItem(keptKey(songId, itemId), "1");
            } catch {
              // Storage unavailable: the choice holds until this component unmounts.
            }
            setKept(itemId);
          }}
        >
          Keep as link
        </Button>
      </div>
      {failed ? (
        <p role="alert" className="text-destructive">
          Could not link that file. Please try again.
        </p>
      ) : null}
    </div>
  );
}
