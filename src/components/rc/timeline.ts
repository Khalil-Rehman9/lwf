/** Pure helpers for the transcript (kept out of the .tsx so tests and server code can import them). */
export type TranscriptTurn = { role: string; message: string; timeInCallSecs?: number };
export type ToolEvent = { id: string; name: string; atSec: number | null; detail?: string; tone?: "default" | "warning" | "danger" };
type Item = { kind: "turn"; i: number; at: number | null; turn: TranscriptTurn } | { kind: "tool"; at: number | null; tool: ToolEvent };

/** Merge turns and tool events by time; events without a time go last. Pure (exported for tests). */
export function mergeTimeline(turns: TranscriptTurn[], tools: ToolEvent[]): Item[] {
  const items: Item[] = turns.map((turn, i) => ({ kind: "turn", i, at: turn.timeInCallSecs ?? null, turn }));
  for (const tool of tools) items.push({ kind: "tool", at: tool.atSec, tool });
  const key = (x: Item) => (x.at == null ? Number.POSITIVE_INFINITY : x.at);
  return items.map((x, order) => ({ x, order })).sort((a, b) => key(a.x) - key(b.x) || (a.x.kind === b.x.kind ? a.order - b.order : a.x.kind === "turn" ? -1 : 1)).map(({ x }) => x);
}
/** Index of the turn being spoken at `time` (last turn that started at or before it). */
export function activeTurn(turns: TranscriptTurn[], time: number): number {
  let idx = -1;
  turns.forEach((t, i) => { if (t.timeInCallSecs != null && t.timeInCallSecs <= time + 0.05) idx = i; });
  return idx;
}
