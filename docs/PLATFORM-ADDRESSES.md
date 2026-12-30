# Addresses and sign-in

Three separate systems and one public website. The list lives in
`src/lib/platform-hosts.ts`; routing is in `src/middleware.ts`.

| Address | What it is | Who signs in | Opens after sign-in |
| --- | --- | --- | --- |
| management.arconique.com | Management OS | staff | `/dashboard` (field staff: `/field`) |
| | | villa owners | `/owner` |
| | | guests: no account, personal link | `/stay/<token>` |
| development.arconique.com | Development OS | staff | `/development-os` |
| | | investors | `/investor-portal` |
| | | buyers | `/buyer-portal` |
| | | vendors, offers, e-signing, data rooms: personal link | |
| subscription.arconique.com | Subscription console | Arconique operators (`PLATFORM_ADMIN_EMAILS`, `PLATFORM_SUPPORT_EMAILS`) | `/platform` |
| os.arconique.com | public website | nobody; "Sign in" links to the two systems | |
| app.arconique.com | old shared address | forwards pages to the right system | |

## Rules

- Each address has its own session cookie (`sb-<label>-auth-token`, no
  `Domain`). Signing in, signing out and the second factor apply to one address.
- An account signs in only where it belongs. Elsewhere the sign-in page names
  the right address (`src/features/auth/landing.ts`).
- Management OS and Development OS never link or forward to each other.
  `tests/platform-separation.test.ts` checks this.
- Links in emails use `linkOrigin("management" | "development")`, not
  `APP_BASE_URL`.
- `/api/*`, calendar feeds, webhooks and the Claude connector stay on
  app.arconique.com: other services already use that address.
- Password reset links go through app.arconique.com, because that is the
  redirect address Supabase accepts. A one-hour cookie
  (`arc_recovery_platform`) remembers which platform asked.
- Localhost and preview addresses serve every page on one address.
