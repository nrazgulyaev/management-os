# Offline field work, in a real browser

Proves that inspections, the Dev OS punch list and queued photos survive losing
signal: nothing lost, nothing applied twice, nothing sent under another login.

Not part of CI or `npm test` (files are `*.offline.ts` with their own config).

## Run

Needs a migrated **local** Postgres and the Playwright browsers
(`npx playwright install chromium webkit`).

```sh
export E2E_DATABASE_URL=postgres://postgres@localhost:54329/<db>   # default: .../t_w12b
node tests/e2e/offline-field/run.mjs                    # build, then run everything
node tests/e2e/offline-field/run.mjs --no-build --project=chromium -g "two tabs"
```

The build must be made by `run.mjs`: it points the app at the fake Supabase
(`NEXT_PUBLIC_*` values are inlined) and keeps error tracking local. Do not
reuse that `.next` for anything else.

Ports: app 4121, fake Supabase 4122, upgrade-test proxy 4123
(`E2E_APP_PORT`, `FAKE_SUPABASE_PORT`).

## Pieces

- `fake-supabase.mjs`: auth and storage endpoints. Any password works for a user
  in the local database. `POST /__ctl/expire` revokes sessions.
- `world.ts`: seeds a new organization per test.
- `sync.offline.ts`: reload offline, lost reply, rejected item, expired session,
  shared device, two tabs.
- `photos-and-worker.offline.ts`: queued photos and the service worker upgrade.
- `sw-v1.fixture.js`: the service worker as first released, for the upgrade test.

## Limits

- Offline is Playwright's network emulation, not a real phone radio; Background
  Sync and iOS storage eviction are not covered.
- Playwright WebKit cannot navigate while emulating offline, so there the
  reload-while-offline steps are skipped; offline reopening is covered in both
  browsers by cutting the server (proxy) instead.
- Playwright WebKit cannot store a Blob in IndexedDB (so the app stores photo
  bytes) and cannot read a Blob at all while emulating offline, so the photo
  tests only tell the page it is offline there.
- The upgrade test leaves the app before expecting the new worker: Chromium may
  keep a new worker waiting while the old one is still busy.
