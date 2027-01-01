"use client";

import { ExternalLink, MoreHorizontal, Settings } from "lucide-react";
import Link from "next/link";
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
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useMe } from "@/lib/queries";
import { useSetMusicProvider } from "@/lib/queries/music-provider";
import { useSuggestedReferences } from "@/lib/queries/songs";
import {
  ActionRow,
  RowPlaceholder,
  rowMenuButton,
  rowTarget,
} from "./song-action-rows";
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
 * The song sheet's music app row. Before a choice exists a tap asks which app,
 * saves the answer and opens it; afterwards it opens directly, with a menu.
 */
export function MusicProviderButton({ song }: { song: SongDetail }) {
  const me = useMe();
  const save = useSetMusicProvider();
  const hrefs = useProviderHrefs(song);
  if (me.isPending) return <RowPlaceholder />;
  if (!me.data) return null;
  const chosen = me.data.musicProvider;

  if (!chosen) {
    return (
      <div>
        <DropdownMenu>
          <ActionRow>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                data-row-target
                className={rowTarget}
                data-testid="music-provider-button"
              >
                <MusicProviderIcon
                  provider={null}
                  className="text-muted-foreground"
                />{" "}
                Open in music app
              </button>
            </DropdownMenuTrigger>
          </ActionRow>
          <DropdownMenuContent align="start" className="w-auto min-w-56">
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
          <p role="alert" className="px-3 pb-3 text-sm text-destructive">
            Couldn&apos;t save your music app. The link still opened.
          </p>
        ) : null}
      </div>
    );
  }

  const others = MUSIC_PROVIDERS.filter((p) => p !== chosen);
  return (
    <div data-testid="music-provider-split">
      <ActionRow>
        <a
          href={hrefs[chosen]}
          {...linkProps}
          data-row-target
          className={rowTarget}
          aria-label={`Open in ${MUSIC_PROVIDER_LABELS[chosen]}`}
          data-testid="music-provider-button"
        >
          <MusicProviderIcon provider={chosen} />{" "}
          {MUSIC_PROVIDER_LABELS[chosen]}
          <ExternalLink className="text-muted-foreground" />
        </a>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className={rowMenuButton}
              aria-label="Open in another music app"
              data-testid="music-provider-menu"
            >
              <MoreHorizontal />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-auto min-w-56">
            {others.map((p) => (
              <OpenItem key={p} provider={p} href={hrefs[p]} />
            ))}
            <DropdownMenuSeparator />
            <DropdownMenuItem asChild>
              <Link href="/settings" data-testid="music-provider-default">
                <Settings /> Change default app
              </Link>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </ActionRow>
    </div>
  );
}
