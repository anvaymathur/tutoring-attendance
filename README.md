# Tutoring Attendance

Self-service attendance for a tutoring program. Tutors and students open the web page, type the daily code from the whiteboard, and sign themselves in. Sign-ins are written straight into the tutor hour log in Google Sheets, volunteer hours add up through the sheet's own formula, and a coordinator dashboard shows who is (and isn't) showing up.

## Where the data lives

**The Google Sheet is the database.** There is no separate database server: every sign-in reads and writes the spreadsheet directly, so the sheet and the dashboard can never disagree, and you can keep editing the sheet by hand.

Which sheet is used is chosen on the dashboard under **Sheet settings** by pasting its link. The app remembers the choice on the spreadsheet itself (as a private Drive property only the app can see), so there's nothing else to store. `GOOGLE_SHEET_ID` is only a fallback for when no sheet has been chosen there.

When the Google settings are missing (for example when you run the app on your own computer to try it out), the app saves to a file, `.data/sheets.json`, in the project folder instead. That file stays on that computer and is never uploaded to GitHub.

## The spreadsheet format

The app works with the **Weekly Log** tab of the tutor hour log as it is:

| Hours | Day of the Week and Assigned Tutors | Email | Tutoring Grade | 1 on 1 Tutoring | Sep 28 - Oct 2 | Oct 5 - Oct 9 | … | Extra Hours |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Tuesday | | | | | 4 | 5 | … | |
| `=SUMOFHOURS(E3:Q3, R3)` | Name | email | 12 | YES | P | A | … | |
| Thursday | | | | | 4 | 5 | … | |
| … | | | | | | | | |

- A row whose first cell is a weekday name starts that day's section; the tutors assigned to that day follow it.
- One column per week, labelled like `Nov 9 - Nov 13`. Cells hold `P` (present), `A` (absent), `N` (notified absence), `.` or `N/A`.
- Columns are found by their header text, so they can be reordered. Notes in names such as `- Exec` or `(first 2 weeks thursday)` are ignored when matching.

The app also keeps four tabs of its own in the same spreadsheet and creates them if they're missing: `Student Log` (see below), `Sign-in Log` (every sign-in with a timestamp), `Codes` (daily codes) and `Closed Weeks` (which weeks have had absences filled in).

### Student Log

Students are drop-in, so instead of a fixed roster the `Student Log` tab records who came each day. Every day gets a Name/Email column pair, added the first time a student signs in that day:

| Nov 16 - Nov 20 | | | |
| --- | --- | --- | --- |
| **Tue, Nov 17, 2026** | | **Thu, Nov 19, 2026** | |
| *12 students* | | *9 students* | |
| **Name** | **Email** | **Name** | **Email** |
| Ava Chen | ava@example.com | Leo Brown | |
| … | | … | |

The week label spans that week's days, the count under each day is a live formula, and each student who signs in goes on the next row down. The four header rows stay frozen while scrolling. (A `Students` tab from an earlier version of the app is left as it was and no longer used.)

## What happens when someone signs in

**Tutors**

1. The typed email is matched against the Email column, then the name against the tutor column (ignoring capitals, spacing, hyphens and the notes above).
2. Their cell for the current week is set to `P`. The Hours formula does the rest.
3. If the name is close but not exact ("Sam Lee" vs "Sam L", or "Lee Sam"), they're asked "Is this you?" rather than being added twice.
4. If they aren't on the log, they're added at the end of today's day section (or the first section if today has none), in a blank formatted row if there is one, otherwise a new row, with their name, email, the hours formula and `P` for this week only. Earlier weeks are left blank.
5. Extra hours are never added automatically. If a tutor who is already present this week signs in on another day, they're told to talk to an exec, and the visit is noted in the Sign-in Log (and today's list on the dashboard) so an exec can add the hour. Signing in twice on one day does nothing.
6. If the sheet has no column for the current week yet, one is inserted before Extra Hours and the Hours formulas are extended to cover it.

