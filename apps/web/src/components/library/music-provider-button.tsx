"use client";

import { ChevronDown, ExternalLink, Headphones } from "lucide-react";
import type { ReactNode } from "react";
import {
  MUSIC_PROVIDERS,
  MUSIC_PROVIDER_LABELS,
  songProviderLinks,
  songProviderRows,
  type MusicProvider,
  type SongDetail,
} from "@greenroom/shared";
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

type Hrefs = Record<MusicProvider, string | null>;

const toHref = (value: string) => parseLink(value)?.href ?? null;

/** The song's openable link per provider; values that are not web links count as missing. */
export function providerHrefs(song: SongDetail): Hrefs {
  return songProviderLinks(song.references, song, toHref);
}

/**
 * Whether the provider button renders for this song, and the ids of the
 * reference rows it stands in for. Rows stay listed until the button can show.
 */
export function useProviderButton(song: SongDetail) {
  const me = useMe();
  const visible = !!me.data && Object.values(providerHrefs(song)).some(Boolean);
  const hiddenIds = new Set<string>();
  if (visible) {
    const rows = songProviderRows(song.references, toHref);
    for (const used of Object.values(rows)) hiddenIds.add(used.row.id);
  }
  return { visible, hiddenIds };
}

const linkProps = {
  target: "_blank",
  rel: "noreferrer noopener",
} as const;

/** One menu row: a real new-tab link, or a row marked "(no link)" when the song lacks one. */
function OpenItem({
  provider,
  href,
  onOpen,
  label,
}: {
  provider: MusicProvider;
  href: string | null;
  onOpen?: () => void;
  label?: ReactNode;
}) {
  const text = label ?? `Open in ${MUSIC_PROVIDER_LABELS[provider]}`;
  if (!href) {
    return <DropdownMenuItem disabled>{text} (no link)</DropdownMenuItem>;
  }
  return (
    <DropdownMenuItem asChild>
      <a href={href} {...linkProps} onClick={onOpen}>
        {text}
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
  const hrefs = providerHrefs(song);
  const available = MUSIC_PROVIDERS.filter((p) => hrefs[p]);
  if (!me.data || available.length === 0) return null;
  const chosen = me.data.musicProvider;

  if (!chosen) {
    return (
      <div className="flex flex-col items-start gap-1">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" data-testid="music-provider-button">
              <Headphones /> Open in music app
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

  const label = `Open in ${MUSIC_PROVIDER_LABELS[chosen]}`;
  const others = available.filter((p) => p !== chosen);

  if (!hrefs[chosen]) {
    return (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="outline"
            className="self-start"
            data-testid="music-provider-button"
          >
            <Headphones /> {label} <ChevronDown />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent className="w-auto min-w-56">
          <DropdownMenuLabel>
            No {MUSIC_PROVIDER_LABELS[chosen]} link. This song has:{" "}
            {available.map((p) => MUSIC_PROVIDER_LABELS[p]).join(", ")}
          </DropdownMenuLabel>
          {others.map((p) => (
            <OpenItem key={p} provider={p} href={hrefs[p]} />
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    );
  }

  return (
    <div className="flex self-start" data-testid="music-provider-split">
      <Button
        asChild
        variant="outline"
        className={others.length ? "rounded-r-none border-r-0" : undefined}
      >
        <a
          href={hrefs[chosen]}
          {...linkProps}
          data-testid="music-provider-button"
        >
          <Headphones /> {label}
        </a>
      </Button>
      {others.length ? (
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
      ) : null}
    </div>
  );
}
