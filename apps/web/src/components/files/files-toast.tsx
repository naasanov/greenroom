"use client";

import { useEffect } from "react";

export function Toast({
  text,
  onDismiss,
}: {
  text: string;
  onDismiss: () => void;
}) {
  useEffect(() => {
    const t = setTimeout(onDismiss, 5000);
    return () => clearTimeout(t);
  }, [text, onDismiss]);
  return (
    <div
      role="status"
      data-testid="files-toast"
      onClick={onDismiss}
      className="fixed inset-x-4 bottom-[calc(var(--tabbar-h)+env(safe-area-inset-bottom)+5rem)] z-[60] mx-auto w-fit max-w-sm rounded-2xl [overflow-wrap:anywhere] bg-foreground px-4 py-3 text-sm text-background shadow-lift md:bottom-6"
    >
      {text}
    </div>
  );
}