**Students** are added to today's list in the `Student Log`: name and email (email optional). Someone already on today's list (same email, or same name if there's no email) isn't added twice. There's no roster to match against and no "Is this you?" step; the sign-in page tells them how many visits they've made so far.

## End of each week

At the end of each Friday, every tutor with a blank cell for that week is marked `A`. To avoid filling in absences that didn't happen:

- a day's section is skipped if nobody in it was present that week (no session, e.g. a holiday);
- only weeks in which the app recorded at least one tutor sign-in are closed, so older hand-kept weeks are never rewritten;
- tutors who joined in a later week are skipped;
- existing marks (`P`, `N`, `.` …) are never overwritten.

On Vercel this runs early every Saturday morning (06:00 UTC, about 1–2 a.m. Toronto time) from the schedule in `vercel.json` (set `CRON_SECRET`). It also runs the next time someone opens the dashboard, so it still happens without the schedule.

## Coordinator dashboard (`/admin`)

- **Today's code** — generated automatically each day; show it full screen, replace it, or share the QR code.
- **Signed in today** — live list, and which of today's assigned tutors haven't arrived.
- **Mark someone present by hand** — for anyone without a phone.
- **Add tutor** — adds a tutor (day, grade, 1 on 1) to the hour log without marking attendance. Students don't need adding.
- **Tutors** — hours, attendance rate, last week attended and a status, filterable by day. *Not showing up* means absent without notice for the last two or more weeks, or for more than 40% of their weeks; *Inconsistent* means more than 20%. Notified absences (`N`) don't count against anyone.
- **Tutor attendance sheet** — the tutor log as a grid you can edit. Click any cell to set `P`, `A`, `N`, `.`, `N/A` or clear it, and type in **Extra hours** to credit extra sessions. Every change is written straight to the Google Sheet.
- **Students** — today's count, visits this week, total visits and how many different students have come; each day's list of names and emails (with ✕ to remove a duplicate or mistaken sign-in); and the students who come most often.
- **Sheet settings** — switch to a different Google Sheet by pasting its link, or set up a new one (see below).
- **Download CSV** for tutors, or for students (one row per visit: date, week, name, email).

## Starting a new sheet (e.g. next semester)

1. Create a blank Google Sheet.
2. **Share** it with the service account's email (shown in Sheet settings, with a Copy button) as an **Editor**.
3. In the dashboard, open **Sheet settings**, paste the sheet's link and click **Connect**.
4. The app sees the sheet is blank and offers to set it up. Pick the **first week** and **last week** of the term (any day in each week; the app uses that week's Monday) and the session days. There's one column for every week in between, labelled like `Jan 4 - Jan 8`.
5. Click **Format sheet and use it**. In a few seconds the sheet gets the same layout as the original hour log: day sections with numbered weeks, P/A/N dropdowns, green/yellow/red attendance colours, pink executives (any name ending in `- Exec`), grade shading, the legend, Hours formulas, an Extra Hours column, a Past tutors tab and the app's own tabs. Sign-ins go to it from then on.
6. The new sheet starts with **no tutors**, since none are confirmed at the start of a term. Add them with **+ Add member**, or they're added under their day the first time they sign in. Each day has 15 blank formatted rows that fill up first.

Tutors can't sign in before the term's first week (they're told when it starts), so testing early doesn't add stray columns. If a session happens after the last week, or in a week left out, a column for that week is added in date order.

The Hours column uses `=COUNTIF(…,"P")+N(extra)` rather than the `SUMOFHOURS` named function, because Google doesn't let apps create named functions. It gives the same result. A sheet that already has a `Weekly Log` with content is never reformatted.

## Setup

### 1. Google Sheets access

1. In [Google Cloud Console](https://console.cloud.google.com/), create a project and enable the **Google Sheets API** and the **Google Drive API** (Drive is used to remember which sheet is connected).
2. Go to **IAM & Admin → Service Accounts**, create a service account, then **Keys → Add key → JSON**. A JSON file downloads.
3. Open your tutor hour log in Google Sheets and **Share** it with the service account's email address (`...@...iam.gserviceaccount.com`) as an **Editor**.
4. After deploying, connect the sheet from the dashboard (**Sheet settings** → paste link). Alternatively set `GOOGLE_SHEET_ID` to the ID in its URL: `docs.google.com/spreadsheets/d/<THIS PART>/edit`.

### 2. Environment variables

Copy `.env.example` to `.env.local` and fill it in:

| Variable | Notes |
| --- | --- |
| `ADMIN_PASSWORD` | Password for `/admin`. |
| `GOOGLE_SHEET_ID` | Optional. Sheet to use until one is connected from the dashboard. |
| `GOOGLE_SERVICE_ACCOUNT_EMAIL` | `client_email` in the JSON key file. |
| `GOOGLE_PRIVATE_KEY` | `private_key` in the JSON key file, in quotes, keeping the `\n` sequences. |
| `CRON_SECRET` | Random string. Lets Vercel run the weekly job. |
| `TUTOR_TAB` | Optional. Name of the tutor log tab. Default `Weekly Log`. |
| `TIMEZONE` | Optional. Decides when "today" rolls over. Default `America/New_York`. |
| `HOURS_PER_SESSION` | Optional. Default `1`. |
| `ORG_NAME` | Optional. Title shown on the pages. |
| `SESSION_SECRET` | Optional. Random string for signing the admin cookie. |

### 3. Run locally

```bash
npm install
npm run dev
```

Open http://localhost:3000. Without the Google variables the app uses `.data/sheets.json`. To load a downloaded copy of the hour log into that file:

```bash
python scripts/import_xlsx.py "path/to/TUTORS hour log.xlsx"
```

### 4. Deploy to Vercel

1. Import this repository at [vercel.com/new](https://vercel.com/new).
2. Add the environment variables from step 2 in **Project → Settings → Environment Variables**.
3. Deploy. Share the site URL (or the QR code on the dashboard) with tutors and students.

## Notes

- Week labels have no year. Columns are read left to right in date order (so "Dec 14 - Dec 18" then "Jan 4 - Jan 8" crosses into the next year), and the whole term is placed in the year that puts it on, or closest to, today.
- If two columns cover the same week, sign-ins go to the first one.
- Google limits writes to about 60 per minute per service account. The app retries automatically, so a large rush signs in slightly slower rather than failing.
- The daily code keeps people from signing in from home. Anyone in the room can still type someone else's name, so the Sign-in Log is there for spot checks.

## Tech

Next.js (App Router) · TypeScript · Tailwind CSS · Google Sheets API
