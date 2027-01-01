"use client";

import { Check, ListMusic } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import type { ImportProgress, PlaylistCheck } from "@greenroom/shared";
import {
  APPLE_MUSIC_ERROR_CODES,
  SONG_ERROR_CODES,
  appleMusicPlaylistRef,
  appleMusicPlaylistUrl,
} from "@greenroom/shared";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { isApiError } from "@/lib/api";
import { appleMusicKey, useAppleMusicStatus } from "@/lib/queries/apple-music";
import { connectSpotify, useSpotifyStatus } from "@/lib/queries/spotify";
import {
  useImportProgress,
  usePlaylistCheck,
  useStartImport,
} from "@/lib/queries/songs";
import { AppleMusicPicker, type PickedPlaylist } from "./apple-music-picker";

const CHECK_DEBOUNCE_MS = 350;
const OWNER_ONLY =
  "Only playlists you own or collaborate on can be imported. Spotify doesn't share the songs of other playlists.";
const SPOTIFY_PLAYLIST_RE =
  /spotify:playlist:|open\.spotify\.com\/(?:intl-[a-z]+\/)?playlist\//;
const APPLE_HOST_RE = /music\.apple\.com/;
const NEEDS_SUBSCRIPTION =
  "Reading your playlists needs an active Apple Music subscription.";
const TOO_MANY = "Too many tries. Wait a minute, then try again.";

function summary(p: ImportProgress): string {
  const parts = [`${p.added} added`];
  if (p.skipped > 0) parts.push(`${p.skipped} already in library`);
  if (p.failed > 0) parts.push(`${p.failed} failed`);
  if (p.added === 0 && p.skipped === 0 && p.failed === 0) {
    return "Nothing to import";
  }
  return parts.join(", ");
}

function Progress({ progress }: { progress: ImportProgress | undefined }) {
  const total = progress?.total ?? 0;
  const pct = total > 0 ? Math.round(((progress?.done ?? 0) / total) * 100) : 0;
  return (
    <div className="flex flex-col gap-2" data-testid="import-progress">
      <div
        role="progressbar"
        aria-label="Import progress"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
        className="h-2 overflow-hidden rounded-full bg-muted"
      >
        <div
          className="h-full rounded-full bg-primary transition-[width]"
          style={{ width: `${Math.max(pct, 4)}%` }}
        />
      </div>
      <p className="text-sm text-muted-foreground">
        {total > 0
          ? `Importing ${progress?.done ?? 0} of ${total}...`
          : "Importing..."}
      </p>
    </div>
  );
}

/** What the dialog says about a link no provider accepts. */
function invalidMessage(link: string, apple: boolean): string {
  if (!apple) return "Invalid link. Paste a link to a Spotify playlist.";
  if (APPLE_HOST_RE.test(link)) {
    return "Invalid link. Paste a link to an Apple Music playlist.";
  }
  return "Invalid link. Paste a link to a Spotify or Apple Music playlist.";
}

function checkMessage(check: PlaylistCheck, invalid: string): string {
  if (check.status === "importable") {
    const count =
      check.trackCount === null
        ? ""
        : ` (${check.trackCount} ${check.trackCount === 1 ? "song" : "songs"})`;
    return `Valid to import: ${check.name ? `"${check.name}"` : "this playlist"}${count}`;
  }
  if (check.status === "metadata-only") {
    return `${check.name ? `"${check.name}" can't be imported. ` : ""}${OWNER_ONLY}`;
  }
  return invalid;
}

function checkFailure(error: unknown): { message: string; retry: boolean } {
  if (isApiError(error, 429)) return { message: TOO_MANY, retry: true };
  if (isApiError(error, 409)) {
    if (error.code === APPLE_MUSIC_ERROR_CODES.loginRequired) {
      return {
        message: "Connect Apple Music to import this playlist.",
        retry: false,
      };
    }
    if (error.code === APPLE_MUSIC_ERROR_CODES.subscriptionRequired) {
      return { message: NEEDS_SUBSCRIPTION, retry: true };
    }
  }
  return { message: "Couldn't check this link.", retry: true };
}

const appleLoginRequired = (e: unknown): boolean =>
  isApiError(e, 409) && e.code === APPLE_MUSIC_ERROR_CODES.loginRequired;

function startFailure(error: unknown): string {
  if (appleLoginRequired(error)) {
    return "Connect Apple Music to import this playlist.";
  }
  if (
    isApiError(error, 409) &&
    error.code === APPLE_MUSIC_ERROR_CODES.subscriptionRequired
  ) {
    return NEEDS_SUBSCRIPTION;
  }
  if (isApiError(error, 403)) {
    return "Spotify won't share this playlist with your account. Only playlists you own or collaborate on can be imported.";
  }
  if (isApiError(error, 404))
    return "Can't find this playlist. Check the link.";
  if (isApiError(error, 400)) return "That doesn't look like a playlist link.";
  if (isApiError(error, 429)) return TOO_MANY;
  return "Could not start the import. Please try again.";
}

