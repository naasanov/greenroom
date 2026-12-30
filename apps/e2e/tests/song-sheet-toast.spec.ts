import { SONGS, USERS } from "@greenroom/db";
import { expect, test } from "../src/fixtures.js";
import { BAND, FakeDrive, clientFor, setupDrive } from "./api-media-helpers.js";
import { cards, openLibrary, sheet } from "./library-helpers.js";

test.skip(
  ({ isMobile }) => isMobile,
  "The sheet is modal on phones, so outside presses do not close it",
);

const NAMES = ["chart.pdf", "lyrics.pdf"];

test("pressing a toast or its Dismiss button keeps the song sheet open", async ({
  page,
  testApi,
  loginAs,
}) => {
  await testApi.seed("band");
  await loginAs(USERS.ava.email);
  const ava = await clientFor(testApi, USERS.ava.email);
  const fake = await FakeDrive.create();
  const band = (await setupDrive(ava)).folderId;
  const ids: string[] = [];
  for (const name of NAMES) {
    const file = await fake.external({
      action: "add",
      name,
      parentId: band,
      mimeType: "application/pdf",
      content: name,
    });
    const res = await ava.put(`/bands/${BAND}/files/items/${file.id}/songs`, {
      data: { songIds: [SONGS.skyline.id] },
    });
    expect(res.status()).toBe(200);
    ids.push(file.id);
  }

  await openLibrary(page);
  await cards(page).filter({ hasText: SONGS.skyline.title }).click();
  const files = sheet(page).getByTestId("song-files");
  await expect(files.getByTestId("song-file")).toHaveCount(2);

  // A download of a file deleted in Drive raises a toast over the open sheet.
  await fake.external({ action: "delete", fileId: ids[0] });
  await files.getByRole("button", { name: `Download ${NAMES[0]}` }).click();
  const toast = page.getByTestId("files-toast");
  await expect(toast).toHaveText("File not found");
  await toast.getByText("File not found").click();
  await expect(sheet(page)).toBeVisible();
  await expect(toast).toHaveCount(0);

  await fake.external({ action: "delete", fileId: ids[1] });
  await files.getByRole("button", { name: `Download ${NAMES[1]}` }).click();
  await expect(toast).toHaveText("File not found");
  await toast.getByRole("button", { name: "Dismiss" }).click();
  await expect(toast).toHaveCount(0);
  await expect(sheet(page)).toBeVisible();
});
