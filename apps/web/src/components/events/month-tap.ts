import { useEffect, useRef, type RefObject } from "react";

const DAY = ".fc-dayGridMonth-view td.fc-daygrid-day";
const ITEMS = ".fc-daygrid-event-harness > .fc-event, .fc-daygrid-more-link";

/** A press on a phone month day, aimed at its `item` (chip or "+N more") or else at adding. */
interface Press {
  day: HTMLElement;
  item: HTMLElement | null;
}

const isPhone = () => window.matchMedia("(max-width: 639px)").matches;

export const isPhoneMonth = (viewType: string) =>
  viewType === "dayGridMonth" && isPhone();

/** The chip or "+N more" link whose share of a day box holds height `y`, if any. */
function itemAt(day: Element, y: number): HTMLElement | null {
  const dateRow = day.querySelector(".fc-daygrid-day-top");
  if (!dateRow || y <= dateRow.getBoundingClientRect().bottom) return null;
  const items = [...day.querySelectorAll<HTMLElement>(ITEMS)]
    .filter((el) => getComputedStyle(el).visibility !== "hidden")
    .map((el) => ({ el, box: el.getBoundingClientRect() }))
    .sort((a, b) => a.box.top - b.box.top);
  // Neighbors split the gap between them; the first and last reach the area's ends.
  const at = items.findLastIndex(
    (item, i) => i === 0 || y >= (items[i - 1]!.box.bottom + item.box.top) / 2,
  );
  return items[at]?.el ?? null;
}

// Touch browsers move an event's target onto a nearby chip but keep the pointer's
// coordinates, so the day comes from the point rather than the target.
function pressAt(e: PointerEvent): Press | null {
  if (!isPhone() || (e.target as Element).closest(".fc-popover")) return null;
  const day = document
    .elementFromPoint(e.clientX, e.clientY)
    ?.closest<HTMLElement>(DAY);
  return day ? { day, item: itemAt(day, e.clientY) } : null;
}

function holds(el: Element, e: PointerEvent) {
  const box = el.getBoundingClientRect();
  return (
    e.clientX >= box.left &&
    e.clientX <= box.right &&
    e.clientY >= box.top &&
    e.clientY <= box.bottom
  );
}

/** Moves a click that landed beside its press's aim; a click already on it passes. */
function aimClick(e: MouseEvent, { day, item }: Press) {
  // Replays are untrusted and keyboard clicks have no detail: neither follows a press.
  if (!e.isTrusted || !e.detail) return;
  const clicked = e.target as Element;
  if (clicked.closest(".fc-popover")) return;
  const hit = clicked.closest(ITEMS);
  // A drag into another day clicks an ancestor of both, which is not a tap.
  const dragged = clicked !== day && clicked.contains(day);
  if (hit ? hit === item : !item || dragged) return;
  e.preventDefault();
  e.stopPropagation();
  // Open drawers dismiss on a click that reaches the document.
  (item ?? day).click();
}

/**
 * Runs phone month view taps: under a date number a tap clicks the chip or link owning
 * that height, and any other tap on a day calls `onAdd` with its date.
 */
export function useMonthTaps(
  grid: RefObject<HTMLElement | null>,
  onAdd: (date: string) => void,
) {
  const add = useRef(onAdd);
  useEffect(() => {
    add.current = onAdd;
  });
  useEffect(() => {
    const el = grid.current;
    if (!el) return;
    let press: Press | null = null;
    // A second finger, another button or a press off the grid leaves nothing to run.
    const down = (e: PointerEvent) => {
      const usable = e.isPrimary && e.button === 0 && !e.ctrlKey;
      press = usable && el.contains(e.target as Node) ? pressAt(e) : null;
    };
    const cancel = () => {
      press = null;
    };
    // Adding does not wait for a click: an open drawer's unsaved-changes guard swallows it.
    const up = (e: PointerEvent) => {
      if (!e.isPrimary || !press || press.item || !holds(press.day, e)) return;
      const date = press.day.dataset.date!;
      // Runs after `touchend`, where a swipe is recorded.
      window.setTimeout(() => add.current(date));
    };
    const click = (e: MouseEvent) => {
      if (press) aimClick(e, press);
      press = null;
    };
    window.addEventListener("pointerdown", down, true);
    window.addEventListener("pointerup", up, true);
    window.addEventListener("pointercancel", cancel, true);
    // A touch that stops a momentum scroll is not a tap. Scroll events do not bubble.
    window.addEventListener("scroll", cancel, true);
    // On the grid, so drawer guards listening on the window run first.
    el.addEventListener("click", click, true);
    return () => {
      window.removeEventListener("pointerdown", down, true);
      window.removeEventListener("pointerup", up, true);
      window.removeEventListener("pointercancel", cancel, true);
      window.removeEventListener("scroll", cancel, true);
      el.removeEventListener("click", click, true);
    };
  }, [grid]);
}
