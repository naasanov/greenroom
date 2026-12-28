import assert from "node:assert/strict";
import { test } from "node:test";
import { gigSlugId, parseGigId } from "./gig-path.js";
import { asciiSlug } from "./slug.js";

const id = "b5fcdc99-c84e-431f-8033-8af521d7db52";

test("gigSlugId prefixes the ascii slug of the title", () => {
  assert.equal(
    gigSlugId({ id, title: "Café: Déjà Vu / 2027 (live!)" }),
    `cafe-deja-vu-2027-live-${id}`,
  );
  assert.equal(parseGigId(`cafe-${id}`), id);
});

test("gigSlugId is just the id when no ascii letters or digits survive", () => {
  assert.equal(gigSlugId({ id, title: "日本語" }), id);
  assert.equal(gigSlugId({ id, title: "" }), id);
});

test("asciiSlug caps at 40 characters without a trailing hyphen", () => {
  const slug = asciiSlug(`${"a".repeat(39)} bbb`);
  assert.equal(slug, "a".repeat(39));
  assert.equal(asciiSlug("x".repeat(60)).length, 40);
});
