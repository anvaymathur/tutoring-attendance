"use client";

import QRCode from "qrcode";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { Mark, Overview, Person, PersonStatus, Roster } from "@/lib/attendance";

type Data = Overview & { sheetUrl: string | null };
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
      if (!res.ok) {
        setLoadError(body.message || "Something went wrong.");
        return;
      }
      setLoadError("");
      setData(body);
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
          {data?.sheetUrl && (
            <a href={data.sheetUrl} target="_blank" rel="noreferrer" className={btn}>
              Open Google Sheet ↗
            </a>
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
      {data && !data.sheetUrl && (
        <p className="mt-4 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-800">
          Google Sheets isn&apos;t connected, so data is being saved to a local file on this computer only. Add the
          Google settings (see the README) to sync with your spreadsheet.
        </p>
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
      r.status === "already"
        ? `${r.name} was already marked present.`
        : `${r.name} marked present${r.isNew ? " and added to the roster" : r.extraHour ? " (extra hour this week)" : ""}.`,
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
  const [role, setRole] = useState<Role>("tutor");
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
        const { data: r } = await post("/api/admin/members", { role, name, email, day, grade, oneOnOne });
        setBusy(false);
        if (!r.ok) return setMsg({ ok: false, text: r.message || "Couldn't add them." });
        setMsg({
          ok: true,
          text: `${r.name} added to the ${role === "tutor" ? `${day} tutors` : "students"} in the spreadsheet.`,
        });
        setName("");
        setEmail("");
        await reload();
      }}
    >
      <div className="flex items-center justify-between">
        <p className="text-sm font-semibold">Add a new member</p>
        <button type="button" onClick={onClose} className="text-sm text-slate-500 hover:text-slate-800">
          Close
        </button>
      </div>
      <p className="mt-0.5 text-xs text-slate-500">
        Adds a row to the spreadsheet. Attendance isn&apos;t marked — they sign in as usual.
      </p>
      <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-6">
        <select aria-label="Role" value={role} onChange={(e) => setRole(e.target.value as Role)} className={field}>
          <option value="tutor">Tutor</option>
          <option value="student">Student</option>
        </select>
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
        {role === "tutor" && (
          <>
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
          </>
        )}
        <button disabled={busy} className={primary}>
          {busy ? "Adding…" : "Add member"}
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
  const [tab, setTab] = useState<"tutors" | "students" | "grid">("tutors");
  const [gridRole, setGridRole] = useState<Role>("tutor");
  const [day, setDay] = useState("");
  const [query, setQuery] = useState("");
  const [adding, setAdding] = useState(false);

  const showingTutors = tab === "tutors" || (tab === "grid" && gridRole === "tutor");
  const tutors = useMemo(
    () => ({ ...data.tutors, people: day ? data.tutors.people.filter((p) => p.day === day) : data.tutors.people }),
    [data.tutors, day],
  );
  const flagged = tutors.people.filter((p) => p.status === "at-risk").length;
  const tabs = [
    { id: "tutors", label: `Tutors (${data.tutors.people.length})` },
    { id: "students", label: `Students (${data.students.people.length})` },
    { id: "grid", label: "Attendance sheet" },
  ] as const;
  const pill = (active: boolean) =>
    `rounded-full px-3 py-1 text-sm font-medium ${active ? "bg-indigo-600 text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200"}`;

  return (
    <section className={`${card} mt-4`}>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-4 pt-3 sm:px-6">
        <div className="flex gap-1" role="tablist">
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
          <button className={primary} onClick={() => setAdding((v) => !v)}>
            + Add member
          </button>
        </div>
      </div>

      {adding && <AddMember days={data.days} reload={reload} onClose={() => setAdding(false)} />}

      <div className="flex flex-wrap gap-2 px-4 pt-4 sm:px-6">
        {tab === "grid" &&
          (["tutor", "student"] as const).map((r) => (
            <button key={r} onClick={() => setGridRole(r)} aria-pressed={gridRole === r} className={`${pill(gridRole === r)} capitalize`}>
              {r}s
            </button>
          ))}
        {tab === "grid" && showingTutors && <span className="mx-1 w-px bg-slate-200" />}
        {showingTutors &&
          ["", ...data.days].map((d) => (
            <button key={d} onClick={() => setDay(d)} aria-pressed={day === d} className={pill(day === d)}>
              {d || "All days"}
            </button>
          ))}
      </div>

      {tab === "tutors" && flagged > 0 && (
        <p className="mx-4 mt-4 rounded-lg bg-rose-50 px-4 py-3 text-sm text-rose-700 sm:mx-6">
          <span className="font-semibold">
            {flagged} {flagged === 1 ? "tutor isn't" : "tutors aren't"} showing up consistently.
          </span>{" "}
          They&apos;ve been absent without notice for the last two or more weeks, or for more than 40% of their weeks.
        </p>
      )}

      {tab === "tutors" && <PeopleTable roster={tutors} query={query} tutors />}
      {tab === "students" && <PeopleTable roster={data.students} query={query} />}
      {tab === "grid" && <Grid roster={gridRole === "tutor" ? tutors : data.students} query={query} />}
    </section>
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

function Grid({ roster, query }: { roster: Roster; query: string }) {
  const people = useFiltered(roster.people, query);
  if (roster.sessions.length === 0) return <Empty text="No sessions recorded yet." />;
  return (
    <div className="overflow-x-auto p-2 sm:p-4">
      <table className="border-separate border-spacing-0 text-sm">
        <thead>
          <tr>
            <th className="sticky left-0 z-10 bg-white px-3 py-2 text-left text-xs font-medium text-slate-500">Name</th>
            {roster.sessions.map((s, i) => (
              <th key={i} title={s} className="px-2 py-2 text-center text-xs font-medium whitespace-nowrap text-slate-500 tabular-nums">
                {shortSession(s)}
              </th>
            ))}
            <th className="px-3 py-2 text-right text-xs font-medium text-slate-500">Present</th>
          </tr>
        </thead>
        <tbody>
          {people.map((p, n) => (
            <tr key={`${p.name}|${p.day}|${n}`}>
              <td className="sticky left-0 z-10 border-t border-slate-100 bg-white px-3 py-1.5 font-medium whitespace-nowrap">
                {p.name}
                {p.day && <span className="ml-2 text-xs font-normal text-slate-400">{p.day.slice(0, 3)}</span>}
              </td>
              {p.marks.map((m, i) => (
                <td key={i} className="border-t border-slate-100 px-2 py-1.5 text-center" title={MARK[m].word}>
                  {m === "P" ? (
                    <span className="font-medium text-emerald-600">P</span>
                  ) : m === "A" ? (
                    <span className="font-medium text-rose-600">A</span>
                  ) : m === "N" ? (
                    <span className="text-sky-600">N</span>
                  ) : (
                    <span className="text-slate-300">·</span>
                  )}
                </td>
              ))}
              <td className="border-t border-slate-100 px-3 py-1.5 text-right tabular-nums">{p.attended}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
