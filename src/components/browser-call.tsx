"use client";
/**
 * Browser test call (New call drawer): the operator talks to the real agent over WebRTC from the laptop, no phone line.
 * The server mints the session and the call row (startBrowserCall); this component only drives the microphone and shows the turns as they happen.
 */
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Mic, PhoneOff } from "lucide-react";
import { browserCallAction, browserCallEndedAction } from "@/app/actions/floor";
import { InfoBox, buttonClass } from "@/components/rc";

type Phase = "idle" | "starting" | "connecting" | "connected" | "ended" | "error";
type Line = { who: "agent" | "you"; text: string };
type Live = { endSession: () => Promise<void> };
const INPUT = "h-10 w-full rounded-rc-control border border-rc-border bg-rc-surface px-3 text-sm font-normal outline-none focus:ring-2 focus:ring-rc-ink";
const fdFor = (callId: string) => { const fd = new FormData(); fd.set("callId", callId); return fd; };

export function BrowserCall({ onDone }: { onDone?: () => void }) {
  const [name, setName] = useState("");
  const [variant, setVariant] = useState<"A" | "B">("A");
  const [phase, setPhase] = useState<Phase>("idle");
  const [mode, setMode] = useState<"speaking" | "listening" | null>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [callId, setCallId] = useState<string | null>(null);
  const live = useRef<Live | null>(null);

  // Leaving the drawer or the page hangs up; the server side is told by onDisconnect.
  useEffect(() => () => { void live.current?.endSession(); }, []);

  async function start() {
    setError(null); setLines([]); setMode(null); setPhase("starting");
    const fd = new FormData(); fd.set("name", name); fd.set("variant", variant);
    const r = await browserCallAction(fd);
    if (!r.ok || !r.data) { setError(r.ok ? "No session came back. Try again." : r.error); setPhase("error"); return; }
    const d = r.data; setCallId(d.callId);
    if (d.token.startsWith("tok_mock_")) { setPhase("connected"); setLines([{ who: "agent", text: "Mock providers are on, so there is no live audio on this machine. The call row exists and shows under Calls with “Include seeded”." }]); return; }
    try {
      await navigator.mediaDevices.getUserMedia({ audio: true });
      setPhase("connecting");
      const { Conversation } = await import("@elevenlabs/client");
      live.current = await Conversation.startSession({
        conversationToken: d.token, connectionType: "webrtc", dynamicVariables: d.variables,
        onConnect: () => setPhase("connected"),
        onDisconnect: () => { live.current = null; setPhase("ended"); void browserCallEndedAction(fdFor(d.callId)); onDone?.(); },
        onMessage: (m) => { const who = (m as { role?: string }).role === "agent" || m.source === "ai" ? "agent" : "you"; setLines((l) => [...l, { who, text: m.message }]); },
        onModeChange: ({ mode: next }) => setMode(next),
        onError: (message) => setError(message),
      });
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : "Could not start the browser call. Allow the microphone and try again.");
      setPhase("error"); void browserCallEndedAction(fdFor(d.callId));
    }
  }
  async function end() {
    const c = live.current; live.current = null;
    try { await c?.endSession(); } catch { /* already closed */ }
    if (callId) void browserCallEndedAction(fdFor(callId));
    setPhase("ended"); onDone?.();
  }
  const inCall = phase === "starting" || phase === "connecting" || phase === "connected";

  return (
    <div className="flex flex-col gap-3">
      {!inCall ? (
        <>
          <label className="flex flex-col gap-1.5 text-[13px] font-medium">Homeowner name<input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder="Your name" className={INPUT} /></label>
          <label className="flex flex-col gap-1.5 text-[13px] font-medium">Script<select value={variant} onChange={(e) => setVariant(e.target.value as "A" | "B")} className={INPUT}><option value="A">Variant A · ask to text</option><option value="B">Variant B · ask to book</option></select></label>
          <button type="button" onClick={() => void start()} className={buttonClass("secondary")}><Mic aria-hidden="true" /> Talk to Reconnect</button>
          <InfoBox>Uses your microphone and speakers, no phone line. Same agent, tools and transcript as a real call; it shows under Calls with “Include seeded”.</InfoBox>
        </>
      ) : (
        <>
          <p className="m-0 text-[13px] text-rc-muted" role="status" aria-live="polite">{phase === "starting" ? "Preparing the call…" : phase === "connecting" ? "Connecting…" : mode === "speaking" ? "Reconnect is speaking" : "Listening, speak now"}</p>
          <button type="button" onClick={() => void end()} className={buttonClass("danger")}><PhoneOff aria-hidden="true" /> End</button>
        </>
      )}
      {lines.length > 0 && (
        <ol className="m-0 flex max-h-56 list-none flex-col gap-1.5 overflow-y-auto p-0 text-[13px]" aria-label="Transcript so far">
          {lines.map((l, i) => <li key={i}><span className="font-medium">{l.who === "agent" ? "Reconnect" : "You"}:</span> {l.text}</li>)}
        </ol>
      )}
      {error && <p className="m-0 text-[13px] text-rc-danger-text" role="alert">{error}</p>}
      {phase === "ended" && callId && <p className="m-0 text-[13px]">Call ended. <Link href={`/calls/${callId}`}>Open the call</Link> for the transcript and QA once the agent reports it.</p>}
    </div>
  );
}
