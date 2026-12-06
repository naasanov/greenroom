import { USERS } from "@greenroom/db";
import { request as pwRequest } from "@playwright/test";
import { API_URL } from "../src/env.js";
import { expect, test } from "../src/fixtures.js";

// Mirrors FEEDBACK_MESSAGE_MAX in packages/shared (the e2e package does not depend on it).
const FEEDBACK_MESSAGE_MAX = 61000;

// Spaced words wrap cheaply; one unbroken 61k-character word stalls layout.
const words = (n: number) =>
  "abcd ".repeat(Math.ceil(n / 5)).slice(0, n - 1) + "e";

test("opens, sends, and confirms; the issue reaches the fake", async ({
  page,
  loginAs,
  testApi,
}) => {
  await testApi.seed("band");
  await loginAs(USERS.ava.email);
  await page.goto("/events");
  await page.getByRole("button", { name: "Send feedback" }).click();
  const sheet = page.getByTestId("feedback-sheet");
  await expect(sheet).toBeVisible();
  const send = sheet.getByRole("button", { name: "Send", exact: true });
  await expect(send).toBeDisabled();
  await sheet.getByLabel("Message").fill("The widget works");
  await expect(send).toBeDisabled();
  await sheet.getByLabel("Category").selectOption({ label: "UI" });
  await expect(sheet.getByLabel("Area")).toHaveValue("Events");
  await send.click();
  await expect(page.getByTestId("feedback-sent")).toBeVisible();
  await expect(sheet.getByRole("button", { name: "Done" })).toBeFocused();
  const [issue] = await testApi.githubIssues();
  expect(issue!.body).toContain("The widget works");
  expect(issue!.body).toContain("/events");
  expect(issue!.body).toContain("Category: UI");
  expect(issue!.body).toContain("Area: Events");
  expect(issue!.labels).toEqual(["feedback"]);
  await sheet.getByRole("button", { name: "Done" }).click();
  await expect(sheet).toBeHidden();
});

test("shows a character counter only near the limit and sends a max message", async ({
  page,
  loginAs,
  testApi,
  isMobile,
}) => {
  test.skip(isMobile, "desktop only");
  await testApi.seed("band");
  await loginAs(USERS.ava.email);
  await page.goto("/events");
  await page.getByRole("button", { name: "Send feedback" }).click();
  const sheet = page.getByTestId("feedback-sheet");
  const box = sheet.getByLabel("Message");
  const counter = sheet.getByTestId("feedback-counter");
  await box.fill("short message");
  await expect(counter).toHaveCount(0);
  await box.fill(words(Math.floor(FEEDBACK_MESSAGE_MAX * 0.95)));
  await expect(counter).toHaveText(
    `${Math.floor(FEEDBACK_MESSAGE_MAX * 0.95)} / ${FEEDBACK_MESSAGE_MAX}`,
  );
  await expect(counter).toHaveClass(/text-muted-foreground/);
  await box.fill(words(FEEDBACK_MESSAGE_MAX));
  await expect(counter).toHaveText(
    `${FEEDBACK_MESSAGE_MAX} / ${FEEDBACK_MESSAGE_MAX}`,
  );
  await expect(counter).toHaveClass(/text-destructive/);
  await sheet.getByLabel("Category").selectOption({ label: "Bug" });
  await sheet.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.getByTestId("feedback-sent")).toBeVisible();
  const [issue] = await testApi.githubIssues();
  expect(issue!.body).toContain(words(FEEDBACK_MESSAGE_MAX));
  expect(issue!.body.length).toBeLessThan(65536);
});

