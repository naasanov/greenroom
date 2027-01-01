"use client";

import {
  Check,
  ExternalLink,
  Layers,
  ListMusic,
  Loader2,
  MoreHorizontal,
  Pencil,
  Plus,
} from "lucide-react";
import { useState } from "react";
import { songsterrTabUrl } from "@greenroom/shared";
import { ConfirmDialog } from "@/components/app/confirm-dialogs";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import {
  useSetSongsterrLink,
  useSongsterrLink,
  useSongsterrVersions,
} from "@/lib/queries/songsterr";

/** The song sheet's Songsterr row, laid out like the chords row above it. */
export function SongTabsSection({
  bandId,
  song,
  references,
}: {
  bandId: string;
  song: { id: string; title: string; artist: string | null };
  references: { value: string }[];
}) {
  const reference =
    references.map((r) => songsterrTabUrl(r.value)).find(Boolean) ?? "";
  const link = useSongsterrLink(bandId, song, reference).data;
  const save = useSetSongsterrLink(bandId, song, reference);
  const [menuOpen, setMenuOpen] = useState(false);
  // A submenu has no room beside the menu on a phone, so the list replaces it.
  const [narrow, setNarrow] = useState(false);
  const [listing, setListing] = useState(false);
  const [editing, setEditing] = useState(false);
  const [paste, setPaste] = useState("");
  const [pasteError, setPasteError] = useState(false);
  const [pending, setPending] = useState<string | null>(null);
  const picker = useSongsterrVersions(
    bandId,
    song,
    menuOpen && link?.enabled === true,
  );

  if (!link || (!link.current && !link.enabled)) return null;
  const { current } = link;

  const choose = (url: string) =>
    save.mutate(url, { onSuccess: () => setEditing(false) });
  const pickVersion = (url: string) => {
    if (url === current?.url) return;
    if (link.custom) setPending(url);
    else choose(url);
  };
  const openEditor = () => {
    setPaste(current?.url ?? "");
    setPasteError(false);
    setEditing(true);
  };
  const savePasted = () => {
    const url = songsterrTabUrl(paste);
    if (!url) {
      setPasteError(true);
      return;
    }
    choose(url);
  };
  const versions = picker.data?.versions ?? [];
  const onMenu = (open: boolean) => {
    setMenuOpen(open);
    if (!open) return;
    setNarrow(window.matchMedia("(max-width: 639px)").matches);
    setListing(false);
  };
  const versionItems =
    versions.length === 0 ? (
      <DropdownMenuItem disabled>
        {picker.isPending ? "Looking on Songsterr..." : "No versions found"}
      </DropdownMenuItem>
    ) : (
      versions.map((v) => (
        <DropdownMenuItem
          key={v.songId}
          data-testid="song-tabs-version"
          disabled={save.isPending}
          onSelect={() => pickVersion(v.url)}
        >
          {v.url === current?.url ? <Check /> : null}
          <span className="min-w-0 flex-1 truncate">{v.title}</span>
          {v.guitar ? <Badge variant="secondary">Guitar</Badge> : null}
          {v.bass ? <Badge variant="secondary">Bass</Badge> : null}
          {v.url === current?.url ? (
            <span className="sr-only"> (current)</span>
          ) : null}
        </DropdownMenuItem>
      ))
    );

  return (
    <div className="flex flex-col gap-2" data-testid="song-tabs">
      {current ? (
        <div className="flex items-center gap-2">
          <Button asChild size="lg" className="min-w-0 flex-1">
            <a
              href={current.url}
              target="_blank"
              rel="noopener noreferrer"
              data-testid="song-tab-link"
            >
              <ListMusic /> Songsterr <ExternalLink />
            </a>
          </Button>
          <DropdownMenu modal={false} onOpenChange={onMenu}>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                variant="outline"
                size="icon-lg"
                aria-label="Songsterr options"
                data-testid="song-tabs-menu"
              >
                {save.isPending ? (
                  <Loader2 className="animate-spin" />
                ) : (
                  <MoreHorizontal />
                )}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
              className={listing ? "w-[min(18rem,calc(100vw-2rem))]" : "w-48"}
            >
              {listing ? (
                versionItems
              ) : (
                <>
                  <DropdownMenuItem
                    data-testid="song-tabs-edit"
                    onSelect={openEditor}
                  >
                    <Pencil /> Edit link
                  </DropdownMenuItem>
                  {!link.enabled ? null : narrow ? (
                    <DropdownMenuItem
                      data-testid="song-tabs-versions"
                      onSelect={(e) => {
                        e.preventDefault();
                        setListing(true);
                      }}
                    >
                      <Layers /> Change version
                    </DropdownMenuItem>
                  ) : (
                    <DropdownMenuSub>
                      <DropdownMenuSubTrigger data-testid="song-tabs-versions">
                        <Layers /> Change version
                      </DropdownMenuSubTrigger>
                      <DropdownMenuSubContent className="w-64">
                        {versionItems}
                      </DropdownMenuSubContent>
                    </DropdownMenuSub>
                  )}
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      ) : null}
      {save.isError ? (
        <p role="alert" className="text-sm text-destructive">
          Couldn&apos;t save the link. Please try again.
        </p>
      ) : null}
      {editing ? (
        <div className="flex flex-col gap-1 rounded-2xl border bg-card p-3">
          <div className="flex gap-2">
            <Input
              data-testid="song-tabs-paste"
              aria-label="Songsterr tab link"
              placeholder="Paste a Songsterr tab link"
              value={paste}
              onChange={(e) => {
                setPaste(e.target.value);
                setPasteError(false);
              }}
            />
            <Button
              type="button"
              variant="outline"
              data-testid="song-tabs-paste-save"
              disabled={paste.trim() === "" || save.isPending}
              onClick={savePasted}
            >
              Save
            </Button>
          </div>
          {pasteError ? (
            <p role="alert" className="text-sm text-destructive">
              That doesn&apos;t look like a Songsterr tab link.
            </p>
          ) : null}
        </div>
      ) : current ? null : (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="self-start text-muted-foreground"
          data-testid="song-tabs-add"
          onClick={openEditor}
        >
          <Plus /> Add Songsterr tab
        </Button>
      )}
      <ConfirmDialog
        open={pending !== null}
        onOpenChange={(open) => !open && setPending(null)}
        title="Replace custom link?"
        description="Switching version replaces your pasted link with the Songsterr version."
        confirmLabel="Replace"
        destructive
        onConfirm={() => pending && choose(pending)}
      />
    </div>
  );
}
