import assert from "node:assert/strict";
import { test } from "node:test";
import {
  folderIdCandidates,
  folderPath,
  folderSlug,
  parseFolderParam,
} from "./files-path";

const IDS = [
  "1AbC_dEf-GhIjKlMnOpQrStUvWxYz012",
  "0ZyX_wVu-TsRqPoNmLkJiHgFeDcBa9876",
  "1abc-EfGhIjKlMnOpQrStUvWxYz0123456",
  "1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms",
  "fake-drive-7",
  "fake-drive-123456",
];

test("slug lowercases, hyphenates, trims and caps", () => {
  assert.equal(folderSlug("Rehearsal Notes"), "rehearsal-notes");
  assert.equal(folderSlug("  --Tour (2027)!!  "), "tour-2027");
  assert.equal(folderSlug("Café Déjà Vu"), "cafe-deja-vu");
  assert.equal(folderSlug("日本語"), "folder");
  assert.equal(folderSlug(""), "folder");
  const long = folderSlug("word ".repeat(30));
  assert.ok(long.length <= 40 && !long.endsWith("-"));
});

test("folder path is the slug plus the id, and the root stays /files", () => {
  assert.equal(folderPath("root", "Anything"), "/files");
  assert.equal(
    folderPath(IDS[0]!, "Rehearsal Notes"),
    `/files/rehearsal-notes-${IDS[0]}`,
  );
  assert.equal(folderPath(IDS[0]!), `/files/folder-${IDS[0]}`);
});

test("the id comes back from the canonical and the bare forms", () => {
  for (const id of IDS) {
    for (const name of ["Rehearsal Notes", "2027 Tour", "", "日本語", "a"]) {
      const segment = folderPath(id, name).slice("/files/".length);
      assert.ok(folderIdCandidates(segment).includes(id), segment);
    }
    assert.ok(folderIdCandidates(id).includes(id), id);
    assert.ok(folderIdCandidates(encodeURIComponent(`old-${id}`)).includes(id));
  }
  for (const id of IDS.filter((i) => i !== IDS[2])) {
    assert.equal(parseFolderParam(`rehearsal-notes-${id}`), id);
    assert.equal(parseFolderParam(id), id);
  }
  assert.equal(parseFolderParam("root"), "root");
});

test("an id whose first word looks like a slug word is still a candidate", () => {
  const id = IDS[2]!;
  const found = folderIdCandidates(`notes-${id}`);
  assert.equal(found[0], "EfGhIjKlMnOpQrStUvWxYz0123456");
  assert.ok(found.includes(id));
});
