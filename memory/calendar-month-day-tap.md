---
name: calendar-month-day-tap
description: Month chips stay thin; phones get bigger invisible tap areas that open the event
type: feedback
applies-to: apps/web/src/components/events/**
---

Owner decision (#250): a bigger hitbox without bigger visible UI. Month chips are single-row at every width. Below 640px, a tap anywhere under a day's date number presses its event; several events split that area and "+N more" takes its own share. The date number row, and any tap on a day with no visible chip, starts a new event. Wider screens and week view use the chip and empty space directly.

**Why:** chips stretched to fill the day box looked wrong to the owner; the problem was only the tiny phone tap target, and an intermediate day list was not wanted.
**How to apply:** do not enlarge or stretch month chips to make a bigger target. `handleDayTap` in `components/events/month-tap.ts` picks the chip or link from the raw touch height, so no element needs stretching. It cancels the browser click and replays it, because browsers nudge a touch click onto nearby targets. Related: [[calendar-css-specificity]], [[calendar-event-day-span]].
