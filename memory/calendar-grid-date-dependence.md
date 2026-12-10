---
name: calendar-grid-date-dependence
description: Calendar specs run on a fixed instant for both browser and API, so the month grid has the same shape on every host date; use `seedBandFrozen` and `FIXED_NOW`
type: project
applies-to: apps/e2e/**, apps/api/src/clock/**
---

`FIXED_NOW` (`apps/e2e/src/fixed-now.ts`, re-exported from `apps/e2e/tests/events-helpers.ts`) is the only "today" in calendar specs. `seedBandFrozen(page, db, testApi)` pins the browser with `page.clock.setFixedTime`, sets the API clock with `testApi.setClock(FIXED_NOW)` (the offset clock in `apps/api/src/clock/clock.ts`, cleared by `POST /__test__/reset`), and seeds the band with `seedScenario(db, "band", FIXED_NOW)`. `isoDay(n)` is relative to `FIXED_NOW`.

**Why:** the grid spans whole Sunday to Saturday weeks and seeded gigs sit at +12 and +20 days, so on some real dates two gigs shared no grid, and near month end the week holding the 1st also held today (#89, #204). CI went red on unchanged code for days. The API's date rules (lineup locking, the RSVP horizon) read the API clock, so the browser and the API must agree on today.

**How to apply:** new calendar specs seed with `seedBandFrozen` and never read the real date or hardcode months. `FIXED_NOW` is a constant: noon UTC on a non-Saturday month end (M), so today sits in the M and M+1 grids and the +12 and +20 gigs (days 12 and 20 of M+1) share M+1's grid, outside M's. Call `expectDaysShown` before relying on two gigs sharing a grid. The API clock keeps flowing from the set instant and `defaultNow()` DB columns stay real time, so do not compare DB `createdAt` values or SQL `current_date` results with the fixed instant, and keep a set clock within the 30 day session TTL of real time.

Seen again: 2026-11-29, #204. The "Month to Week keeps the paged-to month" spec in `events-calendar.spec.ts` paged one month ahead, so on the last days of a month the week holding the 1st of next month also held today and `.fc-day-today` was not 0. Fixed by paging two months ahead.
