"use client";

import {
  keepPreviousData,
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useMemo } from "react";
import { z } from "zod";
import {
  gigLinkSchema,
  practiceLinkSchema,
  type CalendarEvent,
  type CreateGig,
  type CreatePractice,
  type EditScope,
  type Gig,
  type PracticeEditResult,
  type PracticeOccurrence,
  type PracticeSeries,
  type PracticeSetlistResult,
  type RsvpStatus,
  type UpdateGig,
  type UpdatePractice,
} from "@greenroom/shared";
import { api } from "@/lib/api";
import { keys } from "@/lib/queries";

/** Passes an already-typed server response through without runtime parsing. */
const typed = <T>() => z.custom<T>();

export interface PlacePrediction {
  placeId: string;
  description: string;
}

export interface PlaceDetails {
  placeId: string;
  name: string;
  address: string;
  lat: number;
  lng: number;
  photoUrls: string[];
}

export const eventKeys = {
  all: (bandId: string) => ["bands", bandId, "events"] as const,
  range: (bandId: string, from: string, to: string) =>
    ["bands", bandId, "events", from, to] as const,
  series: (bandId: string, seriesId: string) =>
    ["bands", bandId, "practice-series", seriesId] as const,
  places: (bandId: string, q: string) =>
    ["bands", bandId, "places", q] as const,
};

const fetchEvents = (bandId: string, range: { from: string; to: string }) =>
  api(
    `/bands/${bandId}/events?from=${encodeURIComponent(range.from)}&to=${encodeURIComponent(range.to)}&includeCancelled=true`,
    { schema: typed<CalendarEvent[]>() },
  );

/** Events (gigs plus expanded practice occurrences) between two instants. */
export function useEvents(
  bandId: string | undefined,
  range: { from: string; to: string } | null,
) {
  return useQuery({
    queryKey: eventKeys.range(bandId ?? "", range?.from ?? "", range?.to ?? ""),
    queryFn: () => fetchEvents(bandId!, range!),
    enabled: !!bandId && !!range,
    placeholderData: keepPreviousData,
  });
}

/** Several event ranges at once (the agenda's chunks), sharing the calendar's cache keys. */
export function useEventRanges(
  bandId: string | undefined,
  ranges: readonly { from: string; to: string }[],
) {
  return useQueries({
    queries: ranges.map((range) => ({
      queryKey: eventKeys.range(bandId ?? "", range.from, range.to),
      queryFn: () => fetchEvents(bandId!, range),
      enabled: !!bandId,
    })),
    combine: (results) =>
      results.map((r) => ({
        events: r.data,
        pending: r.isPending,
        failed: r.isError,
      })),
  });
}

export function usePracticeSeries(
  bandId: string | undefined,
  seriesId: string,
  enabled = true,
) {
  return useQuery({
    queryKey: eventKeys.series(bandId ?? "", seriesId),
    queryFn: () =>
      api(`/bands/${bandId}/practices/${seriesId}`, {
        schema: typed<PracticeSeries>(),
      }),
    enabled: !!bandId && enabled,
  });
}

export function usePlaceSuggestions(bandId: string | undefined, q: string) {
  const query = q.trim();
  return useQuery({
    queryKey: eventKeys.places(bandId ?? "", query),
    queryFn: () =>
      api(
        `/bands/${bandId}/places/autocomplete?q=${encodeURIComponent(query)}`,
        { schema: typed<PlacePrediction[]>() },
      ),
    enabled: !!bandId && query.length >= 2,
    staleTime: 60_000,
    placeholderData: keepPreviousData,
  });
}

export const fetchPlace = (bandId: string, placeId: string) =>
  api(`/bands/${bandId}/places/${encodeURIComponent(placeId)}`, {
    schema: typed<PlaceDetails>(),
  });

export function useCreateGig(bandId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateGig) =>
      api(`/bands/${bandId}/gigs`, {
        method: "POST",
        body,
        schema: typed<Gig>(),
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: eventKeys.all(bandId) }),
  });
}

