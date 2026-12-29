"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import type {
  MusicProvider,
  PresetInstrumentKey,
  User,
} from "@greenroom/shared";
import { FormField } from "@/components/app/form-field";
import { InstrumentPicker } from "@/components/app/instrument-picker";
import { findInstrument } from "@/components/app/instruments";
import { MusicProviderChoice } from "@/components/app/music-provider-choice";
import { AuthLayout, Brand } from "@/components/onboarding/auth-layout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useMe, useSaveProfile } from "@/lib/queries";
import { useSetMusicProvider } from "@/lib/queries/music-provider";
import { connectSpotify, useSpotifyStatus } from "@/lib/queries/spotify";
import { connectYoutube, useYoutubeStatus } from "@/lib/queries/youtube";
import { safeRedirectTo, signInUrl } from "@/lib/redirect";
import { setWelcomePending } from "@/lib/welcome-pending";

const profileSchema = z.object({
  displayName: z.string().trim().min(1).max(100),
});

/** Optional Spotify connect prompt; the choice is saved first so it survives the login redirect. */
function SpotifyConnectPrompt({ returnTo }: { returnTo: string }) {
  const status = useSpotifyStatus();
  const setProvider = useSetMusicProvider();
  const failed = useSearchParams().get("spotify") === "error";
  if (!status.data) return null;
  return (
    <div
      data-testid="welcome-spotify-connect"
      className="flex flex-col gap-2 rounded-2xl bg-muted p-3"
    >
      {status.data.connected ? (
        <p role="status" className="text-sm">
          Spotify connected.
        </p>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            Optional: connect Spotify to import playlists and export setlists.
          </p>
          <Button
            type="button"
            variant="outline"
            className="self-start"
            disabled={setProvider.isPending}
            onClick={() =>
              setProvider.mutate("spotify", {
                onSuccess: () => connectSpotify(returnTo),
              })
            }
          >
            Connect Spotify
          </Button>
          {failed ? (
            <p role="alert" className="text-sm text-destructive">
              Couldn&apos;t connect Spotify. You can try again in settings.
            </p>
          ) : null}
        </>
      )}
    </div>
  );
}

/** Optional YouTube connect prompt for YouTube Music; the choice is saved first, like Spotify's. */
function YoutubeConnectPrompt({ returnTo }: { returnTo: string }) {
  const status = useYoutubeStatus();
  const setProvider = useSetMusicProvider();
  const failed = useSearchParams().get("youtube") === "error";
  if (!status.data) return null;
  return (
    <div
      data-testid="welcome-youtube-connect"
      className="flex flex-col gap-2 rounded-2xl bg-muted p-3"
    >
      {status.data.connected ? (
        <p role="status" className="text-sm">
          YouTube connected.
        </p>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            Optional: connect YouTube to save setlists as playlists.
          </p>
          <Button
            type="button"
            variant="outline"
            className="self-start"
            disabled={setProvider.isPending}
            onClick={() =>
              setProvider.mutate("youtube-music", {
                onSuccess: () => connectYoutube(returnTo),
              })
            }
          >
            Connect YouTube
          </Button>
          {failed ? (
            <p role="alert" className="text-sm text-destructive">
              Couldn&apos;t connect YouTube. You can try again in settings.
            </p>
          ) : null}
        </>
      )}
    </div>
  );
}

function ProfileForm({
  user,
  returnTo,
  onDone,
}: {
  user: User;
  returnTo: string;
  onDone: () => void;
}) {
  const [instruments, setInstruments] = useState<string[]>([]);
  const [provider, setProvider] = useState<MusicProvider | null>(
    user.musicProvider,
  );
  const save = useSaveProfile();
  const form = useForm({
    resolver: zodResolver(profileSchema),
    defaultValues: { displayName: user.displayName },
  });

  const submit = form.handleSubmit((v) =>
    save.mutate(
      {
        profile: {
          displayName: v.displayName,
          ...(provider ? { musicProvider: provider } : {}),
        },
        instruments: {
          presets: instruments.filter((i) =>
            findInstrument(i),
          ) as PresetInstrumentKey[],
          custom: instruments.filter((i) => !findInstrument(i)),
        },
      },
      { onSuccess: onDone },
    ),
  );

  return (
    <form noValidate className="flex flex-col gap-6" onSubmit={submit}>
      <div className="flex flex-col gap-6">
        <FormField label="Your name" htmlFor="displayName">
          <Input
            id="displayName"
            autoComplete="name"
            aria-invalid={!!form.formState.errors.displayName}
            {...form.register("displayName")}
          />
          {form.formState.errors.displayName ? (
            <p role="alert" className="text-sm text-destructive">
              Enter the name your bandmates know you by.
            </p>
          ) : null}
        </FormField>
      </div>

      <div className="flex flex-col gap-2">
        <p className="text-sm font-medium">What do you play?</p>
        <InstrumentPicker value={instruments} onChange={setInstruments} />
      </div>

      <div className="flex flex-col gap-2" data-testid="welcome-music-provider">
        <p className="text-sm font-medium">Where do you listen to music?</p>
        <p className="text-xs text-muted-foreground">
          Optional. Song links open in this app.
        </p>
        <MusicProviderChoice
          idPrefix="welcome-provider"
          value={provider}
          onChange={setProvider}
        />
        {provider === "spotify" ? (
          <SpotifyConnectPrompt returnTo={returnTo} />
        ) : null}
        {provider === "youtube-music" ? (
          <YoutubeConnectPrompt returnTo={returnTo} />
        ) : null}
      </div>

      {save.isError ? (
        <p role="alert" className="text-sm text-destructive">
          We could not save your profile. Please try again.
        </p>
      ) : null}
      <Button type="submit" size="lg" disabled={save.isPending}>
        {save.isPending ? "Saving..." : "Continue"}
      </Button>
    </form>
  );
}

export function WelcomeView() {
  const router = useRouter();
  const dest = safeRedirectTo(useSearchParams().get("redirectTo"));
  const me = useMe();

  useEffect(() => {
    if (me.isSuccess && !me.data) router.replace(signInUrl("/welcome"));
  }, [me.isSuccess, me.data, router]);

  return (
    <AuthLayout className="max-w-lg">
      <Brand className="justify-center" />
      <div className="flex flex-col gap-1.5 text-center">
        <h1 className="text-2xl font-semibold tracking-tight">
          Welcome to Greenroom
        </h1>
        <p className="text-sm text-muted-foreground">
          Tell your bandmates who you are and what you play.
        </p>
      </div>
      <div className="rounded-3xl border bg-card p-5 shadow-soft">
        {me.data ? (
          <ProfileForm
            user={me.data}
            returnTo={`/welcome?${new URLSearchParams({ redirectTo: dest })}`}
            onDone={() => {
              setWelcomePending(false);
              router.replace(dest);
            }}
          />
        ) : (
          <p
            role="status"
            className="py-8 text-center text-sm text-muted-foreground"
          >
            Loading...
          </p>
        )}
      </div>
    </AuthLayout>
  );
}