test("Done closes without flashing the form back", async ({
  page,
  loginAs,
  testApi,
}) => {
  await testApi.seed("band");
  await loginAs(USERS.ava.email);
  await page.goto("/roster");
  await page.getByRole("button", { name: "Send feedback" }).click();
  const sheet = page.getByTestId("feedback-sheet");
  await expect(sheet.getByLabel("Area")).toHaveValue("Roster");
  await sheet.getByLabel("Category").selectOption({ label: "Bug" });
  await sheet.getByLabel("Message").fill("closing check");
  await sheet.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.getByTestId("feedback-sent")).toBeVisible();
  // Record whether the textbox ever reappears while the dialog is closing.
  await page.evaluate(() => {
    const w = window as unknown as { formSeen: boolean };
    w.formSeen = false;
    new MutationObserver(() => {
      if (document.getElementById("feedback-message")) w.formSeen = true;
    }).observe(document.body, { childList: true, subtree: true });
  });
  await sheet.getByRole("button", { name: "Done" }).click();
  await expect(sheet).toBeHidden();
  expect(
    await page.evaluate(
      () => (window as unknown as { formSeen: boolean }).formSeen,
    ),
  ).toBe(false);
  await page.getByRole("button", { name: "Send feedback" }).click();
  await expect(sheet.getByLabel("Message")).toHaveValue("");
});

test("Ctrl+Enter sends only when Send is enabled", async ({
  page,
  loginAs,
  testApi,
}) => {
  await testApi.seed("band");
  await loginAs(USERS.ava.email);
  await page.goto("/events");
  await page.getByRole("button", { name: "Send feedback" }).click();
  const sheet = page.getByTestId("feedback-sheet");
  const box = sheet.getByLabel("Message");
  await sheet.getByLabel("Category").selectOption({ label: "Bug" });
  await box.press("Control+Enter");
  await expect(page.getByTestId("feedback-sent")).toBeHidden();
  await box.fill("sent by keyboard");
  await box.press("Control+Enter");
  await expect(page.getByTestId("feedback-sent")).toBeVisible();
  const issues = await testApi.githubIssues();
  expect(issues).toHaveLength(1);
});

test("keeps a partial draft when closed and reopened", async ({
  page,
  loginAs,
  testApi,
}) => {
  await testApi.seed("band");
  await loginAs(USERS.ava.email);
  await page.goto("/events");
  const open = page.getByRole("button", { name: "Send feedback" });
  const sheet = page.getByTestId("feedback-sheet");
  await open.click();
  await sheet.getByLabel("Message").fill("half a thought");
  await sheet.getByLabel("Category").selectOption({ label: "Bug" });
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  await open.click();
  await expect(sheet.getByLabel("Message")).toHaveValue("half a thought");
  await sheet.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.getByTestId("feedback-sent")).toBeVisible();
  await sheet.getByRole("button", { name: "Done" }).click();
  await open.click();
  await expect(sheet.getByLabel("Message")).toHaveValue("");
});

test("stays open with its text while the page behind is used", async ({
  page,
  loginAs,
  testApi,
  isMobile,
}) => {
  test.skip(isMobile, "the sheet covers the whole screen on mobile");
  await testApi.seed("band");
  await loginAs(USERS.ava.email);
  await page.goto("/events");
  await page.getByRole("button", { name: "Send feedback" }).click();
  const sheet = page.getByTestId("feedback-sheet");
  await expect(sheet).toBeVisible();
  await sheet.getByLabel("Message").fill("still here");
  await sheet.getByLabel("Category").selectOption({ label: "Bug" });
  await expect(sheet.getByLabel("Area")).toHaveValue("Events");
  // A nav link and a plain click behind the sheet work and do not dismiss it.
  await page
    .getByTestId("top-tabs")
    .getByRole("link", { name: "Roster" })
    .click();
  await expect(page).toHaveURL(/\/roster/);
  await page.getByTestId("top-bar").click({ position: { x: 5, y: 5 } });
  await expect(sheet).toBeVisible();
  await expect(sheet.getByLabel("Message")).toHaveValue("still here");
  await expect(sheet.getByLabel("Category")).toHaveValue("bug");
  // The auto-captured area follows the page the owner navigated to.
  await expect(sheet.getByLabel("Area")).toHaveValue("Roster");
  await sheet.getByRole("button", { name: "Close" }).click();
  await expect(sheet).toBeHidden();
});

