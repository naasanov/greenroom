/** The chip or "+N more" link whose share of a day box holds height `y`, if any. */
function ownerAt(day: Element, y: number): HTMLElement | null {
  const dateRow = day.querySelector(".fc-daygrid-day-top");
  if (!dateRow || y <= dateRow.getBoundingClientRect().bottom) return null;
  const items = [
    ...day.querySelectorAll<HTMLElement>(
      ".fc-daygrid-event-harness > .fc-event, .fc-daygrid-more-link",
    ),
  ]
    .filter((el) => getComputedStyle(el).visibility !== "hidden")
    .map((el) => ({ el, box: el.getBoundingClientRect() }))
    .sort((a, b) => a.box.top - b.box.top);
  // Neighbors split the gap between them; the first and last reach the area's ends.
  const owner = items.findLastIndex(
    (item, i) => i === 0 || y >= (items[i - 1]!.box.bottom + item.box.top) / 2,
  );
  return items[owner]?.el ?? null;
}

/**
 * Handles a tap on a day outside its chips. In the phone month view, a tap under the date
 * number presses the chip or link owning that height; every other tap runs `onDay`.
 */
export function handleDayTap(day: HTMLElement, tap: Event, onDay: () => void) {
  const phoneMonth =
    window.matchMedia("(max-width: 639px)").matches &&
    day.closest(".fc-dayGridMonth-view");
  if (!phoneMonth) return onDay();
  const touch =
    "changedTouches" in tap ? (tap as TouchEvent).changedTouches[0] : null;
  const owner = ownerAt(day, (touch ?? (tap as MouseEvent)).clientY);
  if (!owner) onDay();
  if (!touch) return owner?.click();
  // Browsers nudge a touch's click toward nearby targets, so it is cancelled and replayed
  // exactly. Open drawers dismiss on that click.
  tap.preventDefault();
  (owner ?? day).click();
}
