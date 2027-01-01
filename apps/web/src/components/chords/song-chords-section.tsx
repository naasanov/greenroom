"use client";

import {
  Check,
  Guitar,
  Layers,
  Loader2,
  MoreHorizontal,
  Pencil,
  Plus,
  RefreshCw,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useIsMutating } from "@tanstack/react-query";
import {
  CHORD_ERROR_CODES,
  isUltimateGuitarUrl,
  type UgVersion,
} from "@greenroom/shared";
import { useRouter } from "next/navigation";
import { ConfirmDialog } from "@/components/app/confirm-dialogs";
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
  ActionRow,
  RowPlaceholder,
  rowMenuButton,
  rowTarget,
} from "@/components/library/song-action-rows";
import { isApiError } from "@/lib/api";
import {
  importChordsKey,
  useChordSheet,
  useChordsIndex,
  useChordsSuggestion,
  useImportChords,
} from "@/lib/queries/chords";

interface SectionSong {
  id: string;
  title: string;
  artist: string | null;
  durationSeconds: number | null;
}

const autoKey = (songId: string) => `chords-import-rejected:${songId}`;

// Storage can throw (private mode, quota), so both sides swallow errors.
function autoGuarded(songId: string): boolean {
  try {
    return !!localStorage.getItem(autoKey(songId));
  } catch {
    return false;
  }
}

function setAutoGuard(songId: string) {
  try {
    localStorage.setItem(autoKey(songId), "1");
  } catch {
    // Without storage the guard simply does not persist.
  }
}

// Only a rejection of the link (invalid or Official) is final. Network, session
// and server errors are retried the next time the song is opened.
const isDefinitiveError = (e: unknown) =>
  isApiError(e) && (e.status === 400 || e.status === 422);

function importMessage(error: unknown): string {
  return isApiError(error) && error.code === CHORD_ERROR_CODES.official
    ? "This is an Official/Pro tab, which can't be imported. Try a community version."
    : "Couldn't import chords from this link";
}

const versionText = (v: UgVersion) =>
  `${v.rating.toFixed(1)}, ${v.votes} ratings`;

