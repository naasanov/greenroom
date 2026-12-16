---
name: calendar-month-day-tap
description: Month chips stay thin; phones get bigger invisible tap areas that open the event
type: feedback
applies-to: apps/web/src/components/events/**
---

Owner decision (#250): a bigger hitbox without bigger visible UI. Month chips are single-row at every width. Below 640px, a tap anywhere under a day's date number presses its event; several events split that area and "+N more" takes its own share. The date number row, and any tap on a day with no visible chip, starts a new event. Wider screens and week view use the chip and empty space directly.

**Why:** chips stretched to fill the day box looked wrong to the owner; the problem was only the tiny phone tap target, and an intermediate day list was not wanted.
**How to apply:** do not enlarge or stretch month chips to make a bigger target. On phone month, `useMonthTaps` (`components/events/month-tap.ts`) decides from the finger's coordinates and FullCalendar's `dateClick` is ignored: `pointerdown` picks the day and chip with `elementFromPoint`, `pointerup` adds, and the browser's own `click` opens, replayed onto the right chip only when it landed elsewhere. Related: [[calendar-css-specificity]], [[calendar-event-day-span]].

Browser facts behind it (seen 2026-12-13, #250), which make simpler wiring fail:
- Chromium touch adjustment moves the target of `pointerdown`, `touchstart` and `click` onto a nearby chip or date number, even in another day; only pointer coordinates stay raw. FullCalendar then skips `dateClick`.
- `dateClick` runs from a `setTimeout` after `touchend`, so calling `preventDefault` there does not stop the `click`; a second synthetic click passes an open drawer's guard while its prompt is up.
- A drawer's unsaved-changes guard swallows `click` on `window`, so adding cannot depend on `click`, and Radix drawers dismiss on a `click` that reaches `document`.
- Test with real touch (`page.touchscreen` or CDP `Input.dispatchTouchEvent`); a synthetic `TouchEvent` fires no pointer events.
