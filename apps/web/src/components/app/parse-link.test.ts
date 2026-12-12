import assert from "node:assert/strict";
import { test } from "node:test";
import { parseLink } from "./parse-link";

test("bare hosts and explicit http(s) URLs are links", () => {
  const cases: [string, string][] = [
    ["songsterr.com/a/wsa/x", "https://songsterr.com/a/wsa/x"],
    ["youtu.be/x", "https://youtu.be/x"],
    ["http://example.org", "http://example.org/"],
  ];
  for (const [text, href] of cases) {
    assert.equal(parseLink(text)?.href, href, text);
  }
});

test("values that only look like links are rejected", () => {
  for (const text of ["105.5", "v1.2", "F#", "Capo 2", "3.5 min"]) {
    assert.equal(parseLink(text), null, text);
  }
});
