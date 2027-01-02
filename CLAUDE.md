# Today (repo: habits)

A personal home-screen app: habits, to-dos, lists and money. Plain HTML/CSS/JS, no build step, Supabase behind it.

Read before changing things: `docs/PRODUCT.md` (what belongs in it), `docs/DESIGN.md` (how it looks and talks), `docs/SECURITY.md` (what must stay private).

## Rules
- **Pushing to `main` goes live** in a few minutes once `verify` passes, and also runs `schema.sql` on the real database and deploys the functions. Work on a branch; merge only when the owner says so.
- This repo is **public**. No payments, sorting rules, real tasks, names, emails or keys, including in tests, docs and screenshots.
- `schema.sql` runs on every deploy: every statement must be safe to repeat, and must not delete data.
- After any change to the app, run the `verify` skill and look at the screenshots. Add a check for each new behaviour.

## Map
- `core.js`: state `S`, offline queue (`commit`), dates, sheet, menu, toast. All saves go through `commit(op)`; each op must be safe to send twice.
- `today.js`: Today and swiping. `plan.js`: tasks with a day and time (`time:<id>` in `prefs`), the picker, and the event each one becomes. `repeat.js`: repeating tasks; only the rule is stored, in the private `prefs` table (`repeat:<id>`). `habits.js`: icons, streaks, habit sheets. `lists.js`, `money.js`: their tabs.
- `money-engine.js`: sorts payments and builds months. Generic; the rules are in the private `money` table.
- `player.js`: plays the record of the day in a YouTube frame, big or as a small bar.
- `extras.js`: weather, calendar, record of the day. Each one is simply absent if it can't load.
- `supabase.js`: sign-in and database calls. Tasks live in the `fortoday` schema, which was created by the `for-today` repo and is not in `schema.sql`; the rest is in `public`.
- `supabase/functions/`: `morning` (calendar, record of the day and tagging it on Discogs, planned tasks to Google Calendar; `record.js` and `calendar.js` hold the logic and run in `verify`), `reminder` (23:00 push). `widget/`: the iPhone widget, reads the same tables.
- Scripts are plain globals loaded in order by `index.html`; a new file must be added there.
