---
name: calendar-month-day-tap
description: Month chips stay thin; on phones the whole day is the tap target
type: feedback
applies-to: apps/web/src/components/events/**
---

Owner decision, 2026-12-09 (#250): "Revert back to thin cards on everything, but the tap target becomes the whole day." Month view chips are single-row at every width; below 640px a tap anywhere in a day box opens that day's event list with an add button.

**Why:** chips stretched to fill the day box looked wrong to the owner; the original problem was only the tiny phone tap target.
**How to apply:** do not enlarge or stretch month chips to make a bigger target; grow the tap area instead. Related: [[calendar-css-specificity]].
