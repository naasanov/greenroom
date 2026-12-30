import js from "@eslint/js";
import tseslint from "typescript-eslint";
import noNonretryingReads from "./eslint-rules/no-nonretrying-reads.mjs";

const e2e = { rules: { "no-nonretrying-reads": noNonretryingReads } };

// Specs that still assert awaited reads once. Remove a file from this list
// as its reads move to expect.poll or a web-first assertion.
const nonretryingReadsDebt = [
  "tests/agenda-timeline.spec.ts",
  "tests/api-agent-access.spec.ts",
  "tests/api-audio-markers.spec.ts",
  "tests/api-calendar-invite-replies.spec.ts",
  "tests/api-calendar-invites-prefs.spec.ts",
  "tests/api-events.spec.ts",
  "tests/api-files-transfer.spec.ts",
  "tests/api-files-uploads.spec.ts",
  "tests/api-files.spec.ts",
  "tests/api-folder-song-links.spec.ts",
  "tests/api-heic.spec.ts",
  "tests/api-lineups.spec.ts",
  "tests/api-roster-claim.spec.ts",
  "tests/api-song-link-cache.spec.ts",
  "tests/api-songs.spec.ts",
  "tests/api-staging-feedback.spec.ts",
  "tests/api-upload-links.spec.ts",
  "tests/audio-player.spec.ts",
  "tests/files-breadcrumbs.spec.ts",
  "tests/files-drive-songs.spec.ts",
  "tests/library-chords.spec.ts",
  "tests/library-drive-link-suggestion.spec.ts",
  "tests/lineup.spec.ts",
  "tests/media-upload.spec.ts",
  "tests/roster-members.spec.ts",
  "tests/setlist-mobile-polish.spec.ts",
  "tests/settings-profile.spec.ts",
  "tests/welcome-music-provider.spec.ts",
];

export default tseslint.config(
  { ignores: ["test-results/**", "playwright-report/**"] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["tests/**/*.ts", "src/**/*.ts"],
    plugins: { e2e },
    rules: { "e2e/no-nonretrying-reads": "error" },
  },
  {
    files: nonretryingReadsDebt,
    rules: { "e2e/no-nonretrying-reads": "warn" },
  },
);
