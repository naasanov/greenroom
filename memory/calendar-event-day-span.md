---
name: calendar-event-day-span
description: Which days a timed event occupies follows FullCalendar, including its default duration
type: project
applies-to: apps/web/src/components/events/**
---

FullCalendar gives a timed event with no end, or an end not after its start, a one hour duration, so an event at 23:30 with no end occupies two days. Overnight month chips are clipped to their first day by the harness `max-width: 100%` in `calendar.css`.

**Why:** a day list that treated a missing end as one day omitted an event the grid counted (caught in review of #250, 2026-12-10).
**How to apply:** any code that lists or counts events per day mirrors the one hour default, and does not infer an event's days from the visible chip.
