"use client";

import { useParams, useRouter } from "next/navigation";
import { ChordsEditor } from "@/components/chords/chords-editor";
import {
  ChordsMessage,
  ChordsPending,
} from "@/components/chords/chords-page-states";
import { isApiError } from "@/lib/api";
import { useCurrentBand } from "@/lib/current-band";
import { useChordSheet, useChordsIndex } from "@/lib/queries/chords";
import { useSongDetail } from "@/lib/queries/songs";

function EditChordsBody({
  bandId,
  songId,
}: {
  bandId: string;
  songId: string;
}) {
  const router = useRouter();
  const index = useChordsIndex(bandId);
  const enabled = index.data?.enabled === true;
  const song = useSongDetail(bandId, songId);
  const sheet = useChordSheet(bandId, songId, enabled);

  if (index.isPending || (enabled && (song.isPending || sheet.isPending)))
    return <ChordsPending />;
  if (!enabled)
    return (
      <ChordsMessage
        title="Chords aren't available"
        description="Chords aren't turned on for this band."
      />
    );
  if (song.isError || !song.data)
    return (
      <ChordsMessage
        title="Song not found"
        description="This song doesn't exist or you don't have access."
      />
    );
  // A 404 means the song has no sheet yet, so the editor starts empty.
  if (sheet.isError && !isApiError(sheet.error, 404))
    return (
      <ChordsMessage
        title="Could not load the chords"
        description="Go back to the library and try again."
      />
    );

  return (
    <ChordsEditor
      bandId={bandId}
      songId={songId}
      title={song.data.title}
      existing={sheet.data ?? null}
      onClose={() =>
        window.history.length > 1 ? router.back() : router.push("/library")
      }
    />
  );
}

export default function EditSongChordsPage() {
  const { songId } = useParams<{ songId: string }>();
  const { currentBand } = useCurrentBand();
  if (!currentBand) return <ChordsPending />;
  return <EditChordsBody bandId={currentBand.id} songId={songId} />;
}
