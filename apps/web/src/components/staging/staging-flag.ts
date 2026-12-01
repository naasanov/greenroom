/** True only in builds made with NEXT_PUBLIC_STAGING=1 (inlined at build time). */
export const STAGING_ENABLED = process.env.NEXT_PUBLIC_STAGING === "1";

/** Short web build SHA, or "dev" when the build did not stamp one. */
export const BUILD_SHA = (process.env.NEXT_PUBLIC_BUILD_SHA || "dev").slice(
  0,
  7,
);