test("covers the whole screen on mobile", async ({
  page,
  loginAs,
  testApi,
  isMobile,
}) => {
  test.skip(!isMobile, "desktop uses a side panel");
  await testApi.seed("band");
  await loginAs(USERS.ava.email);
  await page.goto("/events");
  await page.getByRole("button", { name: "Send feedback" }).click();
  const sheet = page.getByTestId("feedback-sheet");
  await expect(sheet).toBeVisible();
  const box = (await sheet.boundingBox())!;
  const viewport = page.viewportSize()!;
  expect(box.width).toBeGreaterThanOrEqual(viewport.width - 1);
  expect(box.height).toBeGreaterThanOrEqual(viewport.height - 1);
});

test("shows an error when sending fails", async ({
  page,
  loginAs,
  testApi,
}) => {
  await testApi.seed("band");
  const { cookie } = await loginAs(USERS.ava.email);
  // Exhaust the per-user rate limit so the widget's own send is rejected.
  const api = await pwRequest.newContext({
    baseURL: API_URL,
    extraHTTPHeaders: { Cookie: `${cookie.name}=${cookie.value}` },
  });
  // The counter survives resets, so post until the limit is hit.
  let limited = false;
  for (let i = 0; i < 6 && !limited; i++) {
    const res = await api.post("/feedback", { data: { message: `m${i}` } });
    limited = res.status() === 429;
  }
  expect(limited).toBe(true);
  await page.goto("/events");
  await page.getByRole("button", { name: "Send feedback" }).click();
  const sheet = page.getByTestId("feedback-sheet");
  await sheet.getByLabel("Message").fill("one too many");
  await sheet.getByLabel("Category").selectOption({ label: "Bug" });
  await sheet.getByRole("button", { name: "Send", exact: true }).click();
  await expect(sheet.getByRole("alert")).toContainText("try again later");
  await expect(page.getByTestId("feedback-sent")).toBeHidden();
});

test("retries a lost response without sending twice", async ({
  page,
  loginAs,
  testApi,
  isMobile,
}) => {
  test.skip(isMobile, "route interception is unreliable on WebKit");
  await testApi.seed("band");
  // Not Ava: the test above uses up her hourly limit.
  await loginAs(USERS.cleo.email);
  await page.goto("/events");
  let attempts = 0;
  await page.route(`${API_URL}/feedback`, async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    attempts++;
    if (attempts > 1) return route.continue();
    // The api receives the note but the page never gets the answer.
    await route.fetch();
    await route.abort("connectionreset");
  });
  await page.getByRole("button", { name: "Send feedback" }).click();
  const sheet = page.getByTestId("feedback-sheet");
  await sheet.getByLabel("Category").selectOption({ label: "Bug" });
  await sheet.getByLabel("Message").fill("sent during a restart");
  await sheet.getByRole("button", { name: "Send", exact: true }).click();
  await expect(sheet.getByTestId("feedback-retrying")).toBeVisible();
  await expect(sheet.getByLabel("Message")).toHaveValue(
    "sent during a restart",
  );
  await expect(page.getByTestId("feedback-sent")).toBeVisible();
  expect(attempts).toBe(2);
  expect(await testApi.githubIssues()).toHaveLength(1);
});

for (const width of [320, 390]) {
  test(`header controls do not overlap at ${width}px`, async ({
    page,
    loginAs,
    testApi,
  }) => {
    await testApi.seed("band");
    await loginAs(USERS.ava.email);
    await page.setViewportSize({ width, height: 700 });
    await page.goto("/events");
    const bar = page.getByTestId("top-bar");
    const boxes = [];
    for (const name of [
      /Switch band/,
      "Send feedback",
      "Profile and settings",
    ]) {
      const el = bar.getByRole("button", { name });
      await expect(el).toBeVisible();
      boxes.push((await el.boundingBox())!);
    }
    for (let i = 0; i < boxes.length - 1; i++) {
      expect(boxes[i]!.x + boxes[i]!.width).toBeLessThanOrEqual(
        boxes[i + 1]!.x,
      );
    }
    const last = boxes.at(-1)!;
    expect(last.x + last.width).toBeLessThanOrEqual(width);
  });
}
