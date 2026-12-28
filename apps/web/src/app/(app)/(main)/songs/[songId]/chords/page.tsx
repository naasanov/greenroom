"use client";

import { useParams, useRouter } from "next/navigation";
import {
  ChordsMessage,
  ChordsPending,
} from "@/components/chords/chords-page-states";
import { ChordsReader } from "@/components/chords/chords-reader";
import { useCurrentBand } from "@/lib/current-band";
import { useChordSheet, useChordsIndex } from "@/lib/queries/chords";
import { useSongDetail } from "@/lib/queries/songs";

function ChordsPageBody({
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
  if (sheet.isError || !sheet.data)
    return (
      <ChordsMessage
        title="No chords for this song yet"
        description="Add chords from the song's page in the library."
      />
    );

  return (
    <ChordsReader
      bandId={bandId}
      songId={songId}
      title={song.data.title}
      artist={song.data.artist}
      durationSeconds={song.data.durationSeconds}
      sheet={sheet.data}
      variant="page"
      onClose={() =>
        window.history.length > 1 ? router.back() : router.push("/library")
      }
    />
  );
}

export default function SongChordsPage() {
  const { songId } = useParams<{ songId: string }>();
  const { currentBand } = useCurrentBand();
  if (!currentBand) return <ChordsPending />;
  return <ChordsPageBody bandId={currentBand.id} songId={songId} />;
}