export function useUpdateGig(bandId: string, gigId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: UpdateGig) =>
      api(`/bands/${bandId}/gigs/${gigId}`, {
        method: "PATCH",
        body,
        schema: typed<Gig>(),
      }),
    onSuccess: (gig) => {
      qc.setQueryData(keys.gig(bandId, gigId), gig);
      // Linked setlists show the gig's title and date.
      void qc.invalidateQueries({ queryKey: ["bands", bandId, "setlists"] });
      void qc.invalidateQueries({ queryKey: eventKeys.all(bandId) });
    },
  });
}

export function useDeleteGig(bandId: string, gigId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () =>
      api(`/bands/${bandId}/gigs/${gigId}`, { method: "DELETE" }),
    onSuccess: () => {
      qc.removeQueries({ queryKey: keys.gig(bandId, gigId) });
      // Setlists linked to the gig's are unlinked by the delete.
      void qc.invalidateQueries({ queryKey: ["bands", bandId, "setlists"] });
      return qc.invalidateQueries({ queryKey: eventKeys.all(bandId) });
    },
  });
}

export function useCreatePractice(bandId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: CreatePractice) =>
      api(`/bands/${bandId}/practices`, {
        method: "POST",
        body,
        schema: typed<PracticeSeries>(),
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: eventKeys.all(bandId) }),
  });
}

/** Starts a new practice series with a copy of an existing setlist from its first occurrence. */
export async function copySetlistToPractice(
  bandId: string,
  series: PracticeSeries,
  sourceSetlistId: string,
) {
  const key = new Date(series.dtstart)
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}Z$/, "Z");
  await api(
    `/bands/${bandId}/practices/${series.id}/occurrences/${key}/setlist`,
    {
      method: "POST",
      body: { scope: "this_and_following", sourceSetlistId },
    },
  );
}

export function useUpdatePractice(
  bandId: string,
  seriesId: string,
  occurrenceKey: string,
) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: UpdatePractice) =>
      api(
        `/bands/${bandId}/practices/${seriesId}/occurrences/${occurrenceKey}`,
        { method: "PATCH", body, schema: typed<PracticeEditResult>() },
      ),
    onSuccess: (result) => {
      qc.removeQueries({ queryKey: ["bands", bandId, "practices"] });
      qc.removeQueries({ queryKey: eventKeys.series(bandId, seriesId) });
      if (result.occurrence) {
        qc.setQueryData(
          keys.occurrence(
            bandId,
            result.series.id,
            result.occurrence.occurrenceKey,
          ),
          result.occurrence,
        );
      }
      return qc.invalidateQueries({ queryKey: eventKeys.all(bandId) });
    },
  });
}

export function useDeletePractice(
  bandId: string,
  seriesId: string,
  occurrenceKey: string,
) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (scope: EditScope) =>
      api(
        `/bands/${bandId}/practices/${seriesId}/occurrences/${occurrenceKey}?scope=${scope}`,
        { method: "DELETE" },
      ),
    onSuccess: () => {
      qc.removeQueries({ queryKey: ["bands", bandId, "practices"] });
      qc.removeQueries({ queryKey: eventKeys.series(bandId, seriesId) });
      return qc.invalidateQueries({ queryKey: eventKeys.all(bandId) });
    },
  });
}

export type SetlistConflictChoice = "replace" | "keep";

/**
 * Raw setlist assignment calls for one practice occurrence. Every call uses
 * scope `this_and_following`; `refresh` refetches occurrences and events so
 * other open views agree.
 */
