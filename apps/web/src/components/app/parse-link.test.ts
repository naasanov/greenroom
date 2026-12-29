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

test("greenroom Files links yield the file or folder id", () => {
  const id = "1AbC_dEf-GhIjKlMnOpQrStUvWxYz012";
  const folder = "0ZyX_wVu-TsRqPoNmLkJiHgFeDcBa9876";
  const cases: [string, string | null][] = [
    [`https://greenroom.fyi/files?file=${id}`, id],
    [`https://staging.greenroom.fyi/files/${folder}?file=${id}`, id],
    [`https://staging.greenroom.fyi/files/${folder}`, folder],
    [`https://greenroom.fyi/files/${folder}/`, folder],
    [`https://greenroom.fyi/files/rehearsal-notes-${folder}`, folder],
    [`https://greenroom.fyi/files/rehearsal-notes-${folder}?file=${id}`, id],
    [
      `https://api.staging.greenroom.fyi/bands/b5fcdc99-c84e-431f-8033-8af521d7db52/files/items/${id}/content`,
      id,
    ],
    [
      `https://api.greenroom.fyi/bands/b5fcdc99/files/items/${id}/content?download=1`,
      id,
    ],
    [`https://api.greenroom.fyi/bands/b5fcdc99/files/items/${id}`, id],
    [`https://api.greenroom.fyi/bands/b5fcdc99/files/items/${id}/move`, null],
    [`https://api.evil.com/bands/b5fcdc99/files/items/${id}/content`, null],
    ["https://greenroom.fyi/files", null],
    ["https://greenroom.fyi/files/root", null],
    [`https://greenroom.fyi/songs/abc?file=${id}`, null],
    [`https://greenroom.fyi.evil.com/files?file=${id}`, null],
    [`https://notgreenroom.fyi/files?file=${id}`, null],
    [`https://other.example/files?file=${id}`, null],
  ];
  for (const [text, expected] of cases) {
    assert.equal(driveItemId(text), expected, text);
  }
});
