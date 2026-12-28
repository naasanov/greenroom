"use client";

import { Loader2, Music } from "lucide-react";
import Link from "next/link";
import { EmptyState } from "@/components/app/empty-state";
import { Button } from "@/components/ui/button";

/** Full-page notice for the fullscreen chords pages, with a way back to the library. */
export function ChordsMessage({
  title,
  description,
}: {
  title: string;
  description: string;
}) {
  return (
    <EmptyState
      className="py-24"
      icon={Music}
      title={title}
      description={description}
      action={
        <Button asChild variant="secondary">
          <Link href="/library">Back to Music Library</Link>
        </Button>
      }
    />
  );
}

export function ChordsPending() {
  return (
    <div className="flex justify-center py-24">
      <Loader2
        aria-label="Loading"
        className="size-6 animate-spin text-muted-foreground"
      />
    </div>
  );
}