/** The song sheet's chords area: the reader entry point, or ways to add a sheet. */
export function SongChordsSection({
  bandId,
  song,
  references,
}: {
  bandId: string;
  song: SectionSong;
  references: { value: string }[];
}) {
  const router = useRouter();
  const index = useChordsIndex(bandId);
  const enabled = index.data?.enabled === true;
  const canImport = index.data?.canImport === true;
  const inIndex = index.data?.songIds.includes(song.id) ?? false;
  const sheetQuery = useChordSheet(bandId, song.id, enabled && inIndex);
  const sheet = sheetQuery.data;
  const hasSheet = !!sheet || inIndex;
  const editHref = `/songs/${song.id}/chords/edit`;

  const importer = useImportChords(bandId, song.id);
  const [menuOpen, setMenuOpen] = useState(false);
  const [pendingVersion, setPendingVersion] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [paste, setPaste] = useState("");
  const [pasteError, setPasteError] = useState(false);
  const [failed, setFailed] = useState<{
    url: string;
    message: string;
    auto: boolean;
  } | null>(null);
  const [confirmRefresh, setConfirmRefresh] = useState(false);

  const autoStarted = useRef<string | null>(null);

  // Counts imports for this song started by an earlier mount of the section too.
  const importing =
    useIsMutating({ mutationKey: importChordsKey(bandId, song.id) }) > 0;

  // An automatic import only creates a sheet. The promise settles even if the
  // section unmounts first, so a rejected link is still remembered.
  const startImport = useCallback(
    (url: string, auto = false) => {
      importer.mutateAsync({ url, createOnly: auto }).then(
        () => setAdding(false),
        (e: unknown) => {
          if (auto && isDefinitiveError(e)) setAutoGuard(song.id);
          setFailed({ url, message: importMessage(e), auto });
        },
      );
    },
    // `mutateAsync` is stable across renders.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [importer.mutateAsync, song.id],
  );
  const runImport = (url: string, auto = false) => {
    setFailed(null);
    startImport(url, auto);
  };

  const ugReference = references
    .map((r) => r.value.trim())
    .find(isUltimateGuitarUrl);
  const ready = enabled && canImport && !hasSheet;
  // Without a UG reference the lookup's best match is the song's link; it also
  // feeds the version picker once the menu is open.
  const suggestion = useChordsSuggestion(
    bandId,
    song.title,
    song.artist,
    (ready && !ugReference) || (canImport && hasSheet && menuOpen),
  );
  const ugLink = ugReference ?? suggestion.data?.match?.url;
  // One automatic attempt per mounted song, so a failed import never loops.
  useEffect(() => {
    if (!ready || !ugLink || importing) return;
    if (autoStarted.current === song.id) return;
    if (autoGuarded(song.id)) return;
    autoStarted.current = song.id;
    startImport(ugLink, true);
  }, [ready, ugLink, importing, song.id, startImport]);

  if (index.isPending) return <RowPlaceholder />;
  if (!enabled) return null;

  const openReader = () => router.push(`/songs/${song.id}/chords`);

  const errorBlock =
    canImport && failed ? (
      <div
        role="alert"
        data-testid="song-chords-error"
        className="flex flex-wrap items-center gap-2 px-3 pb-3 text-sm text-destructive"
      >
        <span>{failed.message}</span>
        <Button
          type="button"
          size="sm"
          variant="outline"
          data-testid="song-chords-retry"
          disabled={importing}
          onClick={() => runImport(failed.url, failed.auto)}
        >
          Retry
        </Button>
      </div>
    ) : null;

  if (hasSheet) {
    const refresh = () => {
      if (sheet?.sourceUrl) runImport(sheet.sourceUrl);
    };
    const versions = suggestion.data?.match
      ? [suggestion.data.match, ...suggestion.data.versions]
      : [];
    // Edited and hand-written sheets are replaced by a version, so ask first.
    const pickVersion = (url: string) => {
      if (url === sheet?.sourceUrl) return;
      if (sheet?.editedAt || sheet?.source === "manual") setPendingVersion(url);
      else runImport(url);
    };
    return (
      <div data-testid="song-chords">
        <ActionRow>
          <button
            type="button"
            data-row-target
            className={rowTarget}
            data-testid="song-chords-button"
            onClick={openReader}
          >
            <Guitar className="text-primary" /> Chords
          </button>
          <DropdownMenu modal={false} onOpenChange={setMenuOpen}>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className={rowMenuButton}
                aria-label="Chord options"
                data-testid="song-chords-menu"
              >
                {importing ? (
                  <Loader2 className="animate-spin" />
                ) : (
                  <MoreHorizontal />
                )}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-48">
              <DropdownMenuItem
                data-testid="song-chords-edit"
                disabled={!sheet || importing}
                onSelect={() => router.push(editHref)}
              >
                <Pencil /> Edit
              </DropdownMenuItem>
              {canImport &&
              sheet?.source === "ultimate-guitar" &&
              sheet.sourceUrl ? (
                <DropdownMenuItem
                  data-testid="song-chords-refresh"
                  disabled={importing}
                  onSelect={() =>
                    sheet.editedAt ? setConfirmRefresh(true) : refresh()
                  }
                >
                  <RefreshCw /> {importing ? "Refreshing..." : "Refresh"}
                </DropdownMenuItem>
              ) : null}
              {canImport ? (
                <DropdownMenuSub>
                  <DropdownMenuSubTrigger data-testid="song-chords-versions">
                    <Layers /> Change version
                  </DropdownMenuSubTrigger>
                  <DropdownMenuSubContent className="w-56">
                    {versions.length === 0 ? (
                      <DropdownMenuItem disabled>
                        {suggestion.isPending
                          ? "Looking on Ultimate Guitar..."
                          : "No versions found"}
                      </DropdownMenuItem>
                    ) : (
                      versions.map((v) => (
                        <DropdownMenuItem
                          key={v.url}
                          data-testid="song-chords-version"
                          disabled={importing || !sheet}
                          onSelect={() => pickVersion(v.url)}
                        >
                          {v.url === sheet?.sourceUrl ? <Check /> : null}
                          {versionText(v)}
                          {v.url === sheet?.sourceUrl ? (
                            <span className="sr-only"> (current)</span>
                          ) : null}
                        </DropdownMenuItem>
                      ))
                    )}
                  </DropdownMenuSubContent>
                </DropdownMenuSub>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
        </ActionRow>
        {errorBlock}
        <ConfirmDialog
          open={confirmRefresh}
          onOpenChange={setConfirmRefresh}
          title="Refresh from Ultimate Guitar?"
          description="This replaces your edits to these chords with the Ultimate Guitar version."
          confirmLabel="Overwrite"
          destructive
          onConfirm={refresh}
        />
        <ConfirmDialog
          open={pendingVersion !== null}
          onOpenChange={(open) => !open && setPendingVersion(null)}
          title="Replace custom chords?"
          description="Switching version replaces your custom chords with the Ultimate Guitar version."
          confirmLabel="Replace"
          destructive
          onConfirm={() => pendingVersion && runImport(pendingVersion)}
        />
      </div>
    );
  }

  if (importing) {
    return (
      <div>
        <p
          data-testid="song-chords-importing"
          className="flex min-h-13 items-center gap-2 px-3 text-sm text-muted-foreground"
        >
          <Loader2 className="size-4 animate-spin" /> Importing chords...
        </p>
      </div>
    );
  }

  const importPasted = () => {
    if (!isUltimateGuitarUrl(paste)) {
      setPasteError(true);
      return;
    }
    setPasteError(false);
    runImport(paste.trim());
  };

  return (
    <div data-testid="song-chords-empty">
      <ActionRow>
        <button
          type="button"
          data-row-target
          className={`${rowTarget} text-muted-foreground`}
          data-testid="song-chords-add"
          aria-expanded={canImport ? adding : undefined}
          onClick={() =>
            canImport ? setAdding(!adding) : router.push(editHref)
          }
        >
          <Plus /> Add chords
        </button>
      </ActionRow>
      {errorBlock}
      {canImport && adding ? (
        <div className="flex flex-col gap-3 border-t p-3">
          <div className="flex flex-col gap-1">
            <div className="flex gap-2">
              <Input
                data-testid="song-chords-paste"
                aria-label="Ultimate Guitar link"
                placeholder="Paste an Ultimate Guitar link"
                value={paste}
                onChange={(e) => {
                  setPaste(e.target.value);
                  setPasteError(false);
                }}
              />
              <Button
                type="button"
                variant="outline"
                data-testid="song-chords-paste-import"
                disabled={paste.trim() === ""}
                onClick={importPasted}
              >
                Import
              </Button>
            </div>
            {pasteError ? (
              <p role="alert" className="text-sm text-destructive">
                That doesn&apos;t look like an Ultimate Guitar link.
              </p>
            ) : null}
          </div>
          <Button
            type="button"
            variant="secondary"
            className="self-start"
            data-testid="song-chords-write"
            onClick={() => router.push(editHref)}
          >
            Write my own
          </Button>
        </div>
      ) : null}
    </div>
  );
}
