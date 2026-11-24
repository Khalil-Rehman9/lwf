/** (310) ***-**42 style masking; accepts E.164 or any US number. */
export function maskPhone(p: string | null | undefined): string {
  const d = (p ?? "").replace(/\D/g, "").slice(-10);
  if (d.length < 10) return "···";
  return `(${d.slice(0, 3)}) ···-${d.slice(6)}`;
}
export const last4 = (p: string) => p.replace(/\D/g, "").slice(-4);
