import assert from "node:assert/strict";
import { test } from "node:test";
import { driveItemId, parseLink } from "./parse-link";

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

test("Drive and Docs links yield the item id", () => {
  const id = "1AbC_dEf-GhIjKlMnOpQrStUvWxYz012";
  const cases: [string, string | null][] = [
    [`https://drive.google.com/file/d/${id}/view?usp=sharing`, id],
    [`https://drive.google.com/file/u/1/d/${id}/view`, id],
    [`drive.google.com/open?id=${id}`, id],
    [`https://drive.google.com/open?usp=sharing&id=${id}`, id],
    [`https://drive.google.com/drive/folders/${id}`, id],
    [`https://drive.google.com/drive/u/2/folders/${id}?usp=sharing`, id],
    [`https://docs.google.com/document/d/${id}/edit`, id],
    [`https://docs.google.com/spreadsheets/d/${id}/edit#gid=0`, id],
    [`https://docs.google.com/presentation/d/${id}/edit`, id],
    [`https://docs.google.com/forms/d/${id}/edit`, id],
    [`https://docs.google.com/document/u/0/d/${id}/edit`, id],
    ["https://docs.google.com/forms/d/e/1FAIpQLSabc/viewform", null],
    ["https://drive.google.com/drive/my-drive", null],
    ["https://drive.google.com/open", null],
    [`https://example.com/file/d/${id}`, null],
    [`https://drive.google.com.evil.com/file/d/${id}`, null],
    [`https://drive.google.com/file/d/short`, null],
    [`not a link ${id}`, null],
  ];
  for (const [text, expected] of cases) {
    assert.equal(driveItemId(text), expected, text);
  }
});
