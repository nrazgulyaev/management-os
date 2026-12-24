# Working calendar and manager's desk

Both are off until a company switches them on (`org_work_tools`, migration
0252). The switch is on the previous screen, for roles with `channels.write`,
and works for the whole company. Off means the previous screen, unchanged.

## Calendar (`/dashboard/bookings/calendar`)

| Part | Where |
| --- | --- |
| Reading (fixed number of queries) | `src/features/calendar/board.ts`, `GET /api/calendar/board` |
| Prices, minimum stay, closures | `nights.ts` (count and write), `changes.ts` (history and undo) |
| Moving and extending a booking | `src/features/bookings/move.ts` |
| Screen | `src/components/calendar/` |

Rules worth knowing:

- One source for each fact: free nights come from `villa-availability`, prices
  from the pricing engine. The calendar never works them out by itself.
- `villa_rate_overrides` holds what a person typed for a night: price, minimum
  stay, closed, no arrivals, no departures. Every quote and every platform
  reads the same row.
- Saving sends back a fingerprint of the preview. If someone else changed those
  nights meanwhile, nothing is written and the person is asked to look again.
- Undo covers prices, limits and blocks: a person's own latest change, within 24
  hours, all or nothing. Moving a booking is not undone; move it back.
- A booking that came from a platform does not move here when the platform does
  not accept changes; the screen says why. The guest is never told automatically.
- A price for a taken night is saved and counts if the night becomes free.

Keys: arrows move, Shift+arrows select, Enter opens, Escape clears,
Ctrl/Cmd+Z undoes. Dragging is replaced by "Change villa or dates" in the
booking panel.

## Desk (`/dashboard`)

`src/features/front-office/desk.ts` reads arrivals, departures, cleaning not
done, guests without a reply, channel problems, double bookings and unpaid
stays. A list that cannot be read says so and is never shown as empty.

## Checks

`scripts/integration/live-calendar.mts` (`PERF=1` adds 100 villas),
`scripts/integration/manager-desk.mts`, `tests/calendar-board-math.test.ts`,
`tests/desk-pure.test.ts`.
