"use client";

import { MUSIC_PROVIDERS, MUSIC_PROVIDER_LABELS } from "@greenroom/shared";
import type { MusicProvider } from "@greenroom/shared";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";

const NONE = "none";

/**
 * Radio list of the music apps. `allowClear` adds a "Ask me when I open a
 * song" row that stores null; without it the value stays unset until picked.
 */
export function MusicProviderChoice({
  value,
  onChange,
  allowClear = false,
  idPrefix,
  disabled = false,
}: {
  value: MusicProvider | null;
  onChange: (value: MusicProvider | null) => void;
  allowClear?: boolean;
  idPrefix: string;
  disabled?: boolean;
}) {
  const options = [
    ...MUSIC_PROVIDERS.map((p) => ({
      value: p,
      label: MUSIC_PROVIDER_LABELS[p],
    })),
    ...(allowClear
      ? [{ value: NONE, label: "Ask me when I open a song" }]
      : []),
  ];
  return (
    <RadioGroup
      aria-label="Where do you listen to music?"
      value={value ?? (allowClear ? NONE : "")}
      disabled={disabled}
      onValueChange={(v) => onChange(v === NONE ? null : (v as MusicProvider))}
    >
      {options.map((o) => (
        <div key={o.value} className="flex items-center gap-3">
          <RadioGroupItem value={o.value} id={`${idPrefix}-${o.value}`} />
          <Label htmlFor={`${idPrefix}-${o.value}`} className="text-sm">
            {o.label}
          </Label>
        </div>
      ))}
    </RadioGroup>
  );
}
