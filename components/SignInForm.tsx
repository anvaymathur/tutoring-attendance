"use client";

import { useEffect, useState } from "react";

type Role = "tutor" | "student";
type Result =
  | { status: "ok" | "already"; name: string; role: Role; isNew: boolean; sessions: number; hours: number; secondDay?: boolean }
  | { status: "confirm"; suggestion: string; detail: string; row: number; reason: "similar" | "email-differs" }
  | { status: "error"; message: string };

const STORAGE_KEY = "attendance-me";
const input =
  "w-full rounded-xl border border-slate-300 bg-white px-4 py-3 text-base outline-none transition focus:border-indigo-500 focus:ring-4 focus:ring-indigo-100";

export default function SignInForm() {
  const [code, setCode] = useState("");
  const [role, setRole] = useState<Role>("student");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirm, setConfirm] = useState<Extract<Result, { status: "confirm" }> | null>(null);
  const [done, setDone] = useState<Extract<Result, { status: "ok" | "already" }> | null>(null);

  // Remember who uses this phone so next time it's just the code.
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
      /* eslint-disable react-hooks/set-state-in-effect */
      if (saved) {
        setName(saved.name || "");
        setEmail(saved.email || "");
        if (saved.role === "tutor" || saved.role === "student") setRole(saved.role);
      }
      const fromLink = new URLSearchParams(window.location.search).get("code");
      if (fromLink) setCode(fromLink.toUpperCase());
      /* eslint-enable react-hooks/set-state-in-effect */
    } catch {
      /* ignore */
    }
  }, []);

  async function submit(extra: { name?: string; confirmRow?: number; forceNew?: boolean } = {}) {
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/signin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code, role, name, email, ...extra }),
      });
      const data: Result = await res.json();
      if (data.status === "error") {
        setConfirm(null);
        setError(data.message);
      } else if (data.status === "confirm") {
        setConfirm(data);
      } else {
        setConfirm(null);
        setDone(data);
        localStorage.setItem(STORAGE_KEY, JSON.stringify({ name: data.name, email, role }));
      }
    } catch {
      setError("No connection. Check your internet and try again.");
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <div className="mt-6 rounded-2xl border border-emerald-200 bg-white p-8 text-center shadow-sm">
        <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-emerald-100 text-3xl text-emerald-600">
          ✓
        </div>
        <h2 className="mt-4 text-xl font-semibold">
          {done.secondDay
            ? "You're already marked present this week"
            : done.status === "already"
              ? "You're already signed in"
              : "You're signed in"}
        </h2>
        <p className="mt-1 text-slate-600">
          {done.isNew
            ? done.role === "tutor"
              ? `Welcome, ${done.name}! You've been added to the roster.`
              : `Welcome, ${done.name}! Glad you came.`
            : `Thanks, ${done.name}.`}
        </p>
        {done.secondDay && (
          <p className="mt-4 rounded-xl bg-amber-50 px-4 py-3 text-left text-sm text-amber-900">
            Tutoring an extra session this week? <span className="font-semibold">Talk to an exec</span> so they can add
            an extra hour for you. Your visit today has been noted for them.
          </p>
        )}
        <div className="mt-5 flex justify-center gap-3 text-sm">
          <div className="rounded-xl bg-slate-50 px-4 py-3">
            <div className="text-2xl font-semibold">{done.sessions}</div>
            <div className="text-slate-500">
              {done.role === "tutor"
                ? `${done.sessions === 1 ? "week" : "weeks"} attended`
                : done.sessions === 1
                  ? "visit so far"
                  : "visits so far"}
            </div>
          </div>
          {done.role === "tutor" && (
            <div className="rounded-xl bg-indigo-50 px-4 py-3">
              <div className="text-2xl font-semibold text-indigo-700">{done.hours}</div>
              <div className="text-slate-500">volunteer {done.hours === 1 ? "hour" : "hours"}</div>
            </div>
          )}
        </div>
        <button
          onClick={() => {
            setDone(null);
            setCode("");
          }}
          className="mt-6 text-sm text-slate-500 underline-offset-2 hover:underline"
        >
          Sign in someone else
        </button>
      </div>
    );
  }

  if (confirm) {
    return (
      <div className="mt-6 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <h2 className="text-lg font-semibold">Is this you?</h2>
        <p className="mt-1 text-sm text-slate-600">
          {confirm.reason === "similar"
            ? `We couldn't find "${name.trim()}" on the list, but there is someone with a similar name:`
            : "Someone with this name is already on the list under a different email:"}
        </p>
        <p className="mt-4 rounded-xl bg-slate-50 px-4 py-3 text-center text-lg font-medium">
          {confirm.suggestion}
          <span className="block text-sm font-normal text-slate-500">{confirm.detail}</span>
        </p>
        <div className="mt-5 grid gap-2">
          <button
            disabled={busy}
            onClick={() => submit({ name: confirm.suggestion, confirmRow: confirm.row })}
            className="rounded-xl bg-indigo-600 px-4 py-3 font-medium text-white hover:bg-indigo-700 disabled:opacity-60"
          >
            Yes, that&apos;s me
          </button>
          <button
            disabled={busy}
            onClick={() => submit({ forceNew: true })}
            className="rounded-xl border border-slate-300 bg-white px-4 py-3 font-medium hover:bg-slate-50 disabled:opacity-60"
          >
            No, I&apos;m new — add me as {name.trim()}
          </button>
          <button onClick={() => setConfirm(null)} className="mt-1 text-sm text-slate-500 hover:underline">
            Go back
          </button>
        </div>
      </div>
    );
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
      className="mt-6 space-y-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm"
    >
      <div>
        <label htmlFor="code" className="mb-1.5 block text-sm font-medium">
          Today&apos;s code <span className="font-normal text-slate-400">(on the whiteboard)</span>
        </label>
        <input
          id="code"
          value={code}
          onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8))}
          autoCapitalize="characters"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          required
          placeholder="•••••"
          className={`${input} text-center font-mono text-2xl tracking-[0.4em] placeholder:tracking-[0.4em]`}
        />
      </div>

      <div>
        <span className="mb-1.5 block text-sm font-medium">I am a</span>
        <div className="grid grid-cols-2 gap-2 rounded-xl bg-slate-100 p-1">
          {(["student", "tutor"] as const).map((r) => (
            <button
              key={r}
              type="button"
              aria-pressed={role === r}
              onClick={() => setRole(r)}
              className={`rounded-lg py-2.5 text-sm font-medium capitalize transition ${
                role === r ? "bg-white text-indigo-700 shadow-sm" : "text-slate-600 hover:text-slate-900"
              }`}
            >
              {r}
            </button>
          ))}
        </div>
      </div>

      <div>
        <label htmlFor="name" className="mb-1.5 block text-sm font-medium">
          Full name
        </label>
        <input
          id="name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          autoComplete="name"
          required
          maxLength={80}
          placeholder="First and last name"
          className={input}
        />
      </div>

      <div>
        <label htmlFor="email" className="mb-1.5 block text-sm font-medium">
          Email {role === "student" && <span className="font-normal text-slate-400">(optional)</span>}
        </label>
        <input
          id="email"
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          autoComplete="email"
          required={role === "tutor"}
          placeholder="you@example.com"
          className={input}
        />
      </div>

      {error && (
        <p role="alert" className="rounded-xl bg-rose-50 px-4 py-3 text-sm text-rose-700">
          {error}
        </p>
      )}

      <button
        type="submit"
        disabled={busy}
        className="w-full rounded-xl bg-indigo-600 px-4 py-3.5 text-base font-semibold text-white transition hover:bg-indigo-700 disabled:opacity-60"
      >
        {busy ? "Signing in…" : "Sign in"}
      </button>
    </form>
  );
}
