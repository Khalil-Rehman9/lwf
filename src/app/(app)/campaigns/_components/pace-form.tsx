"use client";
/** Campaign detail → Pace: lines at once and new calls per minute (blank = no own limit). Saved with campaignPaceAction; the dispatcher uses it from the next minute. */
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { buttonClass } from "@/components/rc/button";
import { campaignPaceAction } from "@/app/actions/campaigns";

const input = "rc-num h-9 w-full rounded-rc-control border border-rc-border px-2.5 text-sm outline-none focus:ring-2 focus:ring-rc-ink disabled:bg-rc-subtle disabled:text-rc-muted";
export function PaceForm({ id, maxLines, maxPerMinute, systemLines, canEdit }: { id: string; maxLines: number | null; maxPerMinute: number | null; systemLines: number; canEdit: boolean }) {
  const [lines, setLines] = useState(maxLines?.toString() ?? ""); const [perMin, setPerMin] = useState(maxPerMinute?.toString() ?? "");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null); const [pending, start] = useTransition(); const router = useRouter();
  const dirty = lines !== (maxLines?.toString() ?? "") || perMin !== (maxPerMinute?.toString() ?? "");
  const save = (e: React.FormEvent) => {
    e.preventDefault();
    const fd = new FormData(); fd.set("id", id); fd.set("maxLines", lines); fd.set("maxPerMinute", perMin);
    start(async () => { const r = await campaignPaceAction(fd); setMsg(r.ok ? { ok: true, text: r.message ?? "Saved." } : { ok: false, text: r.error }); if (r.ok) router.refresh(); });
  };
  return (
    <form onSubmit={save} aria-label="Pace" className="flex flex-col gap-2">
      <div className="grid grid-cols-2 gap-2">
        <label className="flex flex-col gap-1 text-xs text-rc-muted">Lines at once
          <input type="number" min={1} max={systemLines} inputMode="numeric" value={lines} disabled={!canEdit} onChange={(e) => { setLines(e.target.value.replace(/\D/g, "").slice(0, 2)); setMsg(null); }} placeholder={`All ${systemLines}`} className={input} />
        </label>
        <label className="flex flex-col gap-1 text-xs text-rc-muted">New calls / min
          <input type="number" min={1} max={60} inputMode="numeric" value={perMin} disabled={!canEdit} onChange={(e) => { setPerMin(e.target.value.replace(/\D/g, "").slice(0, 2)); setMsg(null); }} placeholder="No limit" className={input} />
        </label>
      </div>
      {canEdit && <div className="flex flex-wrap items-center gap-2">
        <button type="submit" disabled={pending || !dirty} className={buttonClass("secondary", "sm")}>{pending && <Loader2 className="animate-spin" aria-hidden="true" />}Save pace</button>
        {msg && <span role={msg.ok ? "status" : "alert"} className={`text-xs ${msg.ok ? "text-rc-success-text" : "text-rc-danger-text"}`}>{msg.text}</span>}
      </div>}
    </form>
  );
}
