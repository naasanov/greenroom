import { test } from "node:test";
import assert from "node:assert/strict";
import { songsterrTabUrl } from "./songsterr.js";

const TAB = "https://www.songsterr.com/a/wsa/oasis-wonderwall-tab-s2";

test("accepts tab links and drops query and fragment", () => {
  assert.equal(songsterrTabUrl(` ${TAB}?x=1#y `), TAB);
  assert.equal(
    songsterrTabUrl(`${TAB.replace("-tab-", "-bass-tab-")}t5`),
    "https://www.songsterr.com/a/wsa/oasis-wonderwall-bass-tab-s2t5",
  );
});

test("refuses other hosts, http, credentials, ports and non-tab paths", () => {
  for (const bad of [
    TAB.replace("https:", "http:"),
    TAB.replace("www.", ""),
    TAB.replace("songsterr.com", "songsterr.com.evil.example"),
    TAB.replace("https://", "https://user@"),
    TAB.replace(".com/", ".com:8443/"),
    "https://www.songsterr.com/",
    "https://www.songsterr.com/a/wsa/oasis",
    "https://www.songsterr.com/a/wsa/x-tab-s2/more",
    "https://evil.example/?u=https://www.songsterr.com/a/wsa/x-tab-s2",
    "javascript:alert(1)",
    "wonderwall",
  ]) {
    assert.equal(songsterrTabUrl(bad), null, bad);
  }
});
