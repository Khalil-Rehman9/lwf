const ENTITY = new Set(["trust", "family", "living", "revocable", "rlt", "fmtr", "irrevocable", "the", "estate", "of", "llc", "inc", "survivors", "survivor", "marital", "separate", "property", "community", "ttee", "trustee", "trustees", "tr", "et", "al", "jt", "ten", "dated"]);
/** "The Irina Atlasman Family Trust & Irina Atlasman" -> ["Irina"] ; first names, entity words stripped. */
export function firstNamesFrom(owners: string): string[] {
  const out: string[] = [];
  for (const part of owners.split(/\s*(?:&|\band\b|;|\/)\s*/i)) {
    const w = part.replace(/[^A-Za-z' -]/g, " ").split(/\s+/).filter(Boolean).filter((x) => !ENTITY.has(x.toLowerCase()));
    if (w.length === 0) continue;
    const f = w[0]; const name = f[0].toUpperCase() + f.slice(1).toLowerCase();
    if (!out.includes(name)) out.push(name);
  }
  return out;
}
