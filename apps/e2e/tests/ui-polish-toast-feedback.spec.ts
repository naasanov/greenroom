import { USERS } from "@greenroom/db";
import type { Page } from "@playwright/test";
import { expect, test } from "../src/fixtures.js";
import type { TestApi } from "../src/test-api.js";
import { cards, openLibrary, sheet } from "./library-helpers.js";
import { openGallery, seedGigMedia, tile } from "./media-gallery-helpers.js";

test.use({ serviceWorkers: "block" });

const opener = (page: Page) =>
  page.getByRole("button", { name: "Send feedback" });
const feedback = (page: Page) => page.getByTestId("feedback-sheet");
const toast = (page: Page) => page.getByTestId("files-toast");

/** Opens the gallery and triggers a toast (copy succeeds or fails; both toast). */
async function showToast(
  page: Page,
  testApi: TestApi,
  loginAs: (email: string) => Promise<unknown>,
) {
  const seed = await testApi.seed("band");
  await loginAs(USERS.ava.email);
  const m = await seedGigMedia(testApi, seed, { unsorted: ["u1.png"] });
  await openGallery(page, m.gigId);
  await expect(tile(page, "u1.png")).toBeVisible();
  await page.getByRole("button", { name: "Actions for u1.png" }).click();
  await page.getByRole("menuitem", { name: "Copy link" }).click();
  await expect(toast(page)).toBeVisible();
  // The menu hands focus back to its trigger as it closes.
  await expect(page.getByRole("menu")).toHaveCount(0);
}

test.describe("toast", () => {
  test("the close button dismisses it, with an exit state first", async ({
    page,
    testApi,
    loginAs,
    context,
    browserName,
  }) => {
    if (browserName === "chromium") {
      await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    }
    await showToast(page, testApi, loginAs);
    const t = toast(page);
    await expect(t).toHaveAttribute("data-state", "open");
    await expect(t.getByRole("button", { name: "Dismiss" })).toBeVisible();
    // Records every data-state the toast passes through before it unmounts.
    await t.evaluate((el) => {
      const seen: string[] = [el.getAttribute("data-state") ?? ""];
      (window as unknown as { __toastStates: string[] }).__toastStates = seen;
      new MutationObserver(() =>
        seen.push(el.getAttribute("data-state") ?? ""),
      ).observe(el, { attributes: true, attributeFilter: ["data-state"] });
    });
    await t.getByRole("button", { name: "Dismiss" }).click();
    await expect(t).toHaveCount(0);
    const states = await page.evaluate(
      () => (window as unknown as { __toastStates: string[] }).__toastStates,
    );
    expect(states).toEqual(["open", "closed"]);
  });

  test("the close button works from the keyboard", async ({
    page,
    testApi,
    loginAs,
    isMobile,
  }) => {
    test.skip(isMobile, "needs a hardware keyboard");
    await showToast(page, testApi, loginAs);
    const close = toast(page).getByRole("button", { name: "Dismiss" });
    await close.focus();
    await expect(close).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(toast(page)).toHaveCount(0);
  });

  test("animates in and out, and not when reduced motion is requested", async ({
    page,
    testApi,
    loginAs,
  }) => {
    await showToast(page, testApi, loginAs);
    const animation = () =>
      toast(page).evaluate((el) => getComputedStyle(el).animationName);
    await expect.poll(animation).not.toBe("none");
    await toast(page).getByRole("button", { name: "Dismiss" }).click();
    await expect(toast(page)).toHaveCount(0);

    await expect(page.getByRole("menu")).toHaveCount(0);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.getByRole("button", { name: "Actions for u1.png" }).click();
    await page.getByRole("menuitem", { name: "Copy link" }).click();
    await expect(toast(page)).toBeVisible();
    await expect.poll(animation).toBe("none");
    await toast(page).getByRole("button", { name: "Dismiss" }).click();
    await expect(toast(page)).toHaveCount(0);
  });
});

