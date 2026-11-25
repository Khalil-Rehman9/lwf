/** URL state for drawers and side panels: `?panel=<name>&id=<id>`. Other params (filters, page) are kept so a drawer opens over the same view and Back closes it. */
export const PANEL = "panel";
export const PANEL_ID = "id";

type Params = URLSearchParams | Record<string, string | string[] | undefined> | string;
function toParams(p: Params): URLSearchParams {
  if (typeof p === "string") return new URLSearchParams(p.startsWith("?") ? p.slice(1) : p);
  if (p instanceof URLSearchParams) return new URLSearchParams(p);
  const out = new URLSearchParams();
  for (const [k, v] of Object.entries(p)) { if (Array.isArray(v)) v.forEach((x) => out.append(k, x)); else if (v != null) out.set(k, v); }
  return out;
}
const build = (path: string, q: URLSearchParams) => { const s = q.toString(); return s ? `${path}?${s}` : path; };

/** Href that opens `panel` (optionally for `id`) on `path`, keeping the other params. */
export function openPanelHref(path: string, params: Params, panel: string, id?: string | null): string {
  const q = toParams(params); q.set(PANEL, panel);
  if (id) q.set(PANEL_ID, id); else q.delete(PANEL_ID);
  return build(path, q);
}
/** Href with the panel closed. */
export function closePanelHref(path: string, params: Params): string {
  const q = toParams(params); q.delete(PANEL); q.delete(PANEL_ID);
  return build(path, q);
}
/** Href with one param changed (null removes it); resets `page` unless that is the param being set. Use for filter chips and segmented controls. */
export function withParam(path: string, params: Params, key: string, value: string | null): string {
  const q = toParams(params);
  if (value == null || value === "") q.delete(key); else q.set(key, value);
  if (key !== "page") q.delete("page");
  return build(path, q);
}
/** Which panel is open, if any: `{ panel, id }`. */
export function readPanel(params: Params): { panel: string | null; id: string | null } {
  const q = toParams(params);
  return { panel: q.get(PANEL), id: q.get(PANEL_ID) };
}
