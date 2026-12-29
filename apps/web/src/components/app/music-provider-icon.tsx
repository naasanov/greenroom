import { Headphones } from "lucide-react";
import type { MusicProvider } from "@greenroom/shared";
import { cn } from "@/lib/utils";

/**
 * The provider's mark as inline SVG (no remote favicon), or a neutral
 * headphones icon when no provider is chosen.
 */
export function MusicProviderIcon({
  provider,
  className,
}: {
  provider: MusicProvider | null;
  className?: string;
}) {
  const size = cn("size-4 shrink-0", className);
  if (!provider) return <Headphones className={size} aria-hidden="true" />;
  return (
    <svg
      viewBox="0 0 24 24"
      className={size}
      aria-hidden="true"
      data-provider-icon={provider}
    >
      {provider === "spotify" ? (
        <>
          <circle cx="12" cy="12" r="12" fill="#1DB954" />
          <g fill="none" stroke="#000" strokeLinecap="round">
            <path d="M5.6 8.4c4.2-1.2 8.8-.8 12.6 1.4" strokeWidth="2" />
            <path d="M6.4 12.1c3.6-1 7.4-.7 10.6 1.2" strokeWidth="1.7" />
            <path d="M7.2 15.4c3-.8 5.9-.5 8.6 1" strokeWidth="1.4" />
          </g>
        </>
      ) : provider === "youtube-music" ? (
        <>
          <circle cx="12" cy="12" r="12" fill="#FF0000" />
          <circle
            cx="12"
            cy="12"
            r="6.2"
            fill="none"
            stroke="#fff"
            strokeWidth="1.3"
          />
          <path d="M10.2 8.9v6.2l5-3.1z" fill="#fff" />
        </>
      ) : (
        <>
          <rect width="24" height="24" rx="5.5" fill="#FA243C" />
          <path
            fill="#fff"
            d="M16.6 5.2v9.6a2.4 2.4 0 1 1-1.3-2.1V8.8l-5.6 1.2v6.1a2.4 2.4 0 1 1-1.3-2.1V7.2z"
          />
        </>
      )}
    </svg>
  );
}
