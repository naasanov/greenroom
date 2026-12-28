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
  Trash2,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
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
import { isApiError } from "@/lib/api";
import {
  useChordSheet,
  useChordsIndex,
  useChordsSuggestion,
  useDeleteChords,
  useImportChords,
} from "@/lib/queries/chords";

interface SectionSong {
  id: string;
  title: string;
  artist: string | null;
  durationSeconds: number | null;
}

const autoKey = (songId: string) => `chords-auto-import:${songId}`;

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

// A 4xx (other than rate limiting) will not succeed on a retry.
const isDefinitiveError = (e: unknown) =>
  isApiError(e) && e.status >= 400 && e.status < 500 && e.status !== 429;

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
  const inIndex = index.data?.songIds.includes(song.id) ?? false;
  const sheetQuery = useChordSheet(bandId, song.id, enabled && inIndex);
  const sheet = sheetQuery.data;
  const hasSheet = !!sheet || inIndex;
  const editHref = `/songs/${song.id}/chords/edit`;

  const importer = useImportChords(bandId, song.id);
  const remove = useDeleteChords(bandId, song.id);
  const [menuOpen, setMenuOpen] = useState(false);
  const [pendingVersion, setPendingVersion] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [paste, setPaste] = useState("");
  const [pasteError, setPasteError] = useState(false);
  const [failed, setFailed] = useState<{ url: string; message: string } | null>(
    null,
  );
  const [confirmRefresh, setConfirmRefresh] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [removeFailed, setRemoveFailed] = useState(false);

  const autoStarted = useRef<string | null>(null);

  const startImport = useCallback(
    (url: string, auto = false) => {
      importer.mutate(url, {
        onSuccess: () => {
          setAdding(false);
          if (auto) setAutoGuard(song.id);
        },
        onError: (e) => {
          if (auto && isDefinitiveError(e)) setAutoGuard(song.id);
          setFailed({ url, message: importMessage(e) });
        },
      });
    },
    // `mutate` is stable across renders.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [importer.mutate, song.id],
  );
  const runImport = (url: string) => {
    setFailed(null);
    startImport(url);
  };

  const ugReference = references
    .map((r) => r.value.trim())
    .find(isUltimateGuitarUrl);
  const ready = enabled && !hasSheet;
  // Without a UG reference the lookup's best match is the song's link; it also
  // feeds the version picker once the menu is open.
  const suggestion = useChordsSuggestion(
    bandId,
    song.title,
    song.artist,
    (ready && !ugReference) || (hasSheet && menuOpen),
  );
  const ugLink = ugReference ?? suggestion.data?.match?.url;
  useEffect(() => {
    if (hasSheet) setAutoGuard(song.id);
  }, [hasSheet, song.id]);
  useEffect(() => {
    if (!ready || !ugLink || autoStarted.current === song.id) return;
    // Known limit: a browser without this key can re-import after a band-wide removal.
    if (autoGuarded(song.id)) return;
    autoStarted.current = song.id;
    startImport(ugLink, true);
  }, [ready, ugLink, song.id, startImport]);

  if (!enabled) return null;

  const openReader = () => router.push(`/songs/${song.id}/chords`);

  const errorBlock = failed ? (
    <div
      role="alert"
      data-testid="song-chords-error"
      className="flex flex-wrap items-center gap-2 text-sm text-destructive"
    >
      <span>{failed.message}</span>
      <Button
        type="button"
        size="sm"
        variant="outline"
        data-testid="song-chords-retry"
        disabled={importer.isPending}
        onClick={() => runImport(failed.url)}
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
      <div className="flex flex-col gap-2" data-testid="song-chords">
        <div className="flex items-center gap-2">
          <Button
            type="button"
            size="lg"
            className="min-w-0 flex-1"
            data-testid="song-chords-button"
            onClick={openReader}
          >
            <Guitar /> Chords
          </Button>
          <DropdownMenu modal={false} onOpenChange={setMenuOpen}>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                variant="outline"
                size="icon-lg"
                aria-label="Chord options"
                data-testid="song-chords-menu"
              >
                {importer.isPending ? (
                  <Loader2 className="animate-spin" />
                ) : (
                  <MoreHorizontal />
                )}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-48">
              <DropdownMenuItem
                data-testid="song-chords-edit"
                disabled={!sheet}
                onSelect={() => router.push(editHref)}
              >
                <Pencil /> Edit
              </DropdownMenuItem>
              {sheet?.source === "ultimate-guitar" && sheet.sourceUrl ? (
                <DropdownMenuItem
                  data-testid="song-chords-refresh"
                  disabled={importer.isPending}
                  onSelect={() =>
                    sheet.editedAt ? setConfirmRefresh(true) : refresh()
                  }
                >
                  <RefreshCw />{" "}
                  {importer.isPending ? "Refreshing..." : "Refresh"}
                </DropdownMenuItem>
              ) : null}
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
                        disabled={importer.isPending || !sheet}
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
              <DropdownMenuItem
                variant="destructive"
                data-testid="song-chords-remove"
                onSelect={() => setConfirmRemove(true)}
              >
                <Trash2 /> Remove chords
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        {errorBlock}
        {removeFailed ? (
          <p
            role="alert"
            data-testid="song-chords-remove-error"
            className="text-sm text-destructive"
          >
            Could not remove the chords. Try again.
          </p>
        ) : null}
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
        <ConfirmDialog
          open={confirmRemove}
          onOpenChange={setConfirmRemove}
          title="Remove chords?"
          description="The chord sheet is deleted for everyone in the band."
          confirmLabel="Remove"
          destructive
          onConfirm={() => {
            setRemoveFailed(false);
            remove.mutate(undefined, {
              onSuccess: () => setAutoGuard(song.id),
              onError: () => setRemoveFailed(true),
            });
          }}
        />
      </div>
    );
  }

  if (importer.isPending) {
    return (
      <p
        data-testid="song-chords-importing"
        className="flex items-center gap-2 text-sm text-muted-foreground"
      >
        <Loader2 className="size-4 animate-spin" /> Importing chords...
      </p>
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
    <div className="flex flex-col gap-2" data-testid="song-chords-empty">
      {errorBlock}
      {adding ? (
        <div className="flex flex-col gap-3 rounded-2xl border bg-card p-3">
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
      ) : (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="self-start text-muted-foreground"
          data-testid="song-chords-add"
          onClick={() => setAdding(true)}
        >
          <Plus /> Add chords
        </Button>
      )}
    </div>
  );
}
