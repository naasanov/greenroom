"use client";

import { useParams } from "next/navigation";
import { useMemo, useState } from "react";
import { FilesView } from "@/components/files/files-view";
import { useCurrentBand } from "@/lib/current-band";
import { folderIdCandidates } from "@/lib/files-path";

/** Files tab content for the current band; the route segment is `<name>-<Drive id>` or a bare id. */
export function FilesTab() {
  const { currentBand } = useCurrentBand();
  const params = useParams<{ folder?: string[] }>();
  const segment = params.folder?.[0] ?? "root";
  const candidates = useMemo(() => folderIdCandidates(segment), [segment]);
  // A guess the listing answers 404 for hands over to the next candidate.
  const [miss, setMiss] = useState({ segment, count: 0 });
  const tried = miss.segment === segment ? miss.count : 0;
  const index = Math.min(tried, candidates.length - 1);
  const more = index < candidates.length - 1;
  return currentBand ? (
    <FilesView
      key={currentBand.id}
      bandId={currentBand.id}
      folderId={candidates[index]!}
      onMissing={
        more ? () => setMiss({ segment, count: index + 1 }) : undefined
      }
    />
  ) : null;
}
