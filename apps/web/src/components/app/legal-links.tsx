import Link from "next/link";

const linkClass = "underline-offset-4 hover:text-foreground hover:underline";

/** Footer links to the terms and privacy pages. */
export function LegalLinks() {
  return (
    <nav
      aria-label="Legal"
      className="flex justify-center gap-4 text-xs text-muted-foreground"
    >
      <Link href="/terms" className={linkClass}>
        Terms
      </Link>
      <Link href="/privacy" className={linkClass}>
        Privacy
      </Link>
    </nav>
  );
}
