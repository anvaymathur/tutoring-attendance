"use client";

import QRCode from "qrcode";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { Overview, Person, PersonStatus, Roster } from "@/lib/attendance";

type Data = Overview & { sheetUrl: string | null };
type Role = "tutor" | "student";

const card = "rounded-2xl border border-slate-200 bg-white shadow-sm";
const field =
  "rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-indigo-500 focus:ring-4 focus:ring-indigo-100";
const btn = "rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium hover:bg-slate-50 disabled:opacity-60";

const STATUS: Record<PersonStatus, { label: string; cls: string; order: number }> = {
  "at-risk": { label: "Not showing up", cls: "bg-rose-100 text-rose-700", order: 0 },
  inconsistent: { label: "Inconsistent", cls: "bg-amber-100 text-amber-800", order: 1 },
  reliable: { label: "Reliable", cls: "bg-emerald-100 text-emerald-700", order: 2 },
  new: { label: "New", cls: "bg-slate-100 text-slate-600", order: 3 },
};

const shortDate = (d: string) => {
  const [, m, day] = d.split("-");
  return `${Number(m)}/${Number(day)}`;
};
const longDate = (d: string) =>
  new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });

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
      if (!res.ok) {
        setAuthed(true);
        setLoadError(body.message || "Something went wrong.");
        return;
      }
      setAuthed(true);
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
          <Rosters data={data} />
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
          const res = await fetch("/api/admin/login", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ password }),
          });
          setBusy(false);
          if (res.ok) onDone();
          else setError((await res.json()).message || "Couldn't log in.");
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
        <button
          disabled={busy}
          className="w-full rounded-lg bg-indigo-600 px-4 py-2.5 font-medium text-white hover:bg-indigo-700 disabled:opacity-60"
        >
          {busy ? "Checking…" : "Log in"}
        </button>
      </form>
    </main>
  );
}

function Today({ data, reload }: { data: Data; reload: () => Promise<void> }) {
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
  const missingTutors = data.tutors.people.filter(
    (p) => p.status !== "new" && p.marks[data.tutors.sessions.indexOf(data.date)] !== "P",
  );
  const sessionOpen = data.today.length > 0;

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
          <h2 className="text-sm font-medium text-slate-500">Signed in today</h2>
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

        {sessionOpen && missingTutors.length > 0 && (
          <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">
            <span className="font-medium">Tutors not here yet ({missingTutors.length}):</span>{" "}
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

function ManualAdd({ reload }: { reload: () => Promise<void> }) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<Role>("tutor");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);

  async function send(extra: object = {}) {
    setBusy(true);
    setMsg("");
    const res = await fetch("/api/admin/mark", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, email, role, ...extra }),
    });
    const r = await res.json();
    setBusy(false);
    if (r.status === "confirm") {
      if (window.confirm(`"${r.suggestion}" is already on the list. Mark them present?\n\nCancel adds "${name}" as a new person.`))
        return send({ name: r.suggestion, confirmed: true });
      return send({ forceNew: true });
    }
    if (r.status === "error" || !res.ok) return setMsg(r.message || "Couldn't save.");
    setMsg(r.status === "already" ? `${r.name} was already signed in.` : `${r.name} marked present${r.isNew ? " and added to the roster" : ""}.`);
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
        <button disabled={busy} className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-60">
          Add
        </button>
      </div>
      {msg && <p className="mt-2 text-sm text-slate-600">{msg}</p>}
    </form>
  );
}

