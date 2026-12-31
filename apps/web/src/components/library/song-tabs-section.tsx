"use client";

import { ExternalLink } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { useSongsterrVersions } from "@/lib/queries/songsterr";

/** Outbound Songsterr links; renders nothing until there is at least one. */
export function SongTabsSection({
  bandId,
  song,
}: {
  bandId: string;
  song: { id: string; title: string; artist: string | null };
}) {
  const versions = useSongsterrVersions(bandId, song).data?.versions ?? [];
  if (versions.length === 0) return null;
  return (
    <section className="flex flex-col gap-1.5" data-testid="song-tabs">
      <h3 className="text-sm font-medium">Songsterr tabs</h3>
      <ul className="flex flex-col gap-1.5">
        {versions.map((v) => (
          <li key={v.songId}>
            <a
              href={v.url}
              target="_blank"
              rel="noopener noreferrer"
              data-testid="song-tab-link"
              className="flex min-h-11 items-center gap-2 rounded-xl border bg-card px-3 py-2 text-sm hover:bg-muted"
            >
              <span className="min-w-0 flex-1 truncate font-medium">
                {v.title}
              </span>
              {v.guitar ? <Badge variant="secondary">Guitar</Badge> : null}
              {v.bass ? <Badge variant="secondary">Bass</Badge> : null}
              <ExternalLink className="size-4 shrink-0 text-muted-foreground" />
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}
