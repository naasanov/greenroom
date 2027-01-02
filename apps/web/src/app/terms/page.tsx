import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Terms of Use",
  description: "The terms for using Greenroom.",
};

const linkClass = "underline underline-offset-4 hover:text-foreground";

export default function TermsPage() {
  return (
    <main className="mx-auto w-full max-w-2xl px-4 py-8 sm:py-12">
      <Link
        href="/"
        className="text-sm text-muted-foreground underline-offset-4 hover:underline"
      >
        &larr; Back to Greenroom
      </Link>
      <h1 className="mt-6 text-3xl font-semibold tracking-tight">
        Terms of Use
      </h1>
      <p className="mt-2 text-sm text-muted-foreground">
        Last updated January 2, 2027
      </p>

      <div className="mt-8 space-y-8 leading-relaxed text-foreground/90 [&_h2]:mb-2 [&_h2]:text-xl [&_h2]:font-semibold [&_h2]:text-foreground [&_p+p]:mt-3">
        <section>
          <h2>Using Greenroom</h2>
          <p>
            Greenroom is a home base for a small band. By using it you agree to
            these terms. The{" "}
            <Link href="/privacy" className={linkClass}>
              Privacy Policy
            </Link>{" "}
            describes what Greenroom does with your data.
          </p>
        </section>

        <section>
          <h2>YouTube</h2>
          <p>
            Greenroom uses YouTube API Services to look up videos and to save
            playlists. By using Greenroom you agree to be bound by the{" "}
            <a href="https://www.youtube.com/t/terms" className={linkClass}>
              YouTube Terms of Service
            </a>
            .
          </p>
        </section>

        <section>
          <h2>Google Maps</h2>
          <p>
            Venue search includes Google Maps features and content. Using them
            is subject to the current{" "}
            <a
              href="https://maps.google.com/help/terms_maps/"
              className={linkClass}
            >
              Google Maps End User Additional Terms of Service
            </a>{" "}
            and{" "}
            <a href="https://policies.google.com/privacy" className={linkClass}>
              Google Privacy Policy
            </a>
            .
          </p>
        </section>

        <section>
          <h2>Contact</h2>
          <p>
            <a href="mailto:nicolas.a.asanov@gmail.com" className={linkClass}>
              nicolas.a.asanov@gmail.com
            </a>
          </p>
        </section>
      </div>
    </main>
  );
}
