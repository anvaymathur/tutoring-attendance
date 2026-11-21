"use client";

import QRCode from "qrcode";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { Mark, Overview, Person, PersonStatus, Roster } from "@/lib/attendance";

type Sheet = { mode: "local" | "google"; id: string | null; url: string | null; serviceEmail: string | null };
type Data = Overview & { sheet: Sheet };
type Role = "tutor" | "student";
type Reload = () => Promise<void>;

const card = "rounded-2xl border border-slate-200 bg-white shadow-sm";
const field =
  "rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-indigo-500 focus:ring-4 focus:ring-indigo-100";
const btn = "rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium hover:bg-slate-50 disabled:opacity-60";
const primary = "rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-60";

const STATUS: Record<PersonStatus, { label: string; cls: string; order: number }> = {
  "at-risk": { label: "Not showing up", cls: "bg-rose-100 text-rose-700", order: 0 },
  inconsistent: { label: "Inconsistent", cls: "bg-amber-100 text-amber-800", order: 1 },
  reliable: { label: "Reliable", cls: "bg-emerald-100 text-emerald-700", order: 2 },
  new: { label: "New", cls: "bg-slate-100 text-slate-600", order: 3 },
};

const MARK: Record<Mark, { word: string; dot: string }> = {
  P: { word: "present", dot: "bg-emerald-500" },
  A: { word: "absent", dot: "bg-rose-400" },
  N: { word: "notified absence", dot: "bg-sky-300" },
  "": { word: "nothing recorded", dot: "bg-slate-100" },
};

/** "2026-11-15" -> "11/15"; "Nov 9 - Nov 13" -> "Nov 9". */
const shortSession = (s: string) => {
  const iso = /^\d{4}-(\d{2})-(\d{2})$/.exec(s);
  return iso ? `${Number(iso[1])}/${Number(iso[2])}` : s.split(/\s*[-–—]\s*/)[0];
};
const longDate = (d: string) =>
  new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });

async function post(url: string, body: object) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return { ok: res.ok, data: await res.json().catch(() => ({})) };
}

export default function AdminDashboard({ orgName }: { orgName: string }) {
  const [data, setData] = useState<Data | null>(null);
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [needsSheet, setNeedsSheet] = useState(false);
  const [showSheet, setShowSheet] = useState(false);
  const [authed, setAuthed] = useState<boolean | null>(null);
  const [loadError, setLoadError] = useState("");

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/overview", { cache: "no-store" });
      if (res.status === 401) {
        setAuthed(false);
        return;
      }
      const body = await res.json();
      setAuthed(true);
      if (body.sheet) setSheet(body.sheet);
      if (!res.ok) {
        setLoadError(body.message || "Something went wrong.");
        return;
      }
      setLoadError("");
      setNeedsSheet(Boolean(body.needsSheet));
      setData(body.needsSheet ? null : body);
    } catch {
      setLoadError("No connection — retrying…");
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
    const id = setInterval(() => {
      if (document.visibilityState === "visible") load();
    }, 15000);
    return () => clearInterval(id);
  }, [load]);

  if (authed === false) return <Login orgName={orgName} onDone={load} />;

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-6 sm:py-8">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">{orgName}</h1>
          <p className="text-sm text-slate-500">{data ? longDate(data.date) : "Loading…"}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {sheet?.url && (
            <a href={sheet.url} target="_blank" rel="noreferrer" className={btn}>
              Open Google Sheet ↗
            </a>
          )}
          {sheet?.mode === "google" && (
            <button className={btn} onClick={() => setShowSheet((v) => !v)} aria-expanded={showSheet}>
              Sheet settings
            </button>
          )}
          <a href="/" target="_blank" className={btn}>
            Sign-in page ↗
          </a>
          <button
            className={btn}
            onClick={async () => {
              await fetch("/api/admin/logout", { method: "POST" });
              setData(null);
              setAuthed(false);
            }}
          >
            Log out
          </button>
        </div>
      </header>

      {loadError && (
        <p role="alert" className="mt-4 rounded-xl bg-rose-50 px-4 py-3 text-sm text-rose-700">
          {loadError}
        </p>
      )}
      {sheet?.mode === "local" && (
        <p className="mt-4 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-800">
          Google Sheets isn&apos;t connected, so data is being saved to a local file on this computer only. Add the
          Google settings (see the README) to sync with your spreadsheet.
        </p>
      )}

      {sheet?.mode === "google" && (showSheet || needsSheet) && (
        <SheetSettings
          sheet={sheet}
          required={needsSheet}
          onClose={() => setShowSheet(false)}
          onConnected={async () => {
            // Keep the panel open so its confirmation stays visible.
            setShowSheet(true);
            await load();
          }}
        />
      )}

      {data && (
        <>
          <Today data={data} reload={load} />
          <Rosters data={data} reload={load} />
        </>
      )}
    </div>
  );
}

const DAY_NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

