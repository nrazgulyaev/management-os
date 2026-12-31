# Booking widget for company websites

A company pastes two lines into its own website and guests book there. The code
is made at `/dashboard/direct-bookings/widget`.

- `public/book/widget.js`: the search bar or button, and the window with our
  booking pages. Plain JavaScript in a shadow root, so the website's styles and
  ours do not mix. Served from `os.arconique.com/book/widget.js`; websites keep
  that address, so never move or rename it, and keep old options working.
- `/book/<slug>/widget.json`: texts, colour and limits. Public data only.
- `/book/<slug>`: the same pages as the booking site. Inside a frame
  `src/components/booking-site/framed.tsx` hides what the window already shows.
  Prices, free nights and the hold are theirs; the widget calculates nothing.

While the booking site is off the widget draws nothing. Inside a site builder's
own frame it opens a new tab, because a window there cannot cover the page.

With online payment off a guest sends a request and the nights stay held for 24
hours (`REQUEST_HOLD_HOURS`). With it on, the payment page takes the whole
window. That step has not been tried against real Xendit yet.

## Pools of identical villas

Villas of one pool (`villa_sales_types`, Channels) are one listing on the site
and in the widget, under the pool's name, with price, photos and text of the
main villa (`src/features/booking-site/pools.ts`). The id of the listing is the
main villa's id; links, coupons and offers with another villa of the pool still
work.

- A stay is sold while one villa is free for all of its nights. If every night
  is free but in different villas, the guest is told so and nothing is sold.
- The count is the one the platforms get. A hold keeps one villa; when the
  booking is made it gets the pool and may be moved like any other of its
  bookings. The guest reads the villa's name once it is final.
- What was sold is kept in the hold's `quote_snapshot_json.salesType`.

## Who answers requests

The operations manager: a notification, a block on Home while requests wait, and
a line in Needs attention that turns critical six hours before the nights are
released. Where a stay is not paid online, everyone with
`direct_booking.convert` can book it without a payment.

Tests: `scripts/integration/booking-site.mts`, `scripts/integration/booking-pools.mts`.
