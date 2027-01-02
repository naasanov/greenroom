"use client";

import { gigPath } from "@/lib/gig-path";
import { practicePath } from "@/lib/practice-path";
import { Loader2, Music2, Pencil, Trash2 } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  SongCandidate,
  SongCreated,
  SongDetail,
  SongSummary,
} from "@greenroom/shared";
import {
  ConfirmDialog,
  DiscardChangesDialog,
} from "@/components/app/confirm-dialogs";
import { LinkList } from "@/components/app/link-list";
import { Thumbnail } from "@/components/app/list-card";
import { RightSheet } from "@/components/app/right-sheet";
import { ShareButton } from "@/components/app/share-button";
import { MediaThumb } from "@/components/media/media-tile";
import { Button } from "@/components/ui/button";
import { useSongMedia } from "@/lib/queries/uploads";
import { useMediaQuery } from "@/lib/use-media-query";
import {
  DuplicateSongError,
  useCreateSong,
  useDeleteSong,
  useIsSongSaving,
  usePrefetchSong,
  useSongDetail,
  useSongSummary,
  useUpdateSong,
} from "@/lib/queries/songs";
import { useIsSettingFileSongs } from "@/lib/queries/files";
import { useFileParam } from "@/lib/use-file-param";
import { SongChordsSection } from "@/components/chords/song-chords-section";
import { SongTabsSection } from "./song-tabs-section";
import {
  isInsideLayer,
  SIBLING_KINDS,
  type LayerKind,
} from "@/lib/overlay-layers";
import { SongFiles } from "./song-files";
import { ActionCard, RowPlaceholder } from "./song-action-rows";
import { SongViewer, songMediaSections } from "./song-viewer";
import { CandidatePreview } from "./candidate-preview";
import { SmartInput } from "./smart-input";
import { SongLinkEditor } from "./song-link-editor";
import {
  MusicProviderButton,
  useProviderRowIds,
} from "./music-provider-button";
import { SongForm } from "./song-form";
import { SuggestedReferenceChips } from "./suggested-reference-chips";
import {
  fetchedClaim,
  formatDuration,
  hasInvalidMagicRow,
  songArt,
  sourceUrlOf,
  toSongBody,
  type SongFormValues,
} from "./song-utils";

export type SheetTarget =
  { kind: "song"; id: string } | { kind: "add"; nonce: number };

interface Draft {
  values: SongFormValues;
  meta: {
    imageUrl: string | null;
    spotifyTrackId: string | null;
    youtubeUrl: string | null;
  };
  /** The search or link result that prefilled the form, if any. */
  candidate?: SongCandidate;
}

const EMPTY_META: Draft["meta"] = {
  imageUrl: null,
  spotifyTrackId: null,
  youtubeUrl: null,
};

// Layers whose presses never close the sheet, plus the sheet and its row checkboxes.
const SHEET_INSIDE_KINDS: readonly LayerKind[] = [
  ...SIBLING_KINDS,
  "menu",
  "dialog",
  "toast",
];
const SHEET_SELECTORS = '[data-testid="right-sheet"], [data-song-select]';

const rowId = () => `row-${crypto.randomUUID()}`;

function draftFromCandidate(c: SongCandidate): Draft {
  return {
    values: {
      title: c.title,
      artist: c.artist ?? "",
      duration: formatDuration(c.durationSeconds) ?? "",
      notes: "",
      references: c.references.map((r) => ({ id: rowId(), ...r })),
    },
    meta: {
      imageUrl: c.imageUrl,
      spotifyTrackId: c.spotifyTrackId,
      youtubeUrl: c.youtubeUrl,
    },
    candidate: c,
  };
}

function valuesFromSong(song: SongDetail): SongFormValues {
  return {
    title: song.title,
    artist: song.artist ?? "",
    duration: formatDuration(song.durationSeconds) ?? "",
    notes: song.notes ?? "",
    references: song.references.map((r) => ({
      id: r.id,
      label: r.label,
      value: r.value,
    })),
  };
}

function Section({
  label,
  action,
  children,
}: {
  label: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-medium">{label}</h3>
        {action}
      </div>
      {children}
    </section>
  );
}

