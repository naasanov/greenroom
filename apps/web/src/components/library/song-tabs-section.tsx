"use client";

import {
  Check,
  ExternalLink,
  Layers,
  Loader2,
  MoreHorizontal,
  Pencil,
} from "lucide-react";
import { useState } from "react";
import { songsterrTabUrl } from "@greenroom/shared";
import { ConfirmDialog } from "@/components/app/confirm-dialogs";
import { SongsterrIcon } from "@/components/app/songsterr-icon";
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
import {
  ActionRow,
  RowPlaceholder,
  rowMenuButton,
  rowTarget,
} from "./song-action-rows";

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
  const query = useSongsterrLink(bandId, song, reference);
  const link = query.data;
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

  if (query.isPending) return <RowPlaceholder />;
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
    <div data-testid="song-tabs">
      {current ? (
        <ActionRow>
          <a
            href={current.url}
            target="_blank"
            rel="noopener noreferrer"
            data-row-target
            className={rowTarget}
            data-testid="song-tab-link"
          >
            <SongsterrIcon /> Songsterr
            <ExternalLink className="text-muted-foreground" />
          </a>
          <DropdownMenu modal={false} onOpenChange={onMenu}>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className={rowMenuButton}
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
        </ActionRow>
      ) : (
        <ActionRow>
          <button
            type="button"
            data-row-target
            className={`${rowTarget} text-muted-foreground`}
            data-testid="song-tabs-add"
            aria-expanded={editing}
            onClick={() => (editing ? setEditing(false) : openEditor())}
          >
            <SongsterrIcon className="opacity-60 grayscale" /> Add Songsterr tab
          </button>
        </ActionRow>
      )}
      {save.isError ? (
        <p role="alert" className="px-3 pb-3 text-sm text-destructive">
          Couldn&apos;t save the link. Please try again.
        </p>
      ) : null}
      {editing ? (
        <div className="flex flex-col gap-1 border-t p-3">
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
      ) : null}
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
