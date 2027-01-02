# Today

Habits, to-dos, lists and money in one home-screen app. Vanilla HTML/CSS/JS + Supabase. Hosted on GitHub Pages.

- **Today:** habits, tasks, calendar, weather, record of the day. Swipe between days, hold a task to edit it.
- **Lists:** everything else. The sun sends an item to Today.
- **Money:** this month, savings, categories, and N26 CSV import.
- **Record of the day:** a random playable record from the Discogs collection that still misses its genre or notes; what you fill in is saved to Discogs.

Changes are applied locally first and sent when online (`core.js`). Bank data and
the personal sorting rules live only in the private `money` table; this repo is
public, so never commit them. `money-engine.js` is generic on purpose.

## Setup (one-time)

1. Create a free project at https://supabase.com.
2. In the Supabase dashboard → SQL editor → paste `schema.sql` → Run.
3. Settings → API → copy the **Project URL** and **anon public key** into `config.js`.
4. Open `index.html` locally to verify, or deploy via GitHub Pages.

## Sign-in

The app signs in with an emailed 6-digit code (Supabase Auth, free tier), and
the database only answers to emails listed in `allowed_users` (see the end of
`schema.sql`). One-time setup in the Supabase dashboard:

1. **SQL editor:** run `schema.sql`, then add your email:
   `insert into allowed_users (email) values ('you@example.com');`
2. **Authentication → Users → Add user → Create new user:** your email, any
   password, tick "Auto Confirm User".
3. **Authentication → Sign In / Providers:** turn off "Allow new users to sign up".
4. **Authentication → Emails → Magic Link** template: put the code in the body,
   e.g. `<p>Your Habits code: <strong>{{ .Token }}</strong></p>`.
   (A code rather than a link, because a link would open Safari instead of the
   home-screen app.)

## Database updates

When `SUPABASE_ACCESS_TOKEN` is set (below), every deploy also runs `schema.sql`
against the database through the Supabase Management API. The file is
idempotent, so new tables (e.g. `money`)
appear on their own. Without the token, paste `schema.sql` into the SQL editor.

## Supabase functions (free tier)

- `morning`: calendar (iCal) and record of the day for Today,
  fetched server-side because browsers can't read them directly.
- `reminder`: the 23:00 push notification when habits are left unticked.

The GitHub Pages workflow deploys both once these repo secrets exist
(Settings → Secrets and variables → Actions):

- `SUPABASE_ACCESS_TOKEN`: create one at https://supabase.com/dashboard/account/tokens
- `JULIEN_CALENDAR_ICAL_URL`: Google Calendar → Settings → your calendar →
  "Secret address in iCal format" (pushed to the function as its `ICAL_URL` secret)
- `DISCOGS_USERNAME`, `DISCOGS_TOKEN`: record of the day (discogs.com → Settings → Developers);
  passed to the function only, never to the website
- `SUPABASE_URL`: already used for `config.js`

### Planned tasks in Google Calendar

Once, for the calendar the tasks should go to:

1. https://console.cloud.google.com: make a project, turn on the **Google Calendar API**, then
   IAM & Admin → Service Accounts → create one (no roles needed) → Keys → Add key → JSON.
2. Google Calendar on a computer → Settings → your calendar → Share with specific people →
   add the service account's address (`…@….iam.gserviceaccount.com`) with "Make changes to events".
3. Supabase → Edge Functions → Secrets: `GOOGLE_CALENDAR_ID` (for your main calendar, your Google
   address) and `GOOGLE_SERVICE_ACCOUNT` (everything in the JSON file). Then delete the file.

Without these the tasks still work, and the app says it couldn't reach your calendar.

Manual alternative:

```sh
npx supabase login
npx supabase functions deploy --project-ref <ref> --no-verify-jwt --use-api
npx supabase secrets set --project-ref <ref> ICAL_URL='<secret ical url>'
```

`<ref>` is the subdomain of your Supabase URL.

### Reminder schedule

In the SQL editor (replace `<ref>`), once:

```sql
create extension if not exists pg_cron;
create extension if not exists pg_net;
select cron.schedule('habits-reminder', '*/15 21,22 * * *', $$
  select net.http_post(
    url := 'https://<ref>.supabase.co/functions/v1/reminder',
    headers := '{"Content-Type": "application/json"}'::jsonb,
    body := '{}'::jsonb
  )
$$);
```

The schedule is in UTC and covers 23:00 Berlin in both summer and winter time;
the function only sends at 23:00 local time, at most once a day. Then turn the
reminder on from Today → settings (on iPhone, from the home-screen app).

## Home-screen widget (iOS)

A large widget with one tappable square per habit, built with the free
Scriptable app. Setup is in [`widget/README.md`](widget/README.md).

## Local dev

Just open `index.html` in a browser, or:

```sh
python3 -m http.server 8000
```

## Checks

`node tools/verify/run.js` opens the app with invented data and tests it (needs Playwright). Guidance for changes is in `CLAUDE.md` and `docs/`.

## Deploy

Repo is served from `main` branch root via GitHub Pages.
