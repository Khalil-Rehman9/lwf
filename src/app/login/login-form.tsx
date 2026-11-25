"use client";
import { useRef, useState } from "react";

/** Short horizontal shake (Web Animations, so inputs are never remounted). Skipped under reduced motion. */
const shakeEl = (el: Element | null) => {
  if (!el || typeof window === "undefined" || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
  el.animate?.([{ transform: "none" }, { transform: "translateX(-4px)" }, { transform: "translateX(4px)" }, { transform: "none" }], { duration: 320, easing: "cubic-bezier(.22,1,.36,1)" });
};
import { useRouter } from "next/navigation";
import { ArrowRight, Eye, EyeOff, Loader2 } from "lucide-react";

type Err = { field: "username" | "password" | "form"; text: string };
/** API error code -> where the message goes and what it says. Wrong credentials never say which part was wrong. */
export const LOGIN_ERRORS: Record<string, Err> = {
  invalid_credentials: { field: "password", text: "Wrong username or password." },
  too_many_attempts: { field: "form", text: "Too many tries. Sign-in is locked for 15 minutes for this account." },
  invalid_input: { field: "form", text: "Enter your username and password." },
};
const input = "h-12 w-full rounded-xl border bg-rc-surface px-3.5 text-[15px] text-rc-text transition-[border-color,box-shadow] duration-hover placeholder:text-rc-faint focus:outline focus:outline-2 focus:outline-offset-1 focus:outline-rc-ink disabled:bg-rc-subtle";

export function LoginForm({ next }: { next: string }) {
  const router = useRouter();
  const [err, setErr] = useState<Err | null>(null); const [busy, setBusy] = useState(false); const [show, setShow] = useState(false);
  const userRef = useRef<HTMLInputElement>(null); const pwRef = useRef<HTMLInputElement>(null); const pwWrap = useRef<HTMLSpanElement>(null); const formErr = useRef<HTMLParagraphElement>(null);
  const fail = (e: Err) => {
    setErr(e); setBusy(false);
    requestAnimationFrame(() => { // after re-render: inputs are enabled again and the message exists
      const target = e.field === "username" ? userRef.current : pwRef.current; target?.focus(); if (e.field === "password") pwRef.current?.select();
      shakeEl(e.field === "form" ? formErr.current : e.field === "password" ? pwWrap.current : userRef.current);
    });
  };

  return (
    <form noValidate aria-labelledby="signin-title" className="lg-up flex w-full max-w-[420px] flex-col gap-[18px]" onSubmit={async (e) => {
      e.preventDefault();
      const fd = new FormData(e.currentTarget);
      const username = String(fd.get("username") ?? "").trim(); const password = String(fd.get("password") ?? "");
      if (!username) return fail({ field: "username", text: "Enter your username." });
      if (!password) return fail({ field: "password", text: "Enter your password." });
      setBusy(true); setErr(null);
      try {
        const res = await fetch("/api/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username, password, remember: fd.get("remember") === "on" }) });
        if (res.ok) { router.replace(next); router.refresh(); return; }
        const j = (await res.json().catch(() => ({}))) as { error?: string };
        fail(LOGIN_ERRORS[j.error ?? ""] ?? { field: "form", text: "Could not sign in. Try again." });
      } catch { fail({ field: "form", text: "No connection. Check your network and try again." }); }
    }}>
      <div>
        <h1 id="signin-title" className="m-0 text-[34px] font-semibold leading-[1.1] tracking-[-0.03em] sm:text-[42px]">Welcome back</h1>
        <p className="mb-0 mt-1.5 text-[15px] text-rc-muted">Sign in to see Reconnect’s calls and Tal’s calendar.</p>
      </div>

      {err?.field === "form" && <p ref={formErr} role="alert" className="m-0 rounded-xl bg-rc-danger-tint px-3.5 py-2.5 text-[13px] font-medium text-rc-danger-strong">{err.text}</p>}

      <label className="flex flex-col gap-[7px] text-[13px] font-medium">
        Username
        <input ref={userRef} name="username" type="text" placeholder="e.g. tal" autoComplete="username" autoCapitalize="none" spellCheck={false} autoFocus disabled={busy}
          aria-invalid={err?.field === "username" || undefined} aria-describedby={err?.field === "username" ? "err-username" : undefined}
          onInput={() => err?.field === "username" && setErr(null)}
          className={`${input} font-mono ${err?.field === "username" ? "border-rc-danger" : "border-rc-border"}`} />
        {err?.field === "username" && <span id="err-username" role="alert" className="text-[13px] font-normal text-rc-danger-text">{err.text}</span>}
      </label>

      <div className="flex flex-col gap-[7px] text-[13px] font-medium">
        <span className="flex justify-between gap-2"><label htmlFor="password">Password</label><span className="font-normal text-rc-muted">Forgot? Ask an admin</span></span>
        <span ref={pwWrap} className="relative block">
          <input ref={pwRef} id="password" name="password" type={show ? "text" : "password"} placeholder="Your password" autoComplete="current-password" disabled={busy}
            aria-invalid={err?.field === "password" || undefined} aria-describedby={err?.field === "password" ? "err-password" : undefined}
            onInput={() => err?.field === "password" && setErr(null)}
            className={`${input} pr-12 ${err?.field === "password" ? "border-rc-danger" : "border-rc-border"}`} />
          <button type="button" onClick={() => setShow((v) => !v)} aria-label={show ? "Hide password" : "Show password"} aria-pressed={show}
            className="absolute right-2 top-2 flex size-8 items-center justify-center rounded-rc-control text-rc-muted transition-colors hover:bg-rc-canvas hover:text-rc-text">
            {show ? <EyeOff className="size-4" aria-hidden="true" /> : <Eye className="size-4" aria-hidden="true" />}
          </button>
        </span>
        {err?.field === "password" && <span id="err-password" role="alert" className="text-[13px] font-normal text-rc-danger-text">{err.text}</span>}
      </div>

      <label className="-mt-1 flex items-center gap-2 text-[13px] text-rc-text-2">
        <input type="checkbox" name="remember" defaultChecked className="m-0 size-4 accent-[var(--rc-ink)]" />Keep me signed in on this device
      </label>

      <button type="submit" disabled={busy} aria-busy={busy}
        className="flex h-[50px] items-center justify-center gap-2 rounded-xl bg-rc-ink text-[15px] font-semibold text-rc-on-ink transition-[background-color,transform] duration-hover hover:bg-rc-ink-hover active:scale-[.98] disabled:cursor-wait disabled:bg-rc-ink-hover">
        {busy ? <><Loader2 className="size-4 animate-spin" aria-hidden="true" />Signing in…</> : <>Sign in<ArrowRight className="size-4" aria-hidden="true" /></>}
      </button>
      <p className="m-0 text-center text-[13px] text-rc-muted">No account? <span className="font-medium text-rc-text">Ask your admin to add you.</span></p>
    </form>
  );
}
