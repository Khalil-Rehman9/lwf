"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { buttonClass } from "@/components/rc/button";

/** Same sign-out as the account menu: POST /api/auth/logout, then the sign-in page. */
export function SignOutButton() {
  const router = useRouter(); const [busy, setBusy] = useState(false);
  return (
    <button type="button" disabled={busy} className={buttonClass("secondary", "md")}
      onClick={async () => { setBusy(true); await fetch("/api/auth/logout", { method: "POST" }).catch(() => null); router.replace("/login"); router.refresh(); }}>
      {busy ? "Signing out…" : "Sign out"}
    </button>
  );
}
