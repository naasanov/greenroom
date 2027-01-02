"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Music2 } from "lucide-react";
import { useEffect, type ReactNode } from "react";
import { useForm, useWatch } from "react-hook-form";
import { z } from "zod";
import { FormField } from "@/components/app/form-field";
import { Thumbnail } from "@/components/app/list-card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { SONG_ART_RADIUS } from "./song-credit";
import { SongLinkEditor } from "./song-link-editor";
import { SuggestedReferenceChips } from "./suggested-reference-chips";
import {
  hasInvalidMagicRow,
  parseDuration,
  sourceUrlOf,
  type SongFormValues,
} from "./song-utils";

const formSchema = z.object({
  title: z.string().trim().min(1, "Title is required").max(300),
  artist: z.string().max(300),
  duration: z
    .string()
    .refine((v) => parseDuration(v) !== undefined, "Use m:ss, like 3:45"),
  notes: z.string().max(10_000),
  references: z
    .array(z.object({ id: z.string(), label: z.string(), value: z.string() }))
    .refine((rows) => !hasInvalidMagicRow(rows), "Fix the reference links"),
});

/**
 * Title, artist, duration, reference rows and notes. Shared by the add sheet
 * and in-place editing; the caller owns saving.
 */
export function SongForm({
  formId,
  bandId,
  songId,
  defaults,
  art,
  credit,
  notice,
  onSubmit,
  onDirtyChange,
  children,
}: {
  formId: string;
  bandId: string;
  /** Set when editing an existing song, so Drive links can be linked to it. */
  songId?: string;
  defaults: SongFormValues;
  art?: string | null;
  /** Names where the art and prefilled details come from. */
  credit?: ReactNode;
  notice?: ReactNode;
  onSubmit: (values: SongFormValues) => void;
  onDirtyChange: (dirty: boolean) => void;
  children?: ReactNode;
}) {
  const form = useForm<SongFormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: defaults,
  });
  const { errors, isDirty } = form.formState;
  useEffect(() => onDirtyChange(isDirty), [isDirty, onDirtyChange]);

  const references = useWatch({ control: form.control, name: "references" });
  const [title, artist] = useWatch({
    control: form.control,
    name: ["title", "artist"],
  });

  return (
    <form
      id={formId}
      noValidate
      className="flex flex-col gap-5"
      onSubmit={form.handleSubmit(onSubmit)}
    >
      {notice}
      <div className="flex items-start gap-3">
        <Thumbnail
          src={art}
          seed={defaults.title || "song"}
          className={`size-16 ${SONG_ART_RADIUS}`}
          icon={<Music2 className="size-7 opacity-70" />}
        />
        <FormField label="Title" htmlFor={`${formId}-title`} className="flex-1">
          <Input
            id={`${formId}-title`}
            autoComplete="off"
            aria-invalid={!!errors.title}
            {...form.register("title")}
          />
          {errors.title ? (
            <p role="alert" className="text-sm text-destructive">
              {errors.title.message}
            </p>
          ) : null}
        </FormField>
      </div>
      {credit}
      <FormField label="Artist" htmlFor={`${formId}-artist`}>
        <Input
          id={`${formId}-artist`}
          autoComplete="off"
          {...form.register("artist")}
        />
      </FormField>
      <FormField label="Duration" htmlFor={`${formId}-duration`}>
        <Input
          id={`${formId}-duration`}
          placeholder="3:45"
          inputMode="numeric"
          autoComplete="off"
          aria-invalid={!!errors.duration}
          {...form.register("duration")}
        />
        {errors.duration ? (
          <p role="alert" className="text-sm text-destructive">
            {errors.duration.message}
          </p>
        ) : null}
      </FormField>
      <div className="flex flex-col gap-1.5">
        <span className="text-sm font-medium">Reference</span>
        <SongLinkEditor
          songId={songId}
          rows={references}
          onChange={(rows) =>
            form.setValue("references", rows, { shouldDirty: true })
          }
          extra={
            <SuggestedReferenceChips
              bandId={bandId}
              sourceUrl={sourceUrlOf(defaults.references)}
              title={title}
              artist={artist}
              rows={references}
              onAdd={(label, value) =>
                form.setValue(
                  "references",
                  [
                    ...references,
                    { id: `row-${crypto.randomUUID()}`, label, value },
                  ],
                  { shouldDirty: true },
                )
              }
            />
          }
        />
      </div>
      <FormField label="Notes" htmlFor={`${formId}-notes`}>
        <Textarea
          id={`${formId}-notes`}
          placeholder="Capo on 2, count in 4 bars..."
          {...form.register("notes")}
        />
      </FormField>
      {children}
    </form>
  );
}