test.describe("feedback confirmation", () => {
  async function sendOne(page: Page, text: string) {
    const sheetEl = feedback(page);
    await sheetEl.getByLabel("Message").fill(text);
    await sheetEl.getByLabel("Category").selectOption("bug");
    await sheetEl.getByRole("button", { name: "Send", exact: true }).click();
    await expect(page.getByTestId("feedback-sent")).toBeVisible();
  }

  test("Done closes the widget", async ({ page, testApi, loginAs }) => {
    await testApi.seed("band");
    await loginAs(USERS.ava.email);
    await page.goto("/events");
    await opener(page).click();
    await sendOne(page, "first note");
    const sheetEl = feedback(page);
    await expect(sheetEl.getByRole("button", { name: "Done" })).toBeVisible();
    await expect(
      sheetEl.getByRole("button", { name: "Send another" }),
    ).toBeVisible();
    await sheetEl.getByRole("button", { name: "Done" }).click();
    await expect(sheetEl).toBeHidden();
  });

  test("Send another resets the form for a second submission", async ({
    page,
    testApi,
    loginAs,
  }) => {
    await testApi.seed("band");
    await loginAs(USERS.ava.email);
    await page.goto("/events");
    await opener(page).click();
    await sendOne(page, "first note");
    const sheetEl = feedback(page);
    await sheetEl.getByRole("button", { name: "Send another" }).click();
    await expect(page.getByTestId("feedback-sent")).toHaveCount(0);
    await expect(sheetEl).toBeVisible();
    await expect(sheetEl.getByLabel("Message")).toHaveValue("");
    await expect(sheetEl.getByLabel("Category")).toHaveValue("");
    await expect(
      sheetEl.getByRole("button", { name: "Send", exact: true }),
    ).toBeDisabled();
    await sendOne(page, "second note");
    await expect
      .poll(async () => (await testApi.githubIssues()).length)
      .toBe(2);
    await sheetEl.getByRole("button", { name: "Done" }).click();
    await expect(sheetEl).toBeHidden();
  });
});

/** Opens a roster member's drawer. */
async function openMemberDrawer(page: Page) {
  await page.goto("/roster");
  await page
    .getByTestId("member-card")
    .filter({ hasText: USERS.dev.displayName })
    .getByRole("button")
    .first()
    .click();
  const drawer = page.getByRole("dialog", { name: USERS.dev.displayName });
  await expect(drawer).toBeVisible();
  return drawer;
}

test.describe("header buttons leave open sidebars alone", () => {
  test.skip(
    ({ isMobile }) => isMobile,
    "the phone sheet covers the header buttons",
  );

  test("the feedback button keeps the song sheet open", async ({
    page,
    testApi,
    loginAs,
  }) => {
    await testApi.seed("band");
    await loginAs(USERS.ava.email);
    await openLibrary(page);
    await cards(page).first().click();
    await expect(sheet(page)).toHaveAttribute("data-state", "open");
    await opener(page).click();
    await expect(feedback(page)).toBeVisible();
    await expect(sheet(page)).toHaveAttribute("data-state", "open");
    // Pressing inside the window leaves it open too.
    await feedback(page)
      .getByRole("heading", { name: "Send feedback" })
      .click();
    await expect(sheet(page)).toHaveAttribute("data-state", "open");
  });

  test("the feedback button keeps a member drawer open", async ({
    page,
    testApi,
    loginAs,
  }) => {
    await testApi.seed("band");
    await loginAs(USERS.ava.email);
    const drawer = await openMemberDrawer(page);
    await opener(page).click();
    await expect(feedback(page)).toBeVisible();
    await expect(drawer).toBeVisible();
  });

  // The changelog button only exists in a staging web build.
  test.describe("changelog button", () => {
    test.skip(
      process.env.NEXT_PUBLIC_STAGING !== "1",
      "needs a staging web build",
    );
    const button = (page: Page) => page.getByTestId("staging-changelog-button");

    test("keeps the song sheet open and opens its own panel", async ({
      page,
      testApi,
      loginAs,
    }) => {
      await testApi.seed("band");
      await loginAs(USERS.ava.email);
      await openLibrary(page);
      await cards(page).first().click();
      await expect(sheet(page)).toHaveAttribute("data-state", "open");
      await button(page).click();
      await expect(page.getByTestId("staging-changelog-sheet")).toHaveAttribute(
        "data-state",
        "open",
      );
      await expect(sheet(page)).toHaveAttribute("data-state", "open");
    });

    test("keeps a member drawer open", async ({ page, testApi, loginAs }) => {
      await testApi.seed("band");
      await loginAs(USERS.ava.email);
      const drawer = await openMemberDrawer(page);
      await button(page).click();
      await expect(page.getByTestId("staging-changelog-sheet")).toHaveAttribute(
        "data-state",
        "open",
      );
      await expect(drawer).toBeVisible();
    });
  });
});