const dayLabel = (date: string) =>
  new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${date}T12:00:00Z`));

/** Videos linked to the song across gigs grouped by gig, then linked photos; hidden when empty. */
function SongVideos({ bandId, songId }: { bandId: string; songId: string }) {
  const media = useSongMedia(bandId, songId);
  const file = useFileParam(songId);
  const groups = media.data;
  const { sections, flat, hasVideos } = useMemo(() => {
    const { videos, photos, flat } = songMediaSections(groups);
    return {
      sections: [
        { key: "videos", label: null, groups: videos },
        {
          key: "photos",
          label: videos.length > 0 ? "Photos" : null,
          groups: photos,
        },
      ].filter((s) => s.groups.length > 0),
      flat,
      hasVideos: videos.length > 0,
    };
  }, [groups]);
  if (flat.length === 0) return null;
  return (
    <Section label={hasVideos ? "Videos" : "Photos"}>
      <div data-testid="song-videos" className="flex flex-col gap-3">
        {sections.map((sec) => (
          <div key={sec.key} className="flex flex-col gap-3">
            {sec.label ? (
              <p className="text-xs font-medium text-muted-foreground">
                {sec.label}
              </p>
            ) : null}
            {sec.groups.map((g) => (
              <div
                key={g.gig.id}
                data-testid="song-video-group"
                data-gig={g.gig.title}
                className="flex flex-col gap-1.5"
              >
                <div className="flex items-baseline justify-between gap-3 text-sm">
                  <Link
                    href={gigPath(g.gig, "/media")}
                    className="min-w-0 truncate font-medium hover:underline"
                  >
                    {g.gig.title}
                  </Link>
                  <span className="shrink-0 text-muted-foreground">
                    {dayLabel(g.gig.date)}
                  </span>
                </div>
                <ul className="grid grid-cols-3 gap-2">
                  {g.items.map((item) => (
                    <li key={item.id} className="min-w-0">
                      <button
                        type="button"
                        data-testid="song-video"
                        data-name={item.name}
                        aria-label={`Open ${item.name}`}
                        onClick={() => file.open(item.id)}
                        className="block aspect-square w-full overflow-hidden rounded-xl outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                      >
                        <MediaThumb item={item} compact />
                      </button>
                      <p className="truncate pt-0.5 text-xs">{item.name}</p>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        ))}
      </div>
    </Section>
  );
}

function DetailSkeleton({ error }: { error: boolean }) {
  if (error) {
    return (
      <p role="alert" className="text-sm text-destructive">
        Could not load the rest of this song.
      </p>
    );
  }
  return (
    <div
      data-testid="song-detail-skeleton"
      aria-busy="true"
      className="flex flex-col gap-5"
    >
      {["Reference", "Notes", "Used in"].map((label) => (
        <Section key={label} label={label}>
          <div className="h-10 animate-pulse rounded-xl bg-muted" />
        </Section>
      ))}
    </div>
  );
}

/** The reference links, with their own pencil that edits and saves only the links. */
function ReferencesSection({
  bandId,
  song,
}: {
  bandId: string;
  song: SongDetail;
}) {
  const update = useUpdateSong(bandId, song.id);
  const linking = useIsSettingFileSongs(bandId);
  const [rows, setRows] = useState<SongFormValues["references"] | null>(null);
  const providerRowIds = useProviderRowIds(song);
  const listed = song.references.filter((r) => !providerRowIds.has(r.id));
  const done = () => {
    if (!rows) return;
    const { references } = toSongBody({
      ...valuesFromSong(song),
      references: rows,
    });
    const { references: before } = toSongBody(valuesFromSong(song));
    if (JSON.stringify(references) === JSON.stringify(before)) {
      setRows(null);
      return;
    }
    update.mutate({ references }, { onSuccess: () => setRows(null) });
  };
  return (
    <Section
      label="Reference"
      action={
        rows ? (
          <Button
            size="sm"
            disabled={update.isPending || linking || hasInvalidMagicRow(rows)}
            onClick={done}
          >
            {update.isPending ? "Saving..." : "Done"}
          </Button>
        ) : (
          <Button
            variant="ghost"
            size="icon"
            aria-label="Change references"
            className="-my-1.5"
            disabled={update.isPending || linking}
            onClick={() => {
              if (!update.isPending) update.reset();
              setRows(valuesFromSong(song).references);
            }}
          >
            <Pencil />
          </Button>
        )
      }
    >
      {rows ? (
        <div data-testid="references-edit" className="flex flex-col gap-3">
          <SongLinkEditor
            songId={song.id}
            rows={rows}
            onChange={setRows}
            extra={
              <SuggestedReferenceChips
                bandId={bandId}
                sourceUrl={sourceUrlOf(song.references)}
                title={song.title}
                artist={song.artist}
                rows={rows}
                onAdd={(label, value) =>
                  setRows([
                    ...rows,
                    { id: `row-${crypto.randomUUID()}`, label, value },
                  ])
                }
              />
            }
          />
          {update.isError ? (
            <p role="alert" className="text-sm text-destructive">
              Could not save your changes. Please try again.
            </p>
          ) : null}
        </div>
      ) : (
        <div className="flex flex-col">
          {listed.length === 0 && providerRowIds.size > 0 ? null : (
            <LinkList
              rows={listed.map((r) => ({
                id: r.id,
                label: r.label,
                value: r.value,
              }))}
            />
          )}
          <div
            data-testid="references-suggestions"
            className="flex flex-wrap items-center gap-2 has-[button,[data-testid=suggestion-chip-skeleton]]:mt-3"
          >
            <SuggestedReferenceChips
              bandId={bandId}
              sourceUrl={sourceUrlOf(song.references)}
              title={song.title}
              artist={song.artist}
              rows={song.references}
              disabled={update.isPending}
              onAdd={(label, value) =>
                update.mutate({
                  references: [
                    ...toSongBody(valuesFromSong(song)).references,
                    { label, value },
                  ],
                })
              }
            />
          </div>
          {update.isError ? (
            <p role="alert" className="mt-3 text-sm text-destructive">
              Could not save your changes. Please try again.
            </p>
          ) : null}
        </div>
      )}
    </Section>
  );
}

/** Renders the summary fields at once; detail-only sections fill in later. */
function SongView({
  bandId,
  song,
  detail,
  detailError,
  titleRef,
}: {
  bandId: string;
  song: SongSummary;
  detail: SongDetail | undefined;
  detailError: boolean;
  titleRef: React.RefCallback<HTMLElement>;
}) {
  const duration = formatDuration(song.durationSeconds);
  const meta = [song.artist, duration].filter(Boolean).join(" · ");
  return (
    <div className="flex flex-col gap-5" data-testid="song-view">
      <div className="flex items-start gap-3">
        <Thumbnail
          src={songArt(song)}
          seed={song.title}
          className="size-16"
          icon={<Music2 className="size-7 opacity-70" />}
        />
        <div className="flex min-w-0 flex-1 flex-col">
          <p
            ref={titleRef}
            data-testid="song-title"
            className="text-base font-semibold break-words"
          >
            {song.title}
          </p>
          {meta ? (
            <p
              data-testid="song-meta"
              className="text-sm break-words text-muted-foreground"
            >
              {meta}
            </p>
          ) : null}
        </div>
      </div>
      {detail ? (
        <ActionCard>
          <SongChordsSection
            key={`chords-${song.id}`}
            bandId={bandId}
            song={song}
            references={detail.references}
          />
          <SongTabsSection
            key={song.id}
            bandId={bandId}
            song={song}
            references={detail.references}
          />
          <MusicProviderButton song={detail} />
        </ActionCard>
      ) : detailError ? null : (
        <ActionCard>
          <RowPlaceholder />
          <RowPlaceholder />
          <RowPlaceholder />
        </ActionCard>
      )}
      {duration ? null : (
        <Section label="Duration">
          <p className="text-sm">Not set</p>
        </Section>
      )}
      {detail ? (
        <>
          <ReferencesSection key={detail.id} bandId={bandId} song={detail} />
          <Section label="Notes">
            {detail.notes ? (
              <p className="text-sm whitespace-pre-wrap">{detail.notes}</p>
            ) : (
              <p className="text-sm text-muted-foreground">No notes.</p>
            )}
          </Section>
          <SongVideos bandId={bandId} songId={song.id} />
          <SongFiles bandId={bandId} songId={song.id} />
          <SongViewer bandId={bandId} songId={song.id} songTitle={song.title} />
          <Section label="Used in">
            {detail.usedIn.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                Not in any setlist yet.
              </p>
            ) : (
              <ul className="flex flex-col gap-1.5" data-testid="used-in">
                {detail.usedIn.map((u) => (
                  <li
                    key={
                      u.setlistId + (u.kind === "gig" ? u.gigId : u.seriesId)
                    }
                    className="flex items-baseline justify-between gap-3 rounded-xl border bg-card px-3 py-2 text-sm"
                  >
                    {u.kind === "gig" ? (
                      <>
                        <Link
                          href={gigPath({ id: u.gigId, title: u.title })}
                          className="min-w-0 truncate font-medium hover:underline"
                        >
                          {u.title}
                        </Link>
                        <span className="shrink-0 text-muted-foreground">
                          {dayLabel(u.date)}
                        </span>
                      </>
                    ) : (
                      <>
                        {u.date ? (
                          <Link
                            href={practicePath(u.seriesId, u.date)}
                            className="min-w-0 truncate font-medium hover:underline"
                          >
                            {u.title}
                          </Link>
                        ) : (
                          <span className="min-w-0 truncate font-medium">
                            {u.title}
                          </span>
                        )}
                        <span className="shrink-0 text-muted-foreground">
                          Practice
                        </span>
                      </>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {detail.lastPlayedDate ? (
              <p className="text-xs text-muted-foreground">
                Last played {dayLabel(detail.lastPlayedDate)}
              </p>
            ) : null}
          </Section>
        </>
      ) : (
        <DetailSkeleton error={detailError} />
      )}
    </div>
  );
}

/**
 * The right-hand song sheet: view, in-place edit, and the add flow (smart
 * input first, then the prefilled form).
 */
export function SongSheet({
  bandId,
  target,
  open,
  siblings,
  onSelect,
  onRequestClose,
  onCreated,
  onDeleted,
  onImport,
  onDirtyChange,
  initialText,
  className,
  nonModal = false,
}: {
  bandId: string;
  target: SheetTarget;
  open: boolean;
  /** Ids in the current list order, for the previous/next arrows. */
  siblings: string[];
  onSelect: (id: string) => void;
  onRequestClose: () => void;
  onCreated: (song: SongCreated) => void;
  onDeleted: () => void;
  /** Omit where playlist import is not available; the hint points to the library. */
  onImport?: (url: string) => void;
  onDirtyChange: (dirty: boolean) => void;
  /** Prefills the add flow's smart input. */
  initialText?: string;
  className?: string;
  /** Treats a press outside the sheet as a dismissal on every viewport, not only desktop. */
  nonModal?: boolean;
}) {
  const adding = target.kind === "add";
  // The bar repeats the song's title only once the large one has scrolled away.
  const [titlePassed, setTitlePassed] = useState(false);
  const titleRef = useCallback((el: HTMLElement | null) => {
    if (!el) return;
    const observer = new IntersectionObserver(
      (entries) => setTitlePassed(!entries.at(-1)!.isIntersecting),
      { root: el.closest('[data-testid="right-sheet-body"]') },
    );
    observer.observe(el);
    return () => {
      observer.disconnect();
      setTitlePassed(false);
    };
  }, []);
  const songId = target.kind === "song" ? target.id : null;
  const desktop = useMediaQuery("(min-width: 768px)");

  const resetKey = target.kind === "add" ? `add-${target.nonce}` : target.id;
  const [prevKey, setPrevKey] = useState(resetKey);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [typed, setTyped] = useState("");
  const [preview, setPreview] = useState<SongCandidate | null>(null);
  const [duplicateId, setDuplicateId] = useState<string | null>(null);
  const [pending, setPending] = useState<SongFormValues | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [dirty, setDirty] = useState(false);
  if (resetKey !== prevKey) {
    setPrevKey(resetKey);
    setEditing(false);
    setDraft(null);
    setPreview(null);
    setTyped("");
    setDuplicateId(null);
    setPending(null);
    setDirty(false);
  }

  const handleDirty = useCallback(
    (d: boolean) => {
      setDirty(d);
      onDirtyChange(d);
    },
    [onDirtyChange],
  );

  const detail = useSongDetail(bandId, songId);
  const song = detail.data;
  const summary = useSongSummary(bandId, songId);
  const prefetch = usePrefetchSong(bandId);
  const shown: SongSummary | undefined = song ?? summary;
  const create = useCreateSong(bandId);
  const update = useUpdateSong(bandId, songId ?? "");
  const remove = useDeleteSong(bandId);

  function submitCreate(values: SongFormValues, force: boolean) {
    if (!draft) return;
    setPending(values);
    setDuplicateId(null);
    const body = { ...toSongBody(values), imageUrl: draft.meta.imageUrl };
    create.mutate(
      {
        ...body,
        ...(draft.candidate
          ? { fetched: fetchedClaim(draft.candidate, body) }
          : {}),
        ...(force ? { force } : {}),
      },
      {
        onSuccess: (created) => {
          handleDirty(false);
          onCreated(created);
        },
        onError: (e) => {
          if (e instanceof DuplicateSongError) setDuplicateId(e.songId);
        },
      },
    );
  }

  function submitEdit(values: SongFormValues) {
    update.mutate(toSongBody(values), {
      onSuccess: () => {
        handleDirty(false);
        setEditing(false);
      },
    });
  }

  function changeEditing(next: boolean) {
    if (!next && dirty) setConfirmDiscard(true);
    else {
      if (!next) handleDirty(false);
      setEditing(next);
    }
  }

  // The sheet is non-modal on desktop, or everywhere when `nonModal`: a press on
  // a song row switches songs (the row handles it); any other outside press closes it.
  const closeRef = useRef(onRequestClose);
  useEffect(() => {
    closeRef.current = onRequestClose;
  });
  const closeOnOutside = open && (desktop || nonModal) && !adding && !editing;
  useEffect(() => {
    if (!closeOnOutside) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Element | null;
      if (!t || !t.isConnected) return;
      if (isInsideLayer(t, SHEET_INSIDE_KINDS)) return;
      if (t.closest(SHEET_SELECTORS)) return;
      closeRef.current();
    };
    document.addEventListener("pointerdown", onDown, true);
    return () => document.removeEventListener("pointerdown", onDown, true);
  }, [closeOnOutside]);

  const index = songId ? siblings.indexOf(songId) : -1;
  const prevId = index > 0 ? siblings[index - 1] : undefined;
  const nextId = index >= 0 ? siblings[index + 1] : undefined;
  useEffect(() => {
    if (!open) return;
    if (prevId) prefetch(prevId);
    if (nextId) prefetch(nextId);
  }, [open, prevId, nextId, prefetch]);
  const showNav = !adding && !editing && !desktop && index >= 0;
  const formId = adding ? "add-song-form" : "edit-song-form";
  const showForm = adding ? draft !== null : editing && !!song;
  const linking = useIsSettingFileSongs(bandId);
  const saving = create.isPending || update.isPending;
  const songSaving = useIsSongSaving(bandId, songId ?? "");

  const title = adding ? "Add song" : (shown?.title ?? "Song");
  const subtitle = adding ? undefined : (shown?.artist ?? undefined);

  let body: React.ReactNode;
  if (adding && !draft) {
    body = (
      <>
        <div hidden={!!preview}>
          <SmartInput
            bandId={bandId}
            initialText={initialText}
            onPick={setPreview}
            onManual={(text) => {
              setTyped(text);
              setDraft({
                values: {
                  title: text,
                  artist: "",
                  duration: "",
                  notes: "",
                  references: [],
                },
                meta: EMPTY_META,
              });
            }}
            onPlaylist={onImport}
            onOpenExisting={onSelect}
          />
        </div>
        {preview ? (
          <CandidatePreview
            candidate={preview}
            onConfirm={() => {
              setDraft(draftFromCandidate(preview));
              setPreview(null);
            }}
            onBack={() => setPreview(null)}
          />
        ) : null}
      </>
    );
  } else if (adding && draft) {
    body = (
      <SongForm
        key={`${resetKey}-${draft.meta.spotifyTrackId ?? draft.meta.youtubeUrl ?? typed}`}
        formId={formId}
        bandId={bandId}
        defaults={draft.values}
        art={draft.meta.imageUrl}
        onSubmit={(v) => submitCreate(v, false)}
        onDirtyChange={handleDirty}
        notice={
          duplicateId ? (
            <div
              role="alert"
              data-testid="duplicate-notice"
              className="flex flex-col gap-2 rounded-2xl bg-destructive/10 p-3 text-sm"
            >
              <p className="font-medium">
                This song is already in your library.
              </p>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => onSelect(duplicateId)}
                >
                  Open it
                </Button>
                <Button
                  type="button"
                  size="sm"
                  onClick={() => pending && submitCreate(pending, true)}
                >
                  Add anyway
                </Button>
              </div>
            </div>
          ) : create.isError ? (
            <p role="alert" className="text-sm text-destructive">
              Could not save the song. Please try again.
            </p>
          ) : null
        }
      />
    );
  } else if (!shown) {
    body = detail.isError ? (
      <p role="alert" className="text-sm text-destructive">
        Could not load this song.
      </p>
    ) : (
      <div className="flex justify-center py-10">
        <Loader2
          aria-label="Loading"
          className="size-6 animate-spin text-muted-foreground"
        />
      </div>
    );
  } else if (editing && song) {
    body = (
      <SongForm
        key={`${song.id}-${song.updatedAt}`}
        formId={formId}
        bandId={bandId}
        songId={song.id}
        defaults={valuesFromSong(song)}
        art={songArt(song)}
        onSubmit={submitEdit}
        onDirtyChange={handleDirty}
        notice={
          update.isError ? (
            <p role="alert" className="text-sm text-destructive">
              Could not save your changes. Please try again.
            </p>
          ) : null
        }
      >
        <Button
          type="button"
          variant="destructive"
          className="self-start"
          onClick={() => setConfirmDelete(true)}
        >
          <Trash2 /> Delete song
        </Button>
      </SongForm>
    );
  } else {
    body = (
      <div className="flex flex-col gap-5">
        <SongView
          bandId={bandId}
          song={shown}
          detail={song}
          detailError={detail.isError}
          titleRef={titleRef}
        />
      </div>
    );
  }

  const count = song?.setlistCount ?? 0;

  return (
    <>
      <RightSheet
        className={className}
        open={open}
        onOpenChange={(o) => !o && onRequestClose()}
        title={title}
        subtitle={subtitle}
        titleHidden={!adding && !editing && !titlePassed}
        onPrevious={
          showNav && index > 0
            ? () => onSelect(siblings[index - 1]!)
            : undefined
        }
        onNext={
          showNav && index < siblings.length - 1
            ? () => onSelect(siblings[index + 1]!)
            : undefined
        }
        canPrevious={index > 0}
        canNext={index >= 0 && index < siblings.length - 1}
        headerSlot={
          !adding && songId ? (
            <div
              data-testid="song-header-actions"
              className="flex shrink-0 items-center gap-0.5"
            >
              <ShareButton path={`/songs/${songId}`} title={title} />
              {song ? (
                editing ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => changeEditing(false)}
                  >
                    Cancel
                  </Button>
                ) : (
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label="Edit"
                    disabled={songSaving || linking}
                    onClick={() => changeEditing(true)}
                  >
                    <Pencil />
                  </Button>
                )
              ) : null}
            </div>
          ) : null
        }
        footer={
          showForm ? (
            <Button
              type="submit"
              form={formId}
              size="lg"
              className="w-full"
              disabled={saving || linking}
            >
              {saving ? "Saving..." : adding ? "Done" : "Save"}
            </Button>
          ) : undefined
        }
      >
        {body}
      </RightSheet>
      <DiscardChangesDialog
        open={confirmDiscard}
        onOpenChange={setConfirmDiscard}
        onDiscard={() => {
          handleDirty(false);
          setEditing(false);
        }}
      />
      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title="Delete this song?"
        description={
          count > 0
            ? `This is in ${count} ${count === 1 ? "setlist" : "setlists"}. Deleting it removes it from ${count === 1 ? "that setlist" : "all of them"}.`
            : "This can't be undone."
        }
        confirmLabel="Delete"
        destructive
        onConfirm={() => {
          if (!songId) return;
          remove.mutate(songId, {
            onSuccess: () => {
              handleDirty(false);
              onDeleted();
            },
          });
        }}
      />
    </>
  );
}
