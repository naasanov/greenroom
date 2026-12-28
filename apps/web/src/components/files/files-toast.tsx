"use client";

import { Toast as BaseToast } from "@/components/ui/toast";

export function Toast({
  text,
  onDismiss,
}: {
  text: string;
  onDismiss: () => void;
}) {
  return (
    <BaseToast
      testId="files-toast"
      resetKey={text}
      onDismiss={onDismiss}
      dismissOnClick
      className="bottom-[calc(var(--tabbar-h)+env(safe-area-inset-bottom)+5rem)] bg-foreground text-background"
    >
      <span className="[overflow-wrap:anywhere]">{text}</span>
    </BaseToast>
  );
}
