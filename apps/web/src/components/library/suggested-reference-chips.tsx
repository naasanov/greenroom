"use client";

import { Plus } from "lucide-react";
import { UG_HOST_LIST, isUltimateGuitarUrl } from "@greenroom/shared";
import { cn } from "cn";
import { Favicon } from "@/components/app/link-list";
import { Button } from "@/components/ui/button";
import { useChordsIndex, useChordsSuggestion } from "@/lib/queries/chords";
import { useReferenceTags, useSuggestedReferences } from "@/lib/queries/songs";
import { orderChipsByUsage, rankSuggestions } from "./song-utils";
import {
  CHIP_FADE_IN,
  SuggestionChipRow,
  type SuggestionChipItem,
} from "./suggestion-chip-row";
import { useDebounced } from "./use-debounced";

/**
 * One chip per suggested reference, capped at two rows behind a dots chip.
 * Tapping a chip hands its label and link to `onAdd`; `disabled` greys every chip out.
 */
export function SuggestedReferenceChips({
  bandId,
  sourceUrl,
  title,
  artist,
  rows,
  onAdd,
  disabled = false,
}: {
  bandId: string;
  sourceUrl: string | null;
  /** The song's title and artist, for the Ultimate Guitar chords suggestion. */
  title?: string;
  artist?: string | null;
  rows: { label: string; value: string }[];
  onAdd: (label: string, value: string) => void;
  disabled?: boolean;
}) {
  const found = useSuggestedReferences(bandId, sourceUrl);
  const tags = useReferenceTags(bandId);
  const chords = useChordsOffer(bandId, title ?? "", artist, rows);
  // Wait for the band's tags so the order settles once and stays put.
  const loading = !!sourceUrl && (found.isPending || tags.isPending);
  const tagCounts = tags.data ?? [];
  const ranked =
    found.data && !tags.isPending
      ? rankSuggestions(found.data.suggestions, rows, tagCounts)
      : [];
  const items: (SuggestionChipItem & { label: string })[] = ranked.map(
    (chip) => ({
      key: chip.key,
      label: chip.label,
      node: (
        <Button
          type="button"
          variant="outline"
          data-testid="suggestion-chip"
          data-key={chip.key}
          disabled={disabled}
          onClick={() => onAdd(chip.label, chip.value)}
          className={cn("border-dashed", CHIP_FADE_IN)}
        >
          <Plus />
          <Favicon host={hostOf(chip.value)} compact />
          {chip.label}
        </Button>
      ),
    }),
  );
  if (chords && !tags.isPending) {
    items.push({
      key: "ultimate-guitar",
      label: "Ultimate Guitar",
      node: <ChordsChip offer={chords} onAdd={onAdd} disabled={disabled} />,
    });
  }
  return (
    <SuggestionChipRow
      items={orderChipsByUsage(items, tagCounts)}
      loading={loading}
    />
  );
}

interface ChordsOffer {
  match: { url: string };
}

/** The best Ultimate Guitar match for the song, or null when none should be offered. */
function useChordsOffer(
  bandId: string,
  title: string,
  artist: string | null | undefined,
  rows: { label: string; value: string }[],
): ChordsOffer | null {
  const index = useChordsIndex(bandId);
  const canImport = index.data?.canImport === true;
  const hasUg = rows.some((r) => isUltimateGuitarUrl(r.value));
  // Lookups wait for a settled title of 3+ characters so partial typing stays quiet.
  const settledTitle = useDebounced(title.trim(), 800);
  const settledArtist = useDebounced(artist ?? null, 800);
  const lookup = useChordsSuggestion(
    bandId,
    settledTitle,
    settledArtist,
    canImport && !hasUg && settledTitle.length >= 3,
  );
  const match = lookup.data?.match;
  if (!canImport || hasUg || !match) return null;
  return { match };
}

/** The "Ultimate Guitar" chip, which adds the best match as a reference. */
function ChordsChip({
  offer,
  onAdd,
  disabled,
}: {
  offer: ChordsOffer;
  onAdd: (label: string, value: string) => void;
  disabled: boolean;
}) {
  return (
    <Button
      type="button"
      variant="outline"
      data-testid="reference-chip-ultimate-guitar"
      disabled={disabled}
      onClick={() => onAdd("Ultimate Guitar", offer.match.url)}
      className={cn("border-dashed", CHIP_FADE_IN)}
    >
      <Plus />
      <Favicon host={UG_HOST_LIST[0]} compact />
      Ultimate Guitar
    </Button>
  );
}

function hostOf(value: string): string | null {
  try {
    return new URL(value).hostname;
  } catch {
    return null;
  }
}
