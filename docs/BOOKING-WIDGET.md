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
