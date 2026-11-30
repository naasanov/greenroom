---
name: calendar-grid-date-dependence
description: Calendar specs run on a frozen clock (FIXED_NOW, seedBandFrozen) because seeded gig dates and the grid depend on today
type: project
applies-to: apps/e2e/tests/events-*, apps/e2e/tests/gate2-layout.spec.ts, apps/e2e/tests/agenda-timeline.spec.ts, apps/e2e/tests/drawer-feedback.spec.ts
---
Calendar specs run on a frozen clock, so the month grid is the same on every host date. `FIXED_NOW` in `apps/e2e/tests/events-helpers.ts` (a Sunday on the last day of a month) is the only "today": `seedBandFrozen(page, db)` pins the browser with `page.clock.setFixedTime` and seeds the band with `seedScenario(db, "band", FIXED_NOW)`, because seed dates come from the server's clock, which cannot be frozen. `isoDay(n)` is relative to `FIXED_NOW`.
**Why:** the grid spans whole Sunday to Saturday weeks and seeded gigs sit at +12 and +20 days, so on some real dates (2026-11-16, 2026-11-17, #89) two gigs shared no grid, and near month end the week holding the 1st also held today (#204). CI went red on unchanged code for days.
**How to apply:** new calendar specs seed with `seedBandFrozen` and never read the real date. Layout assumptions (both gigs in the October 2029 grid, the +12 gig outside the September grid) hold only for `FIXED_NOW`; re-check them if you change it. `FIXED_NOW` must stay ahead of the real date (the API still uses its own clock, e.g. lineups lock for past gigs), so bump it before the real date nears 2029-10-12.

Seen again: 2026-11-29, #204. The "Month to Week keeps the paged-to month" spec in `events-calendar.spec.ts` paged one month ahead, so on the last days of a month the week holding the 1st of next month also held today and `.fc-day-today` was not 0. It failed on every open PR (desktop 3/3, mobile 4/5). Fixed by paging two months ahead. A PR branched before that fix stays red until it merges main.
