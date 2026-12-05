import assert from "node:assert/strict";
import { test } from "node:test";
import { isSafeRelativePath, parseStagingLink } from "./staging-link.js";

const group = (_name: string, fn: () => void) => fn();

const section = (inner: string) =>
  `text\n<!-- greenroom-staging-link v1 -->\n${inner}\n<!-- /greenroom-staging-link -->\nmore`;

group("isSafeRelativePath", () => {
  test("accepts relative paths", () => {
    assert.equal(isSafeRelativePath("/songs/1?file=2"), true);
    assert.equal(isSafeRelativePath("/"), true);
  });
  test("rejects absolute, protocol-relative and odd paths", () => {
    for (const p of [
      "https://evil.example",
      "//evil.com",
      "/\\evil.com",
      "javascript:alert(1)",
      "data:text/html,x",
      "/a b",
      "/a\tb",
      "/a\u0000b",
      "songs/1",
      "",
      `/${"a".repeat(500)}`,
    ]) {
      assert.equal(isSafeRelativePath(p), false, p);
    }
  });
});

group("parseStagingLink", () => {
  test("reads a markdown link target", () => {
    assert.equal(
      parseStagingLink(section("[Open on staging](/songs/a?file=b)")),
      "/songs/a?file=b",
    );
  });
  test("reads a bare path", () => {
    assert.equal(parseStagingLink(section("  /songs/a  ")), "/songs/a");
  });
  test("takes the first link", () => {
    assert.equal(parseStagingLink(section("[a](/one) [b](/two)")), "/one");
  });
  test("drops unsafe targets", () => {
    for (const t of [
      "[x](https://evil.example)",
      "[x](//evil.example)",
      "[x](/\\evil.example)",
      "[x](javascript:alert(1))",
      "[x](data:text/html,x)",
      "[x](/a b)",
    ]) {
      assert.equal(parseStagingLink(section(t)), null, t);
    }
  });
  test("needs both markers", () => {
    assert.equal(
      parseStagingLink(
        "<!-- greenroom-staging-link v1 -->\n[x](/songs/a)\nno end",
      ),
      null,
    );
    assert.equal(parseStagingLink(null), null);
    assert.equal(parseStagingLink("[x](/songs/a)"), null);
  });
});