function CheckStatus({
  state,
  message,
  onRetry,
}: {
  state: "checking" | "importable" | "metadata-only" | "invalid" | "error";
  message: string;
  onRetry?: () => void;
}) {
  const bad =
    state === "invalid" || state === "metadata-only" || state === "error";
  return (
    <p
      role={bad ? "alert" : "status"}
      data-testid="import-check"
      data-state={state}
      className={
        bad ? "text-sm text-destructive" : "text-sm text-muted-foreground"
      }
    >
      {message}
      {onRetry ? (
        <>
          {" "}
          <Button
            type="button"
            variant="link"
            size="sm"
            className="h-auto p-0 align-baseline text-sm"
            data-testid="import-check-retry"
            onClick={onRetry}
          >
            Try again
          </Button>
        </>
      ) : null}
    </p>
  );
}

function ConnectPrompt({
  url,
  notice,
  onCancel,
}: {
  url: string;
  notice?: string;
  /** Left out when the prompt sits inside the import form. */
  onCancel?: () => void;
}) {
  const target = url.trim() ? `?import=${encodeURIComponent(url.trim())}` : "";
  return (
    <div className="flex flex-col gap-4" data-testid="import-connect">
      <p className="text-base font-medium">
        Connect Spotify to import playlists
      </p>
      <p className="text-sm text-muted-foreground">
        Spotify only shares playlist contents with a signed-in account, so you
        need to connect yours once. You can also connect Spotify in settings.
        Only playlists you own or collaborate on can be imported.
      </p>
      {notice ? (
        <p
          role="alert"
          data-testid="import-connect-error"
          className="text-sm text-destructive"
        >
          {notice}
        </p>
      ) : null}
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        {onCancel ? (
          <Button type="button" variant="outline" onClick={onCancel}>
            Cancel
          </Button>
        ) : null}
        <Button
          type="button"
          onClick={() => connectSpotify(`/library${target}`)}
        >
          Connect Spotify
        </Button>
      </div>
    </div>
  );
}

