/**
 * The platform's display timezone: Bali / WITA (Asia/Makassar, UTC+8, no DST).
 *
 * Every date/time shown to a user is formatted in this zone, so the server
 * render (Vercel runs in UTC) and the browser render (the viewer's own clock)
 * print the same wall-clock time — and that time is Bali time, where the
 * villas, bookings and crews are. Safe to import from client components.
 */
export const APP_TIME_ZONE = "Asia/Makassar";