function Rosters({ data }: { data: Data }) {
  const [tab, setTab] = useState<"tutors" | "students" | "grid">("tutors");
  const [gridRole, setGridRole] = useState<Role>("tutor");
  const [query, setQuery] = useState("");

  const flagged = data.tutors.people.filter((p) => p.status === "at-risk").length;
  const tabs = [
    { id: "tutors", label: `Tutors (${data.tutors.people.length})` },
    { id: "students", label: `Students (${data.students.people.length})` },
    { id: "grid", label: "Attendance sheet" },
  ] as const;
  const exportRole = tab === "students" || (tab === "grid" && gridRole === "student") ? "student" : "tutor";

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
          <a href={`/api/admin/export?role=${exportRole}`} className={btn}>
            Download CSV
          </a>
        </div>
      </div>

      {tab === "tutors" && flagged > 0 && (
        <p className="mx-4 mt-4 rounded-lg bg-rose-50 px-4 py-3 text-sm text-rose-700 sm:mx-6">
          <span className="font-semibold">
            {flagged} {flagged === 1 ? "tutor isn't" : "tutors aren't"} showing up consistently.
          </span>{" "}
          They&apos;ve missed the last two or more sessions, or come to fewer than 60% since joining.
        </p>
      )}

      {tab === "tutors" && <PeopleTable roster={data.tutors} query={query} showHours />}
      {tab === "students" && <PeopleTable roster={data.students} query={query} />}
      {tab === "grid" && (
        <>
          <div className="flex gap-2 px-4 pt-4 sm:px-6">
            {(["tutor", "student"] as const).map((r) => (
              <button
                key={r}
                onClick={() => setGridRole(r)}
                aria-pressed={gridRole === r}
                className={`rounded-full px-3 py-1 text-sm font-medium capitalize ${
                  gridRole === r ? "bg-indigo-600 text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                }`}
              >
                {r}s
              </button>
            ))}
          </div>
          <Grid roster={gridRole === "tutor" ? data.tutors : data.students} query={query} today={data.date} />
        </>
      )}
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

function PeopleTable({ roster, query, showHours }: { roster: Roster; query: string; showHours?: boolean }) {
  const filtered = useFiltered(roster.people, query);
  const people = useMemo(
    () =>
      [...filtered].sort(
        (a, b) => STATUS[a.status].order - STATUS[b.status].order || (a.rate ?? 1) - (b.rate ?? 1) || a.name.localeCompare(b.name),
      ),
    [filtered],
  );
  if (roster.people.length === 0) return <Empty text="Nobody on this list yet. People are added automatically the first time they sign in." />;
  if (people.length === 0) return <Empty text="No one matches that search." />;

  return (
    <div className="overflow-x-auto p-2 sm:p-4">
      <table className="w-full min-w-[40rem] text-left text-sm">
        <thead className="text-xs text-slate-500">
          <tr>
            <th className="px-3 py-2 font-medium">Name</th>
            <th className="px-3 py-2 font-medium">Status</th>
            <th className="px-3 py-2 font-medium">Attendance</th>
            {showHours && <th className="px-3 py-2 text-right font-medium">Hours</th>}
            <th className="px-3 py-2 font-medium">Last attended</th>
            <th className="px-3 py-2 font-medium">Recent sessions</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {people.map((p) => (
            <tr key={`${p.name}|${p.email}`}>
              <td className="px-3 py-2.5">
                <div className="font-medium">{p.name}</div>
                {p.email && <div className="text-xs text-slate-400">{p.email}</div>}
              </td>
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
              {showHours && <td className="px-3 py-2.5 text-right font-medium tabular-nums">{p.hours}</td>}
              <td className="px-3 py-2.5 whitespace-nowrap text-slate-600">{p.lastAttended ? shortDate(p.lastAttended) : "—"}</td>
              <td className="px-3 py-2.5">
                <div className="flex gap-1">
                  {p.marks.slice(-8).map((m, i) => {
                    const date = roster.sessions.slice(-8)[i];
                    const before = p.joined && date < p.joined;
                    return (
                      <span
                        key={date}
                        title={`${date}: ${m === "P" ? "present" : m === "E" ? "excused" : before ? "not joined yet" : "absent"}`}
                        className={`h-4 w-4 rounded ${
                          m === "P" ? "bg-emerald-500" : m === "E" ? "bg-sky-300" : before ? "bg-slate-100" : "bg-rose-300"
                        }`}
                      />
                    );
                  })}
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Grid({ roster, query, today }: { roster: Roster; query: string; today: string }) {
  const people = useFiltered(roster.people, query);
  if (roster.sessions.length === 0) return <Empty text="No sessions recorded yet." />;
  return (
    <div className="overflow-x-auto p-2 sm:p-4">
      <table className="border-separate border-spacing-0 text-sm">
        <thead>
          <tr>
            <th className="sticky left-0 z-10 bg-white px-3 py-2 text-left text-xs font-medium text-slate-500">Name</th>
            {roster.sessions.map((d) => (
              <th
                key={d}
                title={d}
                className={`px-2 py-2 text-center text-xs font-medium tabular-nums ${d === today ? "text-indigo-700" : "text-slate-500"}`}
              >
                {shortDate(d)}
              </th>
            ))}
            <th className="px-3 py-2 text-right text-xs font-medium text-slate-500">Total</th>
          </tr>
        </thead>
        <tbody>
          {people.map((p) => (
            <tr key={`${p.name}|${p.email}`}>
              <td className="sticky left-0 z-10 border-t border-slate-100 bg-white px-3 py-1.5 font-medium whitespace-nowrap">{p.name}</td>
              {p.marks.map((m, i) => (
                <td key={roster.sessions[i]} className="border-t border-slate-100 px-2 py-1.5 text-center">
                  {m === "P" ? (
                    <span className="text-emerald-600" aria-label="present">✓</span>
                  ) : m === "E" ? (
                    <span className="text-xs text-sky-600" aria-label="excused">E</span>
                  ) : (
                    <span className="text-slate-300" aria-label="absent">·</span>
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
