# Product pictures on os.arconique.com

Every product picture on the website is a capture of the real system, filled with
demo data on a local test copy. Nothing is drawn by hand, and no live data is used.

- Files: `public/os/screens/*.webp`, taken at 2x.
- List with sizes and descriptions: `src/components/os-site/screens.ts`.
- Components: `Shot` and `PhoneShot` in `src/components/os-site/shot.tsx`. `ratio` cuts a picture from the top.

## After a screen in the product changes

1. Start a local copy of the app with demo data (never the live database).
2. Open the page as the right person: administrator, developer, owner, investor, buyer, field staff or guest.
3. Capture it at 2x, desktop at 1440 px or phone at 390 x 800, and crop to one block of the page.
4. Save it over the file with the same name, then update its size in `screens.ts` if it changed.

If a page of the site needs a picture of something the product does not have, change the text instead.
