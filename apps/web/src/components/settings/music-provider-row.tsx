"use client";

import type { User } from "@greenroom/shared";
import { MusicProviderChoice } from "@/components/app/music-provider-choice";
import { SavedNote } from "@/components/settings/section-card";
import { useSetMusicProvider } from "@/lib/queries/music-provider";

/** The music app that song buttons open; saves as soon as it changes. */
export function MusicProviderRow({ user }: { user: User }) {
  const save = useSetMusicProvider();
  return (
    <div className="flex flex-col gap-2" data-testid="settings-music-provider">
      <p className="text-sm font-medium">Where do you listen to music?</p>
      <MusicProviderChoice
        idPrefix="settings-provider"
        allowClear
        value={user.musicProvider}
        disabled={save.isPending}
        onChange={(v) => save.mutate(v)}
      />
      {save.isError ? (
        <p role="alert" className="text-sm text-destructive">
          We could not save your choice. Please try again.
        </p>
      ) : (
        <SavedNote show={save.isSuccess} />
      )}
    </div>
  );
}
