"use client";
import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { btnCls, btnPrimary, inputCls, Label } from "./ui";
import { skipText } from "./format";
import { createCampaignAction, previewCampaignAction, type PreviewData } from "@/app/actions/campaigns";

export function CampaignForm() {
  const ref = useRef<HTMLFormElement>(null); const router = useRouter();
  const [pending, start] = useTransition();
  const [preview, setPreview] = useState<PreviewData | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  return (
    <form ref={ref} className="flex flex-col gap-3" onSubmit={(e) => {
      e.preventDefault(); const fd = new FormData(e.currentTarget);
      start(async () => {
        const r = await createCampaignAction(fd);
        setMsg({ ok: r.ok, text: r.ok ? (r.message ?? "Created.") : r.error });
        if (r.ok) { ref.current?.reset(); setPreview(null); router.refresh(); }
      });
    }}>
      <div className="flex flex-wrap items-end gap-3">
        <Label>Name<input name="name" required maxLength={120} className={`${inputCls} w-56`} /></Label>
        <Label>ZIP codes (blank = all)<input name="zips" placeholder="91301, 91302" className={`${inputCls} w-44`} /></Label>
        <Label>Cities (blank = all)<input name="cities" placeholder="Calabasas, Agoura Hills" className={`${inputCls} w-52`} /></Label>
        <Label>Script<select name="variantMode" defaultValue="AB_alternate" className={inputCls}><option value="A">A only</option><option value="B">B only</option><option value="AB_alternate">A/B alternate</option></select></Label>
        <Label>Max attempts per lead<input name="maxAttempts" type="number" min={1} max={10} defaultValue={3} className={`${inputCls} w-24`} /></Label>
      </div>
      <div className="flex flex-wrap items-center gap-4 text-sm">
        <label className="flex items-center gap-1.5"><input type="checkbox" name="cellOnly" defaultChecked />Cell numbers only</label>
        <label className="flex items-center gap-1.5"><input type="checkbox" name="excludeDoNotMail" defaultChecked />Exclude “Do Not Mail” leads</label>
        <label className="flex items-center gap-1.5"><input type="checkbox" name="start" />Start right away</label>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" disabled={pending} className={btnCls} onClick={() => {
          if (!ref.current) return; const fd = new FormData(ref.current);
          start(async () => { const r = await previewCampaignAction(fd); if (r.ok && r.data) { setPreview(r.data); setMsg(null); } else if (!r.ok) setMsg({ ok: false, text: r.error }); });
        }}>Preview eligible leads</button>
        <button type="submit" disabled={pending} className={btnPrimary}>{pending ? "Working…" : "Create campaign"}</button>
        {msg && <span role={msg.ok ? "status" : "alert"} className={`text-xs ${msg.ok ? "text-ok-fg" : "text-err-fg"}`}>{msg.text}</span>}
      </div>
      {preview && (
        <div role="status" className="rounded-field border border-border bg-card-muted p-3 text-sm">
          <strong className="tabular-nums">{preview.eligible}</strong> eligible of <span className="tabular-nums">{preview.matching}</span> matching leads.
          {Object.keys(preview.skipped).length > 0 && <span className="text-muted"> Skipped: {Object.entries(preview.skipped).map(([k, v]) => `${skipText(k)} ${v}`).join(", ")}.</span>}
          <span className="block text-xs text-muted">Time and capacity checks (kill switch, window, cooldown, quota) run at dial time.</span>
        </div>
      )}
    </form>
  );
}
