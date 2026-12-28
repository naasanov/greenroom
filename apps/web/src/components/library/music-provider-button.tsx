"use client";

import { ChevronDown, ExternalLink } from "lucide-react";
import type { ReactNode } from "react";
import {
  MUSIC_PROVIDERS,
  MUSIC_PROVIDER_LABELS,
  songProviderLinks,
  songProviderRows,
  type MusicProvider,
  type SongDetail,
} from "@greenroom/shared";
import { MusicProviderIcon } from "@/components/app/music-provider-icon";
import { parseLink } from "@/components/app/parse-link";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useMe } from "@/lib/queries";
import { useSetMusicProvider } from "@/lib/queries/music-provider";
import { useSuggestedReferences } from "@/lib/queries/songs";
import { providerSourceUrl } from "./song-utils";

type Hrefs = Record<MusicProvider, string>;

const toHref = (value: string) => parseLink(value)?.href ?? null;

/**
 * The song's openable link per provider: its own reference row, the stored
 * Spotify id, the link the backend resolved, else a provider search.
 */
export function useProviderHrefs(song: SongDetail): Hrefs {
  const found = useSuggestedReferences(song.bandId, providerSourceUrl(song));
  return songProviderLinks(song.references, song, {
    toHref,
    resolved: found.data?.providerLinks,
  });
}

/** Ids of the reference rows the button stands in for; empty until the user is known. */
export function useProviderRowIds(song: SongDetail): Set<string> {
  const me = useMe();
  const ids = new Set<string>();
  if (!me.data) return ids;
  const rows = songProviderRows(song.references, toHref);
  for (const used of Object.values(rows)) ids.add(used.row.id);
  return ids;
}

const linkProps = {
  target: "_blank",
  rel: "noreferrer noopener",
} as const;

/** One menu row: a real new-tab link to the song on the provider. */
function OpenItem({
  provider,
  href,
  onOpen,
  label,
}: {
  provider: MusicProvider;
  href: string;
  onOpen?: () => void;
  label?: ReactNode;
}) {
  return (
    <DropdownMenuItem asChild>
      <a href={href} {...linkProps} onClick={onOpen}>
        <MusicProviderIcon provider={provider} />
        {label ?? `Open in ${MUSIC_PROVIDER_LABELS[provider]}`}
        <ExternalLink className="ml-auto text-muted-foreground" />
      </a>
    </DropdownMenuItem>
  );
}

/**
 * Opens the song in the user's music app. Before a choice exists the button
 * asks which app, saves the answer and opens it; afterwards it opens directly,
 * with a menu for the other apps.
 */
export function MusicProviderButton({ song }: { song: SongDetail }) {
  const me = useMe();
  const save = useSetMusicProvider();
  const hrefs = useProviderHrefs(song);
  if (!me.data) return null;
  const chosen = me.data.musicProvider;

  if (!chosen) {
    return (
      <div className="flex flex-col items-start gap-1">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" data-testid="music-provider-button">
              <MusicProviderIcon provider={null} /> Open in music app
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent className="w-auto min-w-56">
            <DropdownMenuLabel>Where do you listen to music?</DropdownMenuLabel>
            {MUSIC_PROVIDERS.map((p) => (
              <OpenItem
                key={p}
                provider={p}
                href={hrefs[p]}
                label={MUSIC_PROVIDER_LABELS[p]}
                onOpen={() => save.mutate(p)}
              />
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
        {save.isError ? (
          <p role="alert" className="text-sm text-destructive">
            Couldn&apos;t save your music app. The link still opened.
          </p>
        ) : null}
      </div>
    );
  }

  const others = MUSIC_PROVIDERS.filter((p) => p !== chosen);
  return (
    <div className="flex self-start" data-testid="music-provider-split">
      <Button asChild variant="outline" className="rounded-r-none border-r-0">
        <a
          href={hrefs[chosen]}
          {...linkProps}
          data-testid="music-provider-button"
        >
          <MusicProviderIcon provider={chosen} /> Open in{" "}
          {MUSIC_PROVIDER_LABELS[chosen]}
        </a>
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="outline"
            size="icon"
            className="rounded-l-none"
            aria-label="Open in another music app"
            data-testid="music-provider-menu"
          >
            <ChevronDown />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-auto min-w-56">
          {others.map((p) => (
            <OpenItem key={p} provider={p} href={hrefs[p]} />
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