const ymd = (d: Date) =>
  `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;

/** Monday of the week containing `date` (YYYY-MM-DD), shifted by `addWeeks`. */
function mondayOf(date: string, addWeeks = 0): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7) + addWeeks * 7);
  return ymd(d);
}

/** Today in local time, as YYYY-MM-DD. */
function todayLocal(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** "Sep 28 – Oct 2" for the Monday-to-Friday week starting on `monday`. */
function weekRange(monday: string): string {
  const fmt = (s: string) =>
    new Date(`${s}T00:00:00Z`).toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone: "UTC" });
  const friday = new Date(`${monday}T00:00:00Z`);
  friday.setUTCDate(friday.getUTCDate() + 4);
  return `${fmt(monday)} – ${fmt(ymd(friday))}`;
}

type Setup = { title: string; currentDays: string[] };

function SheetSettings({
  sheet,
  required,
  onClose,
  onConnected,
}: {
  sheet: Sheet;
  required: boolean;
  onClose: () => void;
  onConnected: () => Promise<void>;
}) {
  const [link, setLink] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const [shareWith, setShareWith] = useState<string | null>(null);
  const [setup, setSetup] = useState<Setup | null>(null);
  const [firstWeek, setFirstWeek] = useState(() => mondayOf(todayLocal()));
  const [lastWeek, setLastWeek] = useState(() => mondayOf(todayLocal(), 11));
  const [days, setDays] = useState<string[]>(["Tuesday", "Thursday"]);
  const [copied, setCopied] = useState(false);

  const firstMonday = firstWeek ? mondayOf(firstWeek) : "";
  const lastMonday = lastWeek ? mondayOf(lastWeek) : "";
  const weekTotal =
    firstMonday && lastMonday ? Math.round((Date.parse(lastMonday) - Date.parse(firstMonday)) / (7 * 86_400_000)) + 1 : 0;
  const weeksValid = weekTotal >= 1 && weekTotal <= 52;

  async function connect() {
    setBusy(true);
    setError("");
    setDone("");
    setShareWith(null);
    setSetup(null);
    const { data: r } = await post("/api/admin/sheet", { link });
    setBusy(false);
    if (r.status === "connected") {
      setDone(`Connected to “${r.title}”. Sign-ins now go to this sheet.`);
      await onConnected();
    } else if (r.status === "no-access") setShareWith(r.serviceEmail);
    else if (r.status === "needs-setup") {
      setSetup(r);
      if (r.currentDays?.length) setDays(r.currentDays);
    } else setError(r.message || "Couldn't connect to that sheet.");
  }

  async function format() {
    setBusy(true);
    setError("");
    const { data: r } = await post("/api/admin/sheet/setup", { link, firstWeek, lastWeek, days });
    setBusy(false);
    if (!r.ok) return setError(r.message || "Couldn't format the sheet.");
    setSetup(null);
    setDone(
      `“${r.title}” is formatted with ${r.weeks} week${r.weeks === 1 ? "" : "s"} and connected. ` +
        "Add tutors with “+ Add member”, or they'll be added under their day when they first sign in.",
    );
    await onConnected();
  }

  return (
    <section className={`${card} mt-4 p-6`}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="font-semibold">{required ? "Connect your attendance sheet" : "Sheet settings"}</h2>
          <p className="mt-0.5 text-sm text-slate-500">
            {sheet.url ? (
              <>
                Currently using{" "}
                <a href={sheet.url} target="_blank" rel="noreferrer" className="text-indigo-700 underline-offset-2 hover:underline">
                  this sheet
                </a>
                . Paste a different link to switch.
              </>
            ) : (
              "Paste the link to a Google Sheet. It can be your existing hour log, or a new blank sheet that the app will set up for you."
            )}
          </p>
        </div>
        {!required && (
          <button onClick={onClose} className="text-sm text-slate-500 hover:text-slate-800">
            Close
          </button>
        )}
      </div>

      {sheet.serviceEmail && (
        <div className="mt-4 rounded-lg bg-slate-50 px-4 py-3 text-sm">
          <p className="text-slate-600">
            Before connecting, open the sheet, click <span className="font-medium">Share</span>, and add this address as
            an <span className="font-medium">Editor</span>:
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <code className="rounded bg-white px-2 py-1 text-xs break-all text-slate-800 ring-1 ring-slate-200">
              {sheet.serviceEmail}
            </code>
            <button
              type="button"
              className="text-xs font-medium text-indigo-700 hover:underline"
              onClick={async () => {
                await navigator.clipboard.writeText(sheet.serviceEmail!);
                setCopied(true);
                setTimeout(() => setCopied(false), 1500);
              }}
            >
              {copied ? "Copied" : "Copy"}
            </button>
          </div>
        </div>
      )}

      <form
        className="mt-4 flex flex-wrap gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          connect();
        }}
      >
        <input
          aria-label="Google Sheet link"
          required
          placeholder="https://docs.google.com/spreadsheets/d/…"
          value={link}
          onChange={(e) => setLink(e.target.value)}
          className={`${field} min-w-64 flex-1`}
        />
        <button disabled={busy} className={primary}>
          {busy && !setup ? "Checking…" : "Connect"}
        </button>
      </form>

      {shareWith && (
        <p role="alert" className="mt-3 rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-900">
          The app can&apos;t open that sheet yet. Share it with <span className="font-medium break-all">{shareWith}</span>{" "}
          as an Editor, then click Connect again.
        </p>
      )}
      {error && (
        <p role="alert" className="mt-3 rounded-lg bg-rose-50 px-4 py-3 text-sm text-rose-700">
          {error}
        </p>
      )}
      {done && (
        <p role="status" className="mt-3 rounded-lg bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          {done}
        </p>
      )}

      {setup && (
        <form
          className="mt-4 rounded-xl border border-indigo-100 bg-indigo-50/50 p-4"
          onSubmit={(e) => {
            e.preventDefault();
            format();
          }}
        >
          <p className="text-sm font-semibold">Set up “{setup.title}” as a tutor hour log</p>
          <p className="mt-0.5 text-xs text-slate-500">
            Adds the Weekly Log (day sections, a column per week, P/A/N dropdowns, grade and exec colours, legend), a Past
            tutors tab and the app&apos;s own tabs. It starts with no tutors: add them with “+ Add member”, or they&apos;re
            added under their day the first time they sign in. Anything already in other tabs is left alone.
          </p>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <label className="text-sm">
              <span className="mb-1 block font-medium">First week</span>
              <input
                type="date"
                required
                value={firstWeek}
                onChange={(e) => setFirstWeek(e.target.value)}
                className={`${field} w-full`}
              />
              {firstMonday && <span className="mt-1 block text-xs text-slate-500">Week of {weekRange(firstMonday)}</span>}
            </label>
            <label className="text-sm">
              <span className="mb-1 block font-medium">Last week</span>
              <input
                type="date"
                required
                min={firstWeek || undefined}
                value={lastWeek}
                onChange={(e) => setLastWeek(e.target.value)}
                className={`${field} w-full`}
              />
              {lastMonday && <span className="mt-1 block text-xs text-slate-500">Week of {weekRange(lastMonday)}</span>}
            </label>
          </div>
          <p className={`mt-2 text-sm ${weeksValid ? "text-slate-600" : "text-rose-700"}`} role="status">
            {weekTotal < 1
              ? "The last week must be on or after the first week."
              : weekTotal > 52
                ? `That's ${weekTotal} weeks; the most is 52.`
                : `${weekTotal} week column${weekTotal === 1 ? "" : "s"}, one per week. Pick any day in a week; it's counted from that week's Monday.`}
          </p>
          <fieldset className="mt-3 text-sm">
            <legend className="mb-1 font-medium">Session days</legend>
            <div className="flex flex-wrap gap-2">
              {DAY_NAMES.map((d) => (
                <label key={d} className="flex items-center gap-1.5 rounded-lg bg-white px-2.5 py-1.5 ring-1 ring-slate-200">
                  <input
                    type="checkbox"
                    checked={days.includes(d)}
                    onChange={(e) =>
                      setDays((prev) => (e.target.checked ? DAY_NAMES.filter((x) => x === d || prev.includes(x)) : prev.filter((x) => x !== d)))
                    }
                  />
                  {d}
                </label>
              ))}
            </div>
          </fieldset>
          <button disabled={busy || days.length === 0 || !weeksValid} className={`${primary} mt-4`}>
            {busy ? "Formatting… (about 15 seconds)" : "Format sheet and use it"}
          </button>
        </form>
      )}
    </section>
  );
}

