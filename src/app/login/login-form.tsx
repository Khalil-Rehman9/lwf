"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { btnPrimary, inputCls, Label } from "@/components/ui";

const MSG: Record<string, string> = { invalid_credentials: "Wrong username or password.", too_many_attempts: "Too many attempts. Wait 15 minutes and try again.", invalid_input: "Enter a username and password." };
export function LoginForm({ next }: { next: string }) {
  const router = useRouter(); const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  return (
    <form className="flex flex-col gap-3 rounded-card border border-border bg-card p-[22px] shadow-card" onSubmit={async (e) => {
      e.preventDefault(); setBusy(true); setErr(null);
      const fd = new FormData(e.currentTarget);
      try {
        const res = await fetch("/api/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: fd.get("username"), password: fd.get("password") }) });
        if (res.ok) { router.replace(next); router.refresh(); return; }
        const j = (await res.json().catch(() => ({}))) as { error?: string };
        setErr(MSG[j.error ?? ""] ?? "Could not sign in. Try again.");
      } catch { setErr("Network error. Try again."); }
      setBusy(false);
    }}>
      <h1 className="text-xl font-semibold">Sign in</h1>
      <Label>Username<input name="username" autoComplete="username" required className={inputCls} /></Label>
      <Label>Password<input name="password" type="password" autoComplete="current-password" required className={inputCls} /></Label>
      {err && <p role="alert" className="rounded-field bg-err-bg px-3 py-2 text-[13px] text-err-fg">{err}</p>}
      <button type="submit" disabled={busy} className={`${btnPrimary} min-h-12`}>{busy ? "Signing in…" : "Sign in"}</button>
    </form>
  );
}
