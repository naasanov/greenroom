---
name: calendar-css-specificity
description: calendar.css has long FullCalendar selectors; a new override with fewer classes silently loses, so count specificity against the existing rules
type: feedback
applies-to: apps/web/src/components/events/calendar.css
---

`calendar.css` overrides FullCalendar with long selectors. The month body gets `.fc-scrollgrid-section-body .fc-daygrid-body-natural .fc-daygrid-day-events { min-height: 1.5rem }` (5 classes), which beats a shorter `.fc-dayGridMonth-view .fc-daygrid-day-events` rule. A phone-width override written with 4 classes never applied, so a cell with two chips plus "+N more" would have overflowed into the next row (caught in review of #250, 2026-12-06; nothing renders in a browser on the factory box).

**Why:** layout units cannot be checked in a browser on the box, so the cascade has to be reasoned through by hand.
**How to apply:** before adding an override, grep the file for every rule that sets the same property on the same element and match or exceed the highest specificity (or reuse the same ancestor chain). Prefer content-sized flex bases (`flex: 1 0 auto`) over relying on `min-height: auto`. Ask the reviewer to list every value that changes at 640px and up. Related: [[calendar-grid-date-dependence]].
