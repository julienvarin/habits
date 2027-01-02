# What we protect, and from whom

One person uses this. The code and the website are public; the data is not.

**Worth protecting:** bank payments, the calendar, tasks, habit history.

## What to assume
- Anyone can read this repo and every file on the site, **including `config.js`**. Only values meant to be public may go in it. The Supabase URL and publishable key are; a personal access token is not.
- Anyone can call the database with that public key. The only thing stopping them is row-level security: `is_owner()` in `public`, the signed-in user's id in `fortoday`.
- Text from the calendar, Discogs and bank files is written by strangers.

## So
- A new table gets RLS **and** the owner policy in the same change (add it to both lists in `schema.sql`).
- A secret goes in a Supabase function's secrets, and the function checks `isOwner` before answering.
- The Discogs token can change the collection. The browser only sends which field and what value; `morning` does the writing.
- `esc()` on every value put into an HTML string; otherwise use `el()`.
- The Google key belongs to a robot account that can only reach the one calendar shared with it. `morning` checks every event the browser sends before passing it on.
- YouTube runs only inside its own frame. Never load its script on the page: it could read the sign-in.
- `reminder` accepts unsigned calls on purpose: it can send at most one fixed reminder a day.

## Not worth effort
Several users, roles, rate limits, someone holding the unlocked phone. Keep the code simple instead.
