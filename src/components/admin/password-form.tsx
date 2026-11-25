"use client";
/** Change password (Account): show toggle, strength meter, live rules; the button stays disabled until every rule passes. The server checks again. */
import { useState, useTransition } from "react";
import { Eye, EyeOff, Loader2 } from "lucide-react";
import { buttonClass } from "@/components/rc/button";
import { passwordRules, passwordStrength, STRENGTH_LABEL, PASSWORD_MAX } from "@/lib/password-rules";
import type { ActionResult } from "@/components/action-types";

const input = "h-11 w-full rounded-rc-control border border-rc-border bg-rc-surface px-3 text-sm outline-none focus:ring-2 focus:ring-rc-ink";
const STRENGTH_COLOR = ["var(--rc-track)", "var(--rc-danger)", "var(--rc-warning)", "var(--rc-success)", "var(--rc-success-text)"];

export function PasswordForm({ username, action }: { username: string; action: (fd: FormData) => Promise<ActionResult<unknown>> }) {
  const [cur, setCur] = useState(""); const [next, setNext] = useState(""); const [conf, setConf] = useState(""); const [show, setShow] = useState(false);
  const [res, setRes] = useState<{ ok: boolean; text?: string } | null>(null); const [pending, start] = useTransition();
  const rules = passwordRules(cur, next, conf, username); const valid = cur.length > 0 && rules.every((r) => r.ok);
  const score = passwordStrength(next);
  return (
    <form className="flex flex-col gap-4" onSubmit={(e) => {
      e.preventDefault(); if (!valid || pending) return;
      const fd = new FormData(); fd.set("currentPassword", cur); fd.set("newPassword", next); fd.set("confirmPassword", conf);
      start(async () => { const r = await action(fd); setRes(r.ok ? { ok: true, text: r.message } : { ok: false, text: r.error }); if (r.ok) { setCur(""); setNext(""); setConf(""); } });
    }}>
      <input type="text" name="username" autoComplete="username" value={username} readOnly hidden />
      <label className="flex flex-col gap-1.5 text-sm font-medium">Current password
        <input type="password" value={cur} onChange={(e) => setCur(e.target.value)} required autoComplete="current-password" maxLength={1024} className={input} />
      </label>
      <div className="flex flex-col gap-1.5">
        <label htmlFor="pw-new" className="text-sm font-medium">New password</label>
        <span className="relative flex items-center">
          <input id="pw-new" type={show ? "text" : "password"} value={next} onChange={(e) => setNext(e.target.value)} required autoComplete="new-password" maxLength={PASSWORD_MAX} aria-describedby="pw-rules pw-strength" className={`${input} pr-11`} />
          <button type="button" onClick={() => setShow((v) => !v)} aria-label={show ? "Hide password" : "Show password"} aria-pressed={show} className="absolute right-1.5 inline-flex size-8 items-center justify-center rounded-rc-control text-rc-muted max-md:size-11 hover:bg-rc-canvas hover:text-rc-text">
            {show ? <EyeOff className="size-4" aria-hidden="true" /> : <Eye className="size-4" aria-hidden="true" />}
          </button>
        </span>
        <span id="pw-strength" className="flex items-center gap-1.5" aria-live="polite">
          {[1, 2, 3, 4].map((i) => <i key={i} aria-hidden="true" className="block h-1 flex-1 rounded-full transition-colors duration-sheet" style={{ background: score >= i ? STRENGTH_COLOR[score] : "var(--rc-track)" }} />)}
          <span className="w-[72px] text-right font-mono text-[11px] uppercase" style={{ color: next ? STRENGTH_COLOR[Math.max(1, score)] : "var(--rc-text-muted)" }}>{next ? STRENGTH_LABEL[score] : ""}</span>
        </span>
      </div>
      <label className="flex flex-col gap-1.5 text-sm font-medium">Confirm new password
        <input type={show ? "text" : "password"} value={conf} onChange={(e) => setConf(e.target.value)} required autoComplete="new-password" maxLength={PASSWORD_MAX} className={input} />
      </label>
      <ul id="pw-rules" className="m-0 flex list-none flex-col gap-1.5 p-0" aria-label="Password rules">
        {rules.map((r) => (
          <li key={r.key} className={`flex items-center gap-2 text-[13px] ${r.ok ? "text-rc-success-text" : "text-rc-muted"}`}>
            {r.ok ? <span aria-hidden="true" className="inline-flex size-4 items-center justify-center rounded-full bg-rc-success-text text-[10px] text-white">✓</span> : <span aria-hidden="true" className="inline-block size-4 rounded-full border-[1.5px] border-rc-border-strong" />}
            {r.label}<span className="sr-only">{r.ok ? " (met)" : " (not met)"}</span>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center gap-3 border-t border-rc-border-soft pt-3">
        <span className="flex-1 text-xs text-rc-muted">The change is written to the audit log.</span>
        {res?.text && <span role={res.ok ? "status" : "alert"} className={`text-xs ${res.ok ? "text-rc-success-text" : "text-rc-danger-text"}`}>{res.text}</span>}
        <button type="submit" disabled={!valid || pending} aria-busy={pending} className={buttonClass("primary", "md")}>{pending && <Loader2 className="animate-spin" aria-hidden="true" />}Change password</button>
      </div>
    </form>
  );
}