function Login({ orgName, onDone }: { orgName: string; onDone: () => void }) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <main className="flex flex-1 items-center justify-center px-4 py-12">
      <form
        className={`${card} w-full max-w-sm space-y-4 p-6`}
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError("");
          const res = await post("/api/admin/login", { password });
          setBusy(false);
          if (res.ok) onDone();
          else setError(res.data.message || "Couldn't log in.");
        }}
      >
        <div>
          <h1 className="text-lg font-semibold">{orgName}</h1>
          <p className="text-sm text-slate-500">Coordinator dashboard</p>
        </div>
        <div>
          <label htmlFor="pw" className="mb-1.5 block text-sm font-medium">
            Password
          </label>
          <input
            id="pw"
            type="password"
            autoFocus
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className={`${field} w-full py-2.5`}
          />
        </div>
        {error && (
          <p role="alert" className="text-sm text-rose-700">
            {error}
          </p>
        )}
        <button disabled={busy} className={`${primary} w-full py-2.5`}>
          {busy ? "Checking…" : "Log in"}
        </button>
      </form>
    </main>
  );
}

function Today({ data, reload }: { data: Data; reload: Reload }) {
  const [qr, setQr] = useState("");
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [big, setBig] = useState(false);

  useEffect(() => {
    const origin = window.location.origin;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setUrl(origin.replace(/^https?:\/\//, ""));
    QRCode.toDataURL(origin, { margin: 1, width: 480 }).then(setQr).catch(() => {});
  }, []);

  const tutorsIn = data.today.filter((t) => t.role === "Tutor").length;
  const studentsIn = data.today.length - tutorsIn;
  // Tutors assigned to today's day who haven't been marked present this week.
  const weekIndex = data.tutors.sessions.indexOf(data.currentWeek);
  const missingTutors =
    data.today.length > 0
      ? data.tutors.people.filter((p) => p.day === data.weekday && (weekIndex < 0 || p.marks[weekIndex] !== "P"))
      : [];

  async function newCode() {
    if (!window.confirm("Replace today's code? The current one will stop working.")) return;
    setBusy(true);
    await fetch("/api/admin/code", { method: "POST" });
    await reload();
    setBusy(false);
  }

  if (big) {
    return (
      <div
        className="fixed inset-0 z-50 flex cursor-pointer flex-col items-center justify-center gap-8 bg-white p-6 text-center"
        onClick={() => setBig(false)}
      >
        <p className="text-2xl text-slate-500">
          Go to <span className="font-semibold text-slate-900">{url}</span> and enter
        </p>
        <p className="font-mono text-[18vw] leading-none font-bold tracking-widest text-indigo-700">{data.code}</p>
        {qr && <img src={qr} alt="QR code for the sign-in page" className="h-56 w-56" />}
        <p className="text-sm text-slate-400">Click anywhere to close</p>
      </div>
    );
  }

  return (
    <section className="mt-6 grid gap-4 lg:grid-cols-[minmax(0,22rem)_1fr]">
      <div className={`${card} p-6`}>
        <h2 className="text-sm font-medium text-slate-500">Today&apos;s code</h2>
        <p className="mt-2 font-mono text-5xl font-bold tracking-[0.2em] text-indigo-700">{data.code}</p>
        <p className="mt-2 text-sm text-slate-500">
          Write this on the whiteboard. It only works today and a new one is created automatically each day.
        </p>
        <div className="mt-4 flex flex-wrap gap-2">
          <button className={btn} onClick={() => setBig(true)}>
            Show full screen
          </button>
          <button className={btn} onClick={newCode} disabled={busy}>
            New code
          </button>
        </div>
        {qr && (
          <div className="mt-5 flex items-center gap-4 border-t border-slate-100 pt-5">
            <img src={qr} alt="QR code for the sign-in page" className="h-24 w-24 rounded-lg border border-slate-200" />
            <p className="text-sm text-slate-500">
              Scan to open the sign-in page
              <br />
              <span className="font-medium break-all text-slate-800">{url}</span>
            </p>
          </div>
        )}
      </div>

      <div className={`${card} flex flex-col p-6`}>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h2 className="text-sm font-medium text-slate-500">
            Signed in today
            {data.currentWeek && <span className="ml-2 text-slate-400">· week of {data.currentWeek}</span>}
          </h2>
          <div className="flex gap-5 text-sm">
            <Stat n={tutorsIn} label="tutors" />
            <Stat n={studentsIn} label="students" />
          </div>
        </div>

        <div className="mt-3 max-h-64 flex-1 overflow-y-auto">
          {data.today.length === 0 ? (
            <p className="py-8 text-center text-sm text-slate-400">Nobody has signed in yet today.</p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {data.today.map((t, i) => (
                <li key={i} className="flex items-center justify-between gap-3 py-2 text-sm">
                  <span className="min-w-0 truncate">
                    <span className="font-medium">{t.name}</span>
                    <span className="ml-2 text-slate-400">{t.role}</span>
                    {t.note && <span className="ml-2 rounded bg-slate-100 px-1.5 py-0.5 text-xs text-slate-600">{t.note}</span>}
                  </span>
                  <span className="shrink-0 text-slate-400 tabular-nums">{t.time.slice(0, 5)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>

        {missingTutors.length > 0 && (
          <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">
            <span className="font-medium">
              {data.weekday} tutors not here yet ({missingTutors.length}):
            </span>{" "}
            {missingTutors.map((p) => p.name).join(", ")}
          </p>
        )}

        <ManualAdd reload={reload} />
      </div>
    </section>
  );
}

function Stat({ n, label }: { n: number; label: string }) {
  return (
    <span>
      <span className="text-2xl font-semibold tabular-nums">{n}</span> <span className="text-slate-500">{label}</span>
    </span>
  );
}

function ManualAdd({ reload }: { reload: Reload }) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<Role>("tutor");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);

  async function send(extra: object = {}): Promise<void> {
    setBusy(true);
    setMsg("");
    const { ok, data: r } = await post("/api/admin/mark", { name, email, role, ...extra });
    setBusy(false);
    if (r.status === "confirm") {
      const yes = window.confirm(
        `"${r.suggestion}" (${r.detail}) is already on the list. Mark them present?\n\nCancel adds "${name}" as a new person.`,
      );
      return send(yes ? { name: r.suggestion, confirmRow: r.row } : { forceNew: true });
    }
    if (r.status === "error" || !ok) return setMsg(r.message || "Couldn't save.");
    setMsg(
      r.secondDay
        ? `${r.name} is already present this week. To credit an extra session, add it under Extra Hours in the Attendance sheet tab.`
        : r.status === "already"
          ? `${r.name} was already marked present.`
        : `${r.name} marked present${r.isNew ? " and added to the roster" : ""}.`,
    );
    setName("");
    setEmail("");
    await reload();
  }

  return (
    <form
      className="mt-4 border-t border-slate-100 pt-4"
      onSubmit={(e) => {
        e.preventDefault();
        send();
      }}
    >
      <p className="mb-2 text-sm font-medium">Mark someone present by hand</p>
      <div className="flex flex-wrap gap-2">
        <input
          aria-label="Name"
          required
          placeholder="Full name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          className={`${field} min-w-40 flex-1`}
        />
        <input
          aria-label="Email (optional)"
          type="email"
          placeholder="Email (optional)"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          className={`${field} min-w-40 flex-1`}
        />
        <select aria-label="Role" value={role} onChange={(e) => setRole(e.target.value as Role)} className={field}>
          <option value="tutor">Tutor</option>
          <option value="student">Student</option>
        </select>
        <button disabled={busy} className={primary}>
          Mark present
        </button>
      </div>
      {msg && <p className="mt-2 text-sm text-slate-600">{msg}</p>}
    </form>
  );
}

function AddMember({ days, reload, onClose }: { days: string[]; reload: Reload; onClose: () => void }) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [day, setDay] = useState(days[0] ?? "");
  const [grade, setGrade] = useState("");
  const [oneOnOne, setOneOnOne] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  return (
    <form
      className="mx-4 mt-4 rounded-xl border border-indigo-100 bg-indigo-50/50 p-4 sm:mx-6"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setMsg(null);
        const { data: r } = await post("/api/admin/members", { name, email, day, grade, oneOnOne });
        setBusy(false);
        if (!r.ok) return setMsg({ ok: false, text: r.message || "Couldn't add them." });
        setMsg({
          ok: true,
          text: `${r.name} added to the ${day} tutors in the spreadsheet.`,
        });
        setName("");
        setEmail("");
        await reload();
      }}
    >
      <div className="flex items-center justify-between">
        <p className="text-sm font-semibold">Add a tutor</p>
        <button type="button" onClick={onClose} className="text-sm text-slate-500 hover:text-slate-800">
          Close
        </button>
      </div>
      <p className="mt-0.5 text-xs text-slate-500">
        Adds them under their day in the tutor log. Attendance isn&apos;t marked: they sign in as usual. Students don&apos;t
        need adding; they show up in the Students tab when they sign in.
      </p>
      <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-6">
        <input
          aria-label="Full name"
          required
          placeholder="Full name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          className={`${field} lg:col-span-2`}
        />
        <input
          aria-label="Email"
          type="email"
          placeholder="Email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          className={`${field} lg:col-span-2`}
        />
        <select aria-label="Assigned day" required value={day} onChange={(e) => setDay(e.target.value)} className={field}>
          {days.map((d) => (
            <option key={d}>{d}</option>
          ))}
        </select>
        <select aria-label="Tutoring grade" value={grade} onChange={(e) => setGrade(e.target.value)} className={field}>
          <option value="">Grade…</option>
          {["9", "10", "11", "12"].map((g) => (
            <option key={g}>{g}</option>
          ))}
        </select>
        <input
          aria-label="1 on 1 tutoring"
          list="one-on-one-options"
          placeholder="1 on 1 (YES, NO, …)"
          value={oneOnOne}
          onChange={(e) => setOneOnOne(e.target.value)}
          className={`${field} lg:col-span-2`}
        />
        <datalist id="one-on-one-options">
          {["YES", "NO", "-", "GR 9 PROG", "GR 10 PROG"].map((o) => (
            <option key={o} value={o} />
          ))}
        </datalist>
        <button disabled={busy} className={primary}>
          {busy ? "Adding…" : "Add tutor"}
        </button>
      </div>
      {msg && (
        <p role="status" className={`mt-2 text-sm ${msg.ok ? "text-emerald-700" : "text-rose-700"}`}>
          {msg.text}
        </p>
      )}
    </form>
  );
}

function Rosters({ data, reload }: { data: Data; reload: Reload }) {
  const [tab, setTab] = useState<"tutors" | "grid" | "students">("tutors");
  const [day, setDay] = useState("");
  const [query, setQuery] = useState("");
  const [adding, setAdding] = useState(false);

  const tutors = useMemo(
    () => ({ ...data.tutors, people: day ? data.tutors.people.filter((p) => p.day === day) : data.tutors.people }),
    [data.tutors, day],
  );
  const flagged = tutors.people.filter((p) => p.status === "at-risk").length;
  const todayCount = data.students.days.find((d) => d.date === data.date)?.entries.length ?? 0;
  const tabs = [
    { id: "tutors", label: `Tutors (${data.tutors.people.length})` },
    { id: "grid", label: "Tutor attendance sheet" },
    { id: "students", label: `Students (${todayCount} today)` },
  ] as const;
  const pill = (active: boolean) =>
    `rounded-full px-3 py-1 text-sm font-medium ${active ? "bg-indigo-600 text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200"}`;
  const showingTutors = tab !== "students";

  return (
    <section className={`${card} mt-4`}>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-4 pt-3 sm:px-6">
        <div className="flex flex-wrap gap-1" role="tablist">
          {tabs.map((t) => (
            <button
              key={t.id}
              role="tab"
              aria-selected={tab === t.id}
              onClick={() => setTab(t.id)}
              className={`-mb-px border-b-2 px-3 py-2.5 text-sm font-medium ${
                tab === t.id ? "border-indigo-600 text-indigo-700" : "border-transparent text-slate-500 hover:text-slate-800"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2 pb-2">
          <input
            aria-label="Search by name"
            placeholder="Search name…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className={`${field} w-40`}
          />
          <a href={`/api/admin/export?role=${showingTutors ? "tutor" : "student"}`} className={btn}>
            Download CSV
          </a>
          {showingTutors && (
            <button className={primary} onClick={() => setAdding((v) => !v)}>
              + Add tutor
            </button>
          )}
        </div>
      </div>

      {adding && showingTutors && <AddMember days={data.days} reload={reload} onClose={() => setAdding(false)} />}

      {showingTutors && (
        <div className="flex flex-wrap gap-2 px-4 pt-4 sm:px-6">
          {["", ...data.days].map((d) => (
            <button key={d} onClick={() => setDay(d)} aria-pressed={day === d} className={pill(day === d)}>
              {d || "All days"}
            </button>
          ))}
        </div>
      )}

      {tab === "tutors" && flagged > 0 && (
        <p className="mx-4 mt-4 rounded-lg bg-rose-50 px-4 py-3 text-sm text-rose-700 sm:mx-6">
          <span className="font-semibold">
            {flagged} {flagged === 1 ? "tutor isn't" : "tutors aren't"} showing up consistently.
          </span>{" "}
          They&apos;ve been absent without notice for the last two or more weeks, or for more than 40% of their weeks.
        </p>
      )}

      {tab === "tutors" && <PeopleTable roster={tutors} query={query} tutors />}
      {tab === "grid" && (
        <Grid roster={tutors} query={query} role="tutor" canEditExtra={data.canEditExtra} reload={reload} />
      )}
      {tab === "students" && <StudentLogView log={data.students} today={data.date} query={query} reload={reload} />}
    </section>
  );
}

/** "Tue, Nov 17, 2026" -> "Tue, Nov 17" when it's this year. */
const shortDay = (label: string, today: string) => label.replace(new RegExp(`,\\s*${today.slice(0, 4)}$`), "");

function StudentLogView({
  log,
  today,
  query,
  reload,
}: {
  log: Overview["students"];
  today: string;
  query: string;
  reload: Reload;
}) {
  const [showAll, setShowAll] = useState(false);
  const [error, setError] = useState("");
  const [removing, setRemoving] = useState<string | null>(null);
  const q = query.trim().toLowerCase();
  const match = (e: { name: string; email: string }) =>
    !q || e.name.toLowerCase().includes(q) || e.email.toLowerCase().includes(q);
  const days = log.days
    .map((d) => ({ ...d, shown: d.entries.filter(match) }))
    .filter((d) => !q || d.shown.length > 0);
  const visible = showAll ? days : days.slice(0, 8);

  // Visits in the current week (Monday to Sunday).
  const monday = (() => {
    const d = new Date(`${today}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
    return d.toISOString().slice(0, 10);
  })();
  const thisWeek = log.days.filter((d) => d.date >= monday && d.date <= today).reduce((n, d) => n + d.entries.length, 0);
  const todayCount = log.days.find((d) => d.date === today)?.entries.length ?? 0;

  async function remove(date: string, row: number, name: string) {
    if (!window.confirm(`Remove ${name} from this day's list?`)) return;
    setRemoving(`${date}|${row}`);
    setError("");
    const { ok, data: r } = await post("/api/admin/student-entry", { date, row, name });
    if (!ok || !r.ok) setError(r.message || "Couldn't remove them.");
    await reload();
    setRemoving(null);
  }

  if (log.days.length === 0)
    return <Empty text="No students have signed in yet. Each day's list starts with the first student to sign in." />;

  return (
    <div className="p-4 sm:p-6">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          { n: todayCount, label: "today" },
          { n: thisWeek, label: "visits this week" },
          { n: log.totalVisits, label: "visits in total" },
          { n: log.uniqueStudents, label: "different students" },
        ].map((s) => (
          <div key={s.label} className="rounded-xl bg-slate-50 px-4 py-3">
            <div className="text-2xl font-semibold tabular-nums">{s.n}</div>
            <div className="text-sm text-slate-500">{s.label}</div>
          </div>
        ))}
      </div>

      {error && (
        <p role="alert" className="mt-4 rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">
          {error}
        </p>
      )}

      <div className="mt-5 grid gap-6 lg:grid-cols-[1fr_18rem]">
        <div>
          <h3 className="text-sm font-medium text-slate-500">By day</h3>
          {days.length === 0 && <p className="mt-3 text-sm text-slate-400">No one matches that search.</p>}
          <div className="mt-2 space-y-3">
            {visible.map((d) => (
              <details key={d.date} open={d.date === today || Boolean(q)} className="rounded-xl border border-slate-200">
                <summary className="flex cursor-pointer items-center justify-between gap-3 px-4 py-2.5">
                  <span className="font-medium">
                    {shortDay(d.label, today)}
                    {d.date === today && <span className="ml-2 rounded bg-indigo-100 px-1.5 py-0.5 text-xs text-indigo-700">Today</span>}
                  </span>
                  <span className="text-sm text-slate-500 tabular-nums">
                    {d.entries.length} {d.entries.length === 1 ? "student" : "students"}
                  </span>
                </summary>
                <table className="w-full border-t border-slate-100 text-left text-sm">
                  <tbody className="divide-y divide-slate-100">
                    {d.shown.map((e, i) => (
                      <tr key={e.row}>
                        <td className="w-8 px-4 py-1.5 text-slate-400 tabular-nums">{d.entries.indexOf(e) + 1 || i + 1}</td>
                        <td className="py-1.5 font-medium">{e.name}</td>
                        <td className="py-1.5 text-slate-500">{e.email}</td>
                        <td className="w-10 px-3 py-1.5 text-right">
                          <button
                            onClick={() => remove(d.date, e.row, e.name)}
                            disabled={removing === `${d.date}|${e.row}`}
                            aria-label={`Remove ${e.name} from ${d.label}`}
                            title="Remove from this day"
                            className="rounded px-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600 disabled:opacity-50"
                          >
                            ✕
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </details>
            ))}
          </div>
          {days.length > 8 && (
            <button onClick={() => setShowAll((v) => !v)} className="mt-3 text-sm text-indigo-700 hover:underline">
              {showAll ? "Show fewer days" : `Show all ${days.length} days`}
            </button>
          )}
        </div>

        <div>
          <h3 className="text-sm font-medium text-slate-500">Comes most often</h3>
          <ol className="mt-2 divide-y divide-slate-100 rounded-xl border border-slate-200 text-sm">
            {log.regulars.filter(match).map((p) => (
              <li key={`${p.name}|${p.email}`} className="flex items-center justify-between gap-3 px-4 py-2">
                <span className="min-w-0">
                  <span className="block truncate font-medium">{p.name}</span>
                  {p.email && <span className="block truncate text-xs text-slate-400">{p.email}</span>}
                </span>
                <span className="shrink-0 text-slate-500 tabular-nums">
                  {p.visits} {p.visits === 1 ? "visit" : "visits"}
                </span>
              </li>
            ))}
          </ol>
        </div>
      </div>
    </div>
  );
}

function useFiltered(people: Person[], query: string) {
  return useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? people.filter((p) => p.name.toLowerCase().includes(q) || p.email.toLowerCase().includes(q)) : people;
  }, [people, query]);
}

function Empty({ text }: { text: string }) {
  return <p className="px-6 py-12 text-center text-sm text-slate-400">{text}</p>;
}

function PeopleTable({ roster, query, tutors }: { roster: Roster; query: string; tutors?: boolean }) {
  const filtered = useFiltered(roster.people, query);
  const people = useMemo(
    () =>
      [...filtered].sort(
        (a, b) => STATUS[a.status].order - STATUS[b.status].order || (a.rate ?? 1) - (b.rate ?? 1) || a.name.localeCompare(b.name),
      ),
    [filtered],
  );
  if (roster.people.length === 0)
    return <Empty text="Nobody on this list yet. Use “Add member”, or people are added the first time they sign in." />;
  if (people.length === 0) return <Empty text="No one matches that search." />;
  const recent = roster.sessions.slice(-8);

  return (
    <div className="overflow-x-auto p-2 sm:p-4">
      <table className="w-full min-w-[44rem] text-left text-sm">
        <thead className="text-xs text-slate-500">
          <tr>
            <th className="px-3 py-2 font-medium">Name</th>
            {tutors && <th className="px-3 py-2 font-medium">Day</th>}
            <th className="px-3 py-2 font-medium">Status</th>
            <th className="px-3 py-2 font-medium">Attendance</th>
            {tutors && <th className="px-3 py-2 text-right font-medium">Hours</th>}
            <th className="px-3 py-2 font-medium">Last attended</th>
            <th className="px-3 py-2 font-medium">Recent {tutors ? "weeks" : "sessions"}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {people.map((p, n) => (
            <tr key={`${p.name}|${p.day}|${n}`}>
              <td className="px-3 py-2.5">
                <div className="font-medium">{p.name}</div>
                <div className="text-xs text-slate-400">
                  {[p.grade && `Grade ${p.grade}`, p.email].filter(Boolean).join(" · ")}
                </div>
              </td>
              {tutors && <td className="px-3 py-2.5 text-slate-600">{p.day}</td>}
              <td className="px-3 py-2.5">
                <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap ${STATUS[p.status].cls}`}>
                  {STATUS[p.status].label}
                </span>
                {p.missedStreak >= 2 && <div className="mt-0.5 text-xs text-rose-600">missed last {p.missedStreak}</div>}
              </td>
              <td className="px-3 py-2.5 whitespace-nowrap tabular-nums">
                {p.rate === null ? "—" : `${Math.round(p.rate * 100)}%`}
                <span className="ml-1.5 text-xs text-slate-400">
                  {p.attended} of {p.expected}
                </span>
              </td>
              {tutors && (
                <td className="px-3 py-2.5 text-right font-medium tabular-nums">
                  {p.hours}
                  {p.extraHours > 0 && <div className="text-xs font-normal text-slate-400">incl. {p.extraHours} extra</div>}
                </td>
              )}
              <td className="px-3 py-2.5 whitespace-nowrap text-slate-600">{p.lastAttended ? shortSession(p.lastAttended) : "—"}</td>
              <td className="px-3 py-2.5">
                <div className="flex gap-1">
                  {p.marks.slice(-8).map((m, i) => (
                    <span key={i} title={`${recent[i]}: ${MARK[m].word}`} className={`h-4 w-4 rounded ${MARK[m].dot}`} />
                  ))}
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const TUTOR_OPTIONS = [
  { value: "P", label: "P — Present" },
  { value: "A", label: "A — Absent" },
  { value: "N", label: "N — Notified absence" },
  { value: ".", label: ". (no session)" },
  { value: "N/A", label: "N/A" },
  { value: "", label: "Clear" },
];
const STUDENT_OPTIONS = [
  { value: "Present", label: "Present" },
  { value: "Excused", label: "Excused" },
  { value: "", label: "Clear" },
];

/** How a raw sheet value looks in the grid. */
function cellLook(raw: string, mark: Mark): { text: string; cls: string; word: string } {
  const v = raw.trim().toUpperCase();
  if (v === "P" || v === "PRESENT") return { text: "P", cls: "bg-emerald-100 text-emerald-800", word: "present" };
  if (v === "A") return { text: "A", cls: "bg-rose-100 text-rose-700", word: "absent" };
  if (v === "N" || v.startsWith("EXC")) return { text: "N", cls: "bg-amber-100 text-amber-800", word: "notified absence" };
  if (v) return { text: raw.trim(), cls: "text-slate-400", word: raw.trim() };
  if (mark === "A") return { text: "·", cls: "text-rose-300", word: "absent (blank)" };
  return { text: "·", cls: "text-slate-300", word: "blank" };
}

type Menu = { person: Person; session: string; index: number; x: number; y: number };

function Grid({
  roster,
  query,
  role,
  canEditExtra,
  reload,
}: {
  roster: Roster;
  query: string;
  role: Role;
  canEditExtra: boolean;
  reload: Reload;
}) {
  const people = useFiltered(roster.people, query);
  const [menu, setMenu] = useState<Menu | null>(null);
  const [pending, setPending] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const options = role === "tutor" ? TUTOR_OPTIONS : STUDENT_OPTIONS;
  const showExtra = role === "tutor" && canEditExtra;

  useEffect(() => {
    if (!menu) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent && e.key !== "Escape") return;
      if (e.type === "mousedown" && (e.target as HTMLElement).closest("[data-cell-menu]")) return;
      setMenu(null);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    window.addEventListener("scroll", close, true);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
      window.removeEventListener("scroll", close, true);
    };
  }, [menu]);

  async function choose(m: Menu, value: string) {
    setMenu(null);
    const key = `${m.person.row}|${m.session}`;
    setPending((p) => ({ ...p, [key]: value }));
    setError("");
    const { ok, data: r } = await post("/api/admin/cell", {
      role,
      row: m.person.row,
      name: m.person.name,
      session: m.session,
      value,
    });
    if (!ok || !r.ok) setError(r.message || "Couldn't update the sheet.");
    await reload();
    setPending((p) => {
      const next = { ...p };
      delete next[key];
      return next;
    });
  }

  if (roster.sessions.length === 0) return <Empty text="No sessions recorded yet." />;
  return (
    <div className="p-2 sm:p-4">
      <p className="px-1 pb-2 text-xs text-slate-500">
        Click a cell to change it{showExtra ? ", or type in Extra hours" : ""}. Changes are saved straight to the Google
        Sheet.
      </p>
      {error && (
        <p role="alert" className="mb-2 rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">
          {error}
        </p>
      )}
      <div className="overflow-x-auto">
        <table className="border-separate border-spacing-0 text-sm">
          <thead>
            <tr>
              <th className="sticky left-0 z-10 bg-white px-3 py-2 text-left text-xs font-medium text-slate-500">Name</th>
              {roster.sessions.map((s, i) => (
                <th
                  key={i}
                  title={s}
                  className="px-1 py-2 text-center text-xs font-medium whitespace-nowrap text-slate-500 tabular-nums"
                >
                  {shortSession(s)}
                </th>
              ))}
              {showExtra && <th className="px-2 py-2 text-center text-xs font-medium text-slate-500">Extra hours</th>}
              <th className="px-3 py-2 text-right text-xs font-medium text-slate-500">
                {role === "tutor" ? "Hours" : "Present"}
              </th>
            </tr>
          </thead>
          <tbody>
            {people.map((p) => (
              <tr key={`${p.row}|${p.name}`}>
                <td className="sticky left-0 z-10 border-t border-slate-100 bg-white px-3 py-1 font-medium whitespace-nowrap">
                  {p.name}
                  {p.day && <span className="ml-2 text-xs font-normal text-slate-400">{p.day.slice(0, 3)}</span>}
                </td>
                {roster.sessions.map((s, i) => {
                  const key = `${p.row}|${s}`;
                  const saving = key in pending;
                  const look = cellLook(saving ? pending[key] : (p.raw[i] ?? ""), saving ? "" : p.marks[i]);
                  const open = menu?.person.row === p.row && menu.session === s;
                  return (
                    <td key={i} className="border-t border-slate-100 px-0.5 py-0.5 text-center">
                      <button
                        type="button"
                        title={`${s}: ${look.word} (click to change)`}
                        aria-label={`${p.name}, ${s}: ${look.word}. Change`}
                        aria-haspopup="menu"
                        aria-expanded={open}
                        disabled={saving}
                        onClick={(e) => {
                          const rect = e.currentTarget.getBoundingClientRect();
                          setMenu(open ? null : { person: p, session: s, index: i, x: rect.left, y: rect.bottom + 4 });
                        }}
                        className={`h-7 w-9 rounded text-xs font-semibold hover:ring-2 hover:ring-indigo-300 ${look.cls} ${
                          saving ? "animate-pulse" : ""
                        } ${open ? "ring-2 ring-indigo-500" : ""}`}
                      >
                        {look.text}
                      </button>
                    </td>
                  );
                })}
                {showExtra && (
                  <td className="border-t border-slate-100 px-2 py-0.5 text-center">
                    <ExtraHoursInput person={p} reload={reload} onError={setError} />
                  </td>
                )}
                <td className="border-t border-slate-100 px-3 py-1 text-right tabular-nums">
                  {role === "tutor" ? p.hours : p.attended}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {menu && (
        <div
          data-cell-menu
          role="menu"
          style={{ left: Math.min(menu.x, window.innerWidth - 200), top: Math.min(menu.y, window.innerHeight - 260) }}
          className="fixed z-50 w-48 rounded-xl border border-slate-200 bg-white p-1 text-sm shadow-lg"
        >
          <p className="truncate px-3 py-1.5 text-xs text-slate-500">
            {menu.person.name} · {menu.session}
          </p>
          {options.map((o) => (
            <button
              key={o.label}
              role="menuitem"
              onClick={() => choose(menu, o.value)}
              className={`block w-full rounded-lg px-3 py-1.5 text-left hover:bg-slate-100 ${
                (menu.person.raw[menu.index] ?? "").toUpperCase() === o.value.toUpperCase()
                  ? "font-semibold text-indigo-700"
                  : ""
              }`}
            >
              {o.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function ExtraHoursInput({
  person,
  reload,
  onError,
}: {
  person: Person;
  reload: Reload;
  onError: (m: string) => void;
}) {
  const fromSheet = person.extraHours ? String(person.extraHours) : "";
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  // Show the sheet's value unless the person is typing.
  const value = draft ?? fromSheet;

  async function save() {
    if (draft === null) return;
    const hours = draft.trim() === "" ? 0 : Number(draft);
    if (hours === person.extraHours) return setDraft(null);
    if (!Number.isFinite(hours) || hours < 0) {
      onError("Extra hours must be a number of 0 or more.");
      return setDraft(null);
    }
    setSaving(true);
    const { ok, data: r } = await post("/api/admin/extra", { row: person.row, name: person.name, hours });
    if (!ok || !r.ok) onError(r.message || "Couldn't save extra hours.");
    else {
      onError("");
      setSaved(true);
      setTimeout(() => setSaved(false), 1500);
    }
    await reload();
    setDraft(null);
    setSaving(false);
  }

  return (
    <input
      type="number"
      inputMode="decimal"
      min={0}
      step={0.5}
      aria-label={`Extra hours for ${person.name}`}
      value={value}
      placeholder="0"
      disabled={saving}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={save}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape") setDraft(null);
      }}
      className={`h-7 w-14 rounded border px-1 text-center text-xs tabular-nums outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100 ${
        saved ? "border-emerald-400 bg-emerald-50" : "border-slate-200"
      }`}
    />
  );
}
