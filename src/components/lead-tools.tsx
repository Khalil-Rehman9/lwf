"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ActionForm, ToggleSwitch } from "./action-form";
import { btnCls, btnSm, inputCls, Label, Badge } from "./ui";
import { flagAction, callNowAction, showNumberAction, dncLeadAction } from "@/app/actions/leads";

export function LeadFlags({ leadId, suppressed, consent, approved, dnc, canManage, canDnc }: { leadId: string; suppressed: boolean; consent: boolean; approved: boolean; dnc: boolean; canManage: boolean; canDnc: boolean }) {
  const [askSource, setAskSource] = useState(false);
  const title = canManage ? undefined : "Your role cannot change flags";
  return (
    <div className="flex min-w-[13.5rem] flex-wrap items-center gap-1.5">
      <ToggleSwitch action={flagAction} fields={{ leadId, flag: "suppressed" }} on={suppressed} label="Suppressed" danger disabled={!canManage} title={title} />
      {consent || !canManage
        ? <ToggleSwitch action={flagAction} fields={{ leadId, flag: "consent" }} on={consent} label="Consent" disabled={!canManage} title={title} confirm={consent ? "Remove consent for this lead?" : undefined} />
        : <button type="button" role="switch" aria-checked={false} onClick={() => setAskSource((v) => !v)} className="inline-flex min-h-8 items-center gap-1.5 whitespace-nowrap rounded-full border border-border bg-card px-3 text-xs font-medium text-muted hover:bg-hover"><span aria-hidden className="inline-block h-2 w-2 rounded-full bg-[var(--dot-off)]" />Consent Off</button>}
      <ToggleSwitch action={flagAction} fields={{ leadId, flag: "approved" }} on={approved} label="Approved" disabled={!canManage} title={title} />
      <ToggleSwitch action={dncLeadAction} fields={{ leadId }} on={dnc} label="DNC" danger disabled={!canDnc || dnc} title={dnc ? "On the Do not call list. An admin removes it on the Do not call page." : canDnc ? "Add this number to Do not call" : "Your role cannot add DNC"} confirm="Add this number to the Do not call list?" />
      {askSource && (
        <ActionForm action={flagAction} submit="Record consent" variant="primary" onResult={(r) => r.ok && setAskSource(false)} className="flex basis-full items-end gap-2">
          <input type="hidden" name="leadId" value={leadId} /><input type="hidden" name="flag" value="consent" /><input type="hidden" name="on" value="true" />
          <Label>Consent source<input name="consentSource" required minLength={2} placeholder="e.g. web form 2026-11-02" className={`${inputCls} w-56`} /></Label>
        </ActionForm>
      )}
    </div>
  );
}

export function ShowNumber({ leadId, masked, allowed }: { leadId: string; masked: string; allowed: boolean }) {
  const [full, setFull] = useState<string | null>(null); const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5 whitespace-nowrap">
      <span className="tabular-nums">{full ?? masked}</span>
      {allowed && !full && (
        <button type="button" disabled={busy} className="min-h-6 text-xs font-medium text-link hover:underline" onClick={async () => {
          setBusy(true); const fd = new FormData(); fd.set("leadId", leadId);
          const r = await showNumberAction(fd); setBusy(false);
          if (r.ok && r.data) { setFull(r.data.phone); setErr(null); timer.current = setTimeout(() => setFull(null), 30_000); } else if (!r.ok) setErr(r.error);
        }}>Show</button>
      )}
      {full && <button type="button" className="text-xs text-muted hover:underline" onClick={() => setFull(null)}>Hide</button>}
      {err && <span role="alert" className="text-xs text-err-fg">{err}</span>}
    </span>
  );
}

export function CallNow({ leadId, mode, testNumbers, disabledReason }: { leadId: string; mode: "test" | "live"; testNumbers: string[]; disabledReason?: string }) {
  const [open, setOpen] = useState(false);
  const [callId, setCallId] = useState<string | null>(null);
  if (disabledReason) return <button type="button" disabled title={disabledReason} className={`${btnCls} ${btnSm}`}>Call now</button>;
  return (
    <div className="inline-flex flex-col items-start gap-2">
      <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} className={`${btnCls} ${btnSm}`}>Call now</button>
      {open && (
        <ActionForm action={callNowAction} submit={mode === "test" ? "Place test call" : "Place live call"} variant="primary" onResult={(r) => r.ok && setCallId((r.data as { callId?: string } | undefined)?.callId ?? null)}
          confirm={mode === "live" ? "This dials the real homeowner. Continue?" : undefined} className="flex flex-wrap items-end gap-2 rounded-field border border-border bg-card-muted p-2">
          <input type="hidden" name="leadId" value={leadId} />
          <Label>Script<select name="variant" className={inputCls}><option value="A">A</option><option value="B">B</option></select></Label>
          {mode === "test" ? (
            <Label>Test number<select name="testIndex" className={inputCls} defaultValue="auto"><option value="auto">Auto (team test number)</option>{testNumbers.map((n, i) => <option key={n + i} value={i}>{n}</option>)}</select></Label>
          ) : <Badge tone="bad">Live: dials the homeowner</Badge>}
          {callId && <Link href={`/calls/${callId}`} className="text-xs text-link hover:underline">Open call</Link>}
        </ActionForm>
      )}
    </div>
  );
}
