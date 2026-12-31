import { expect } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

// dnd-kit's default auto-scroll threshold, the widest band the app uses.
const BAND = 0.2;
const MAX_HEIGHT = 4000;

/** Measures the scroll containers dnd-kit may auto-scroll for a drag over `el`. */
function scrollState(el: Element, band: number) {
  const rect = el.getBoundingClientRect();
  const x = rect.x + rect.width / 2;
  const y = rect.y + rect.height / 2;
  const atEdge = (at: number, start: number, size: number) =>
    at < start + size * band || at > start + size * (1 - band);
  let overflow = 0;
  let inBand = false;
  for (let n = el.parentElement; n; n = n.parentElement) {
    const root = n === document.scrollingElement;
    const style = getComputedStyle(n);
    const scrolls = /auto|scroll/.test(style.overflowX + style.overflowY);
    if (root || scrolls) {
      const box = root
        ? new DOMRect(0, 0, innerWidth, innerHeight)
        : n.getBoundingClientRect();
      const tall = n.scrollHeight - n.clientHeight;
      const wide = n.scrollWidth - n.clientWidth;
      overflow = Math.max(overflow, tall);
      inBand ||=
        (tall > 0 && atEdge(y, box.y, box.height)) ||
        (wide > 0 && atEdge(x, box.x, box.width));
    }
    if (style.position === "fixed") break;
  }
  return { overflow, inBand };
}

/** Grows the viewport until nothing around the elements scrolls vertically. */
async function fitViewport(page: Page, elements: Locator[]) {
  for (let i = 0; i < 5; i++) {
    const size = page.viewportSize();
    if (!size || size.height >= MAX_HEIGHT) return 0;
    let overflow = 0;
    for (const el of elements) {
      const state = await el.evaluate(scrollState, BAND);
      overflow = Math.max(overflow, state.overflow);
    }
    if (overflow <= 0) return 0;
    // Containers sized as a share of the viewport absorb only part of the growth.
    const height = size.height + Math.ceil(overflow * 1.2);
    await page.setViewportSize({
      width: size.width,
      height: Math.min(height, MAX_HEIGHT),
    });
  }
  return (await elements[elements.length - 1]!.evaluate(scrollState, BAND))
    .overflow;
}

/**
 * Drags `source` onto the centre of `target` and releases once `over` (default
 * `target`) has `attribute="true"`. The drop point is outside every auto-scroll
 * band. `afterPickup` and `beforeRelease` run while the button is held.
 */
export async function dragTo(
  page: Page,
  source: Locator,
  target: Locator,
  {
    over = target,
    attribute = "data-drop-over",
    afterPickup,
    beforeRelease,
  }: {
    over?: Locator;
    attribute?: string;
    afterPickup?: () => Promise<void>;
    beforeRelease?: () => Promise<void>;
  } = {},
) {
  await expect(source).toBeVisible();
  await expect(target).toBeVisible();
  if ((await fitViewport(page, [source, target])) > 0) {
    await target.evaluate((el) => el.scrollIntoView({ block: "center" }));
  }
  await source.hover();
  const from = (await source.boundingBox())!;
  const x = from.x + from.width / 2;
  const y = from.y + from.height / 2;
  await page.mouse.down();
  // Past the sensors' activation distance, still over the source.
  await page.mouse.move(x + 12, y + 12, { steps: 4 });
  await afterPickup?.();
  const to = (await target.boundingBox())!;
  expect(
    (await target.evaluate(scrollState, BAND)).inBand,
    "drop point is inside an auto-scroll band",
  ).toBe(false);
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, {
    steps: 15,
  });
  await expect(over).toHaveAttribute(attribute, "true");
  await beforeRelease?.();
  await page.mouse.up();
}
