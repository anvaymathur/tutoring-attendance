# Tutoring Attendance

Self-service attendance for a tutoring program. Tutors and students open the web page, type the daily code from the whiteboard, and sign themselves in. Every sign-in is written straight to a Google Sheet, tutors earn volunteer hours automatically, and a coordinator dashboard shows who is (and isn't) showing up.

## How it works

**Sign-in page (`/`)** — enter today's code, choose student or tutor, type your name and email.

- The name and email are looked up in the Google Sheet. Email is matched first, then name (ignoring capitals and extra spaces).
- If the person is found, today's column is marked `Present` on their row.
- If they aren't found, a new row is added with their name and email, marked present for today. Earlier dates are left untouched.
- A near-miss name ("Jordon Lee" vs "Jordan Lee") asks "Is this you?" instead of silently creating a duplicate.
- Tutors must give an email; it's optional for students. The phone remembers the name and email for next time.
- Signing in twice on the same day does nothing.

**Coordinator dashboard (`/admin`)** — password protected.

- **Today's code**: a new 5-character code is generated automatically each day. Show it full screen for a projector, or replace it with "New code". There's also a QR code that opens the sign-in page.
- **Signed in today**: live list (refreshes every 15 seconds), counts, and which regular tutors haven't arrived yet.
- **Mark someone present by hand** for anyone without a phone.
- **Tutors**: attendance rate, volunteer hours, last attended, and a status. A tutor is flagged **Not showing up** when they've missed the last two or more sessions or attended fewer than 60% since joining, and **Inconsistent** below 80%.
- **Students** and a spreadsheet-style **Attendance sheet** view.
- **Download CSV** for tutors or students.

## The Google Sheet

The app creates and maintains four tabs in your spreadsheet:

| Tab | Columns |
| --- | --- |
| `Tutors` | Name, Email, Joined, Total Hours, Sessions Attended, then one column per session date |
| `Students` | Name, Email, Joined, Sessions Attended, then one column per session date |
| `Sign-in Log` | Timestamp, Date, Name, Email, Role, Note |
| `Codes` | Date, Code, Created |

- Each session adds a date column (e.g. `2026-11-15`); attendees get `Present`.
- *Total Hours* and *Sessions Attended* are sheet formulas, so they stay right if you edit cells by hand.
- You can type `Excused` in a cell and that session won't count against the person.
- **Bringing an existing roster:** paste names into the `Name` column (and emails into `Email`) of the `Tutors` / `Students` tabs, keeping the header row as above. They'll be matched when those people sign in.
- A session "exists" once at least one person signs in that day.

## Setup

### 1. Google Sheets access

1. In [Google Cloud Console](https://console.cloud.google.com/), create a project and enable the **Google Sheets API**.
2. Go to **IAM & Admin → Service Accounts**, create a service account, then **Keys → Add key → JSON**. A JSON file downloads.
3. Create (or open) your Google Sheet and **Share** it with the service account's email address (`...@...iam.gserviceaccount.com`) as an **Editor**.
4. Copy the sheet ID from its URL: `docs.google.com/spreadsheets/d/<THIS PART>/edit`.

### 2. Environment variables

Copy `.env.example` to `.env.local` and fill it in:

| Variable | Notes |
| --- | --- |
| `ADMIN_PASSWORD` | Password for `/admin`. |
| `GOOGLE_SHEET_ID` | From step 4 above. |
| `GOOGLE_SERVICE_ACCOUNT_EMAIL` | `client_email` in the JSON key file. |
| `GOOGLE_PRIVATE_KEY` | `private_key` in the JSON key file, in quotes, keeping the `\n` sequences. |
| `TIMEZONE` | Optional. Decides when "today" rolls over. Default `America/New_York`. |
| `HOURS_PER_SESSION` | Optional. Default `1`. |
| `ORG_NAME` | Optional. Title shown on the pages. |
| `SESSION_SECRET` | Optional. Random string for signing the admin cookie. |

### 3. Run locally

```bash
npm install
npm run dev
```

Open http://localhost:3000. Without the Google variables the app saves to `.data/sheets.json` instead, which is handy for trying it out but is not for production.

### 4. Deploy to Vercel

1. Import this repository at [vercel.com/new](https://vercel.com/new).
2. Add the environment variables from step 2 in **Project → Settings → Environment Variables**.
3. Deploy. Share the site URL (or the QR code on the dashboard) with tutors and students.

## Notes

- Google limits writes to about 60 per minute per service account. The app retries automatically when it hits the limit, so a large rush signs in slightly slower rather than failing.
- The daily code keeps people from signing in from home. Anyone in the room can still type someone else's name, so the sign-in log (with timestamps) is there for spot checks.

## Tech

Next.js (App Router) · TypeScript · Tailwind CSS · Google Sheets API
