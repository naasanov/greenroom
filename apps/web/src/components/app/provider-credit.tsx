import { cn } from "@/lib/utils";

const newTab = { target: "_blank", rel: "noopener noreferrer" } as const;

/** A row's drag and select handlers must not see a press on a credit link. */
const keepPress = {
  onClick: (e: React.MouseEvent) => e.stopPropagation(),
  onMouseDown: (e: React.MouseEvent) => e.stopPropagation(),
  onPointerDown: (e: React.PointerEvent) => e.stopPropagation(),
};

/** Official brand files from public/brands: one for light surfaces, one for dark. */
function BrandImage({
  light,
  dark,
  className,
}: {
  light: string;
  dark: string;
  className: string;
}) {
  return (
    <>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={`/brands/${light}.svg`}
        alt=""
        className={cn(className, "dark:hidden")}
      />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={`/brands/${dark}.svg`}
        alt=""
        className={cn(className, "hidden dark:block")}
      />
    </>
  );
}

/**
 * Spotify's mark linking back to the content. The icon (at least 21px) is for
 * rows; the full logo (at least 70px wide) is for a single song.
 */
export function SpotifyCredit({
  href,
  variant = "icon",
}: {
  href: string;
  variant?: "icon" | "logo";
}) {
  return (
    <a
      href={href}
      {...newTab}
      {...keepPress}
      aria-label="Listen on Spotify"
      title="Listen on Spotify"
      data-testid="spotify-credit"
      className={cn(
        "flex shrink-0 items-center justify-center rounded-lg outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
        variant === "icon" ? "size-8" : "h-11 self-start px-3",
      )}
    >
      {variant === "icon" ? (
        <BrandImage
          light="spotify-icon-black"
          dark="spotify-icon-white"
          className="w-[23px]"
        />
      ) : (
        <BrandImage
          light="spotify-logo-black"
          dark="spotify-logo-white"
          className="w-[84px]"
        />
      )}
    </a>
  );
}

/** Names YouTube as the source and links to the video. */
export function YoutubeCredit({
  href,
  variant = "icon",
}: {
  href: string;
  variant?: "icon" | "logo";
}) {
  return (
    <a
      href={href}
      {...newTab}
      {...keepPress}
      translate="no"
      data-testid="youtube-credit"
      className={cn(
        "flex h-8 shrink-0 items-center rounded-lg px-1 text-xs font-medium text-muted-foreground underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50",
        variant === "logo" && "self-start px-3",
      )}
    >
      YouTube
    </a>
  );
}

/**
 * The Google Maps logo, shown with venue details that come from Places. Google
 * asks for 16 to 19px of height and clear space around it.
 */
export function GoogleMapsCredit({ className }: { className?: string }) {
  return (
    <span
      role="img"
      aria-label="Google Maps"
      data-testid="google-maps-credit"
      className={cn("flex shrink-0 px-2.5 pt-2.5 pb-1.5", className)}
    >
      <BrandImage
        light="google-maps-gray"
        dark="google-maps-white"
        className="h-[17px] w-auto"
      />
    </span>
  );
}
