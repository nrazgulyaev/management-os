# Page walk

Opens every `page.tsx` route of the app, signed in, against a **local** database
and reports the ones that crash, hang, log server errors or show another
tenant's text. Auth is a fake Supabase on localhost; nothing in `src/` knows
about it. The scripts refuse any `DATABASE_URL` other than `localhost:54329`
and refuse to run while a `.env*` file Next would load exists.

```bash
export DATABASE_URL=postgres://postgres@localhost:54329/<throwaway db>
npx tsx scripts/page-walk/seed.mts      # rich + second + empty tenant, personas, secret links
node scripts/page-walk/build.mjs        # next build pointed at the fake auth server
node scripts/page-walk/walk.mjs         # HTTP walk of every route  [--only=<regex>]
node scripts/page-walk/browser.mjs      # Chromium pass: console + hydration errors
```

The app reaches Postgres through a small tap (`pg-tap.mjs`) that writes every
database error into the server log, including ones pages swallow.

Reports and server logs land in `tmp/page-walk/` (override with `PAGE_WALK_OUT`).
Ports: `PAGE_WALK_APP_PORT` (3217), `PAGE_WALK_AUTH_PORT` (54398; rebuild if changed).

Verdicts in `results.json`: `broken` (5xx, server-component error digest or
timeout), `leak` (text belonging to another tenant), `logged-error` (page
rendered but the server logged an error, usually a swallowed query failure),
`not-found`, `redirect`, `ok`. Server errors inside a streamed page still answer
200, so always go by the verdict, not the status.

The leak check looks for text unique to another tenant; a tenant with no data of
some kind cannot reveal a leak of it.

`link-persona.mjs` (run by the seed, safe to re-run) attaches one record of each
portal/detail kind to the signed-in persona, so those pages render instead of
404. Every statement in it must stay inside the rich org: moving a row across
orgs fakes a leak, and `.next/cache` will keep serving it.
