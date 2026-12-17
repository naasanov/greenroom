"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import type { MediaItem, SongMediaGroup } from "@greenroom/shared";
import { FileViewer } from "@/components/files/file-viewer";
import { Toast } from "@/components/files/files-toast";
import { useFileDownload } from "@/components/files/use-file-download";
import { MediaViewer } from "@/components/media/media-viewer";
import { isVideo } from "@/components/media/media-tile";
import { useSongFiles } from "@/lib/queries/drive-browse";
import { useSongMedia } from "@/lib/queries/uploads";
import { useFileParam } from "@/lib/use-file-param";
import { openableSongFiles, toEntry } from "./song-files";

/** The song's gig media in display order: videos by gig, then photos by gig. */
export function songMediaSections(groups: SongMediaGroup[] = []) {
  const build = (pick: (i: MediaItem) => boolean) =>
    groups.flatMap((g) => {
      const items = g.items.filter(pick);
      return items.length > 0 ? [{ gig: g.gig, items }] : [];
    });
  const videos = build((i) => isVideo(i));
  const photos = build(
    (i) => !isVideo(i) && !!i.mimeType?.startsWith("image/"),
  );
  return {
    videos,
    photos,
    flat: [...videos, ...photos].flatMap((g) => g.items),
  };
}

/** The song sheet's one viewer, over both its gig media and its linked Drive files. */
export function SongViewer({
  bandId,
  songId,
  songTitle,
}: {
  bandId: string;
  songId: string;
  songTitle: string;
}) {
  const file = useFileParam(songId);
  const media = useSongMedia(bandId, songId);
  const files = useSongFiles(bandId, songId);
  const [toast, setToast] = useState<string | null>(null);
  const download = useFileDownload(bandId, setToast);
  const items = songMediaSections(media.data).flat;
  const entries = openableSongFiles(files.data ?? []).map(toEntry);

  const found = items.findIndex((i) => i.id === file.id);
  const mediaIndex =
    found >= 0 && !(file.fromLink && items[found]!.missing) ? found : -1;
  const fileIndex = entries.findIndex((e) => e.id === file.id);
  // Only both lists together can say that the linked file is on neither.
  const dead =
    !!file.id &&
    media.isSuccess &&
    !media.isFetching &&
    files.isSuccess &&
    !files.isFetching &&
    mediaIndex < 0 &&
    fileIndex < 0;
  const { close } = file;
  useEffect(() => {
    if (dead) close();
  }, [dead, close]);

  return (
    <>
      {mediaIndex >= 0 ? (
        <MediaViewer
          items={items}
          index={mediaIndex}
          songTitle={() => songTitle}
          onIndexChange={(i) => file.show(items[i]!.id)}
          onClose={close}
        />
      ) : fileIndex >= 0 ? (
        <FileViewer
          bandId={bandId}
          entries={entries}
          index={fileIndex}
          onIndexChange={(i) => file.show(entries[i]!.id)}
          onDownload={(e) => void download(e)}
          onClose={close}
        />
      ) : null}
      {toast
        ? createPortal(
            <Toast text={toast} onDismiss={() => setToast(null)} />,
            document.body,
          )
        : null}
    </>
  );
}