export function usePracticeSetlistApi(
  bandId: string,
  seriesId: string,
  occurrenceKey: string,
) {
  const qc = useQueryClient();
  return useMemo(() => {
    const url = `/bands/${bandId}/practices/${seriesId}/occurrences/${occurrenceKey}/setlist`;
    const scope = "this_and_following";
    return {
      /** Creates a new setlist (a copy of the current one) starting at this occurrence. */
      fork: (onConflict: SetlistConflictChoice) =>
        api(url, {
          method: "POST",
          body: { scope, onConflict, copyCurrent: true },
          schema: typed<PracticeSetlistResult & { newSetlistId: string }>(),
        }),
      /** Re-assigns the occurrence's own setlist, dropping later custom ones. */
      replaceLater: (setlistId: string) =>
        api(url, {
          method: "PUT",
          body: { setlistId, scope, onConflict: "replace" },
        }),
      clear: (onConflict: SetlistConflictChoice) =>
        api(`${url}?scope=${scope}&onConflict=${onConflict}`, {
          method: "DELETE",
        }),
      refresh: () =>
        Promise.all([
          qc.invalidateQueries({ queryKey: ["bands", bandId, "practices"] }),
          qc.invalidateQueries({ queryKey: eventKeys.all(bandId) }),
        ]),
    };
  }, [qc, bandId, seriesId, occurrenceKey]);
}

/**
 * Sets a member's RSVP (the signed-in user's unless `userId` is given); the occurrence
 * cache updates before the server answers.
 */
export function useSetRsvp(
  bandId: string,
  seriesId: string,
  occurrenceKey: string,
  userId: string | undefined,
) {
  const qc = useQueryClient();
  const key = keys.occurrence(bandId, seriesId, occurrenceKey);
  return useMutation({
    mutationFn: ({
      status,
      scope,
      userId: target,
    }: {
      status: RsvpStatus;
      scope: EditScope;
      userId?: string;
    }) =>
      api(
        `/bands/${bandId}/practices/${seriesId}/occurrences/${occurrenceKey}/rsvp`,
        {
          method: "PUT",
          body: { status, scope, userId: target },
          schema: typed<PracticeOccurrence>(),
        },
      ),
    onMutate: async ({ status, userId: target = userId }) => {
      await qc.cancelQueries({ queryKey: key });
      const previous = qc.getQueryData<PracticeOccurrence>(key);
      qc.setQueryData<PracticeOccurrence>(key, (occ) =>
        occ
          ? {
              ...occ,
              myRsvp: target === userId ? status : occ.myRsvp,
              attendees: occ.attendees.map((a) =>
                a.userId === target ? { ...a, status } : a,
              ),
            }
          : occ,
      );
      return { previous };
    },
    onError: (_e, _s, ctx) => {
      if (ctx?.previous) qc.setQueryData(key, ctx.previous);
    },
    onSuccess: (occ) => qc.setQueryData(key, occ),
    onSettled: (_d, _e, vars) => {
      if (vars.scope === "this") return;
      void qc.invalidateQueries({ queryKey: ["bands", bandId, "practices"] });
      void qc.invalidateQueries({ queryKey: eventKeys.all(bandId) });
    },
  });
}

// ---- deep link resolution that can sit idle (no selection) ----

/** Like `useGigLink`, but disabled while `gigId` is null. */
export function useGigLinkFor(gigId: string | null) {
  return useQuery({
    queryKey: keys.link("gigs", gigId ?? ""),
    queryFn: () =>
      api(`/links/gigs/${encodeURIComponent(gigId!)}`, {
        schema: gigLinkSchema,
      }),
    enabled: !!gigId,
    retry: false,
  });
}

/** Like `usePracticeLink`, but disabled while `seriesId` is null. */
export function usePracticeLinkFor(
  seriesId: string | null,
  date: string | null,
) {
  return useQuery({
    queryKey: keys.link("practices", seriesId ?? "", date),
    queryFn: () =>
      api(
        `/links/practices/${encodeURIComponent(seriesId!)}${
          date ? `?date=${encodeURIComponent(date)}` : ""
        }`,
        { schema: practiceLinkSchema },
      ),
    enabled: !!seriesId,
    retry: false,
  });
}