function ImportBody({
  bandId,
  initialUrl,
  autoStart,
  connectError,
  onDone,
}: {
  bandId: string;
  initialUrl: string;
  autoStart: boolean;
  connectError: boolean;
  onDone: () => void;
}) {
  const [url, setUrl] = useState(initialUrl);
  const [importId, setImportId] = useState<string | null>(null);
  const start = useStartImport(bandId);
  const progress = useImportProgress(bandId, importId);
  const data = progress.data;
  const finished = data?.status === "completed" || data?.status === "failed";

  const status = useSpotifyStatus();
  const [needsLogin, setNeedsLogin] = useState(connectError);
  const startedRef = useRef(false);
  const qc = useQueryClient();
  const apple = useAppleMusicStatus();
  const appleAvailable = apple.data?.available === true;
  const appleConnected = apple.data?.connected === true;
  const [picked, setPicked] = useState<PickedPlaylist | null>(null);

  // The check runs for the link as it stood after a short pause in typing.
  const link = picked ? appleMusicPlaylistUrl(picked.id) : url.trim();
  const appleLink = appleMusicPlaylistRef(link) !== null;
  const [checkedLink, setCheckedLink] = useState(link);
  useEffect(() => {
    if (link === checkedLink) return;
    const t = setTimeout(() => setCheckedLink(link), CHECK_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [link, checkedLink]);
  // An auto-started import (after the Spotify round trip) skips the check until the link is edited.
  const [skipCheck, setSkipCheck] = useState(autoStart);
  const check = usePlaylistCheck(
    bandId,
    importId || needsLogin || skipCheck ? "" : checkedLink,
  );
  const checkNeedsLogin =
    isApiError(check.error, 409) &&
    check.error.code === SONG_ERROR_CODES.spotifyLoginRequired;
  const checkCurrent = link !== "" && checkedLink === link;
  const checked = checkCurrent ? check.data : undefined;
  const canImport = checked?.status === "importable";

  const refreshApple = () =>
    void qc.invalidateQueries({ queryKey: appleMusicKey, exact: true });
  const checkLostApple = appleLoginRequired(check.error);
  useEffect(() => {
    if (checkLostApple) refreshApple();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [checkLostApple]);
  // A library link checked before connecting is checked again afterwards.
  useEffect(() => {
    if (appleConnected && appleLoginRequired(check.error)) void check.refetch();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [appleConnected]);

  const begin = (value: string) =>
    start.mutate(value, {
      onSuccess: (p) => setImportId(p.importId),
      onError: (e) => {
        // A failed auto-start falls back to the normal check for the current link.
        setSkipCheck(false);
        if (
          isApiError(e, 409) &&
          e.code === SONG_ERROR_CODES.spotifyLoginRequired
        ) {
          setNeedsLogin(true);
        }
        if (appleLoginRequired(e)) refreshApple();
      },
    });
  useEffect(() => {
    if (!autoStart || startedRef.current || !initialUrl.trim()) return;
    startedRef.current = true;
    begin(initialUrl.trim());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (importId && data && finished) {
    const failed = data.status === "failed";
    return (
      <div className="flex flex-col gap-4">
        <p
          role="status"
          data-testid="import-summary"
          className="flex items-start gap-2 text-base font-medium"
        >
          {failed ? null : <Check className="mt-0.5 size-5 text-primary" />}
          {failed ? (data.error ?? "The import failed.") : summary(data)}
        </p>
        <Button onClick={onDone}>Done</Button>
      </div>
    );
  }

  if (importId) return <Progress progress={data} />;

  // With Apple Music on offer, only a Spotify link asks for a Spotify login.
  const spotifyMissing =
    status.data?.connected === false &&
    !apple.isPending &&
    (!appleAvailable || SPOTIFY_PLAYLIST_RE.test(link));

  // A check error counts only while the field still shows the link it was for.
  const askSpotify =
    needsLogin || (checkCurrent && checkNeedsLogin) || spotifyMissing;
  const connectNotice = connectError
    ? "Couldn't connect Spotify. Try again."
    : undefined;
  // Spotify is the only source without Apple Music, so the prompt is the dialog.
  if (askSpotify && !appleAvailable) {
    return <ConnectPrompt url={url} notice={connectNotice} onCancel={onDone} />;
  }

  return (
    <form
      className="flex min-w-0 flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (!link || !canImport) return;
        if (!appleLink && status.data && !status.data.connected) {
          setNeedsLogin(true);
          return;
        }
        begin(link);
      }}
    >
      <Input
        autoFocus
        aria-label="Playlist link"
        placeholder={
          appleAvailable
            ? "Paste a playlist link"
            : "https://open.spotify.com/playlist/..."
        }
        autoComplete="off"
        autoCapitalize="none"
        value={url}
        onChange={(e) => {
          setUrl(e.target.value);
          setPicked(null);
          setSkipCheck(false);
          setNeedsLogin(false);
          start.reset();
        }}
      />
      {askSpotify ? <ConnectPrompt url={url} notice={connectNotice} /> : null}
      <AppleMusicPicker
        bandId={bandId}
        selectedId={picked?.id ?? null}
        onPick={(p) => {
          setPicked(p);
          setUrl("");
          // A picked playlist needs no typing pause before its check.
          setCheckedLink(appleMusicPlaylistUrl(p.id));
          setSkipCheck(false);
          setNeedsLogin(false);
          start.reset();
        }}
      />
      {askSpotify ? null : link && !start.isError ? (
        checked ? (
          <CheckStatus
            state={checked.status}
            message={checkMessage(
              checked,
              picked
                ? "Can't find this playlist."
                : invalidMessage(link, appleAvailable),
            )}
          />
        ) : checkCurrent && check.isError ? (
          <CheckStatus
            state="error"
            message={checkFailure(check.error).message}
            onRetry={
              checkFailure(check.error).retry
                ? () => void check.refetch()
                : undefined
            }
          />
        ) : (
          <CheckStatus
            state="checking"
            message={picked ? "Checking playlist..." : "Checking link..."}
          />
        )
      ) : null}
      {start.isError && !askSpotify ? (
        <p
          role="alert"
          data-testid="import-error"
          className="text-sm text-destructive"
        >
          {startFailure(start.error)}
        </p>
      ) : null}
      {askSpotify ? null : (
        <Button
          type="submit"
          size="lg"
          disabled={!canImport || start.isPending}
        >
          <ListMusic /> {start.isPending ? "Starting..." : "Import"}
        </Button>
      )}
    </form>
  );
}

/** Paste a playlist link, watch progress, and read the end summary. */
export function ImportDialog({
  bandId,
  open,
  onOpenChange,
  initialUrl = "",
  autoStart = false,
  connectError = false,
}: {
  bandId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialUrl?: string;
  /** Starts the import as soon as the dialog opens (after a Spotify return). */
  autoStart?: boolean;
  /** Opens on the connect prompt with a failed-connection notice. */
  connectError?: boolean;
}) {
  const apple = useAppleMusicStatus().data?.available === true;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="text-lg font-semibold">
            Import playlist
          </DialogTitle>
          <DialogDescription>
            {apple
              ? "Paste a Spotify or Apple Music playlist link, or pick one from your Apple Music library. "
              : "Paste a Spotify playlist link to add its songs. "}
            Songs already in your library are skipped.
          </DialogDescription>
        </DialogHeader>
        {open ? (
          <ImportBody
            bandId={bandId}
            initialUrl={initialUrl}
            autoStart={autoStart}
            connectError={connectError}
            onDone={() => onOpenChange(false)}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
