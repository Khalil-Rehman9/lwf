import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { MATRIX, type Permission } from "@/lib/rbac";
import { accountView } from "@/lib/read-monitor";
import { fmtPT } from "@/lib/time";
import { changePasswordAction } from "@/app/actions/account";
import { Mark, PageTitle } from "@/components/admin/bits";
import { PasswordForm } from "@/components/admin/password-form";
import { SignOutButton } from "@/components/admin/sign-out";

export const dynamic = "force-dynamic";
const RULES: { label: string; perms: Permission[] }[] = [
  { label: "Place calls (New call, Call now)", perms: ["call_now"] },
  { label: "Turn the kill switch on", perms: ["kill_switch_on"] },
  { label: "Turn the kill switch off", perms: ["kill_switch_off"] },
  { label: "Live mode, SMS, team test numbers", perms: ["mode_live", "sms_toggle", "test_numbers"] },
  { label: "Remove a number from Do not call", perms: ["dnc_delete"] },
];
const minRole = (perms: Permission[]) => (perms.every((p) => MATRIX[p].length === 1 && MATRIX[p][0] === "admin") ? "Admins only" : "Admins and operators");

export default async function AccountPage() {
  const s = await getSession(); if (!s) redirect("/login");
  const a = await accountView(s).catch(() => ({ passwordChangedAt: null }));
  const ini = s.username.replace(/[^a-z0-9]/gi, "").slice(0, 2).toUpperCase();
  return (
    <div className="flex flex-col gap-4">
      <PageTitle title="Account" sub={<>Signed in as <span className="font-mono text-rc-text">{s.username}</span> · role <span className="font-mono text-rc-text">{s.role}</span></>}><SignOutButton /></PageTitle>
      <div className="grid items-start gap-4 min-[1000px]:grid-cols-[1fr_1.15fr]">
        <div className="flex min-w-0 flex-col gap-4">
          <section aria-label="Profile" className="overflow-hidden rounded-rc-card border border-rc-border bg-rc-surface">
            <div className="relative h-[90px] bg-rc-ink [background-image:repeating-linear-gradient(135deg,rgba(255,255,255,.05)_0_1px,transparent_1px_22px)]">
              <span aria-hidden="true" className="absolute right-11 top-7 flex flex-col items-end gap-[5px]">
                <i className="block h-[7px] w-12 origin-left animate-[rc-lb1_.55s_var(--rc-ease-enter)_both] rounded-[2px] bg-white" /><i className="block h-[7px] w-20 origin-left animate-[rc-lb2_.55s_var(--rc-ease-enter)_both] rounded-[2px] bg-white" /><i className="block h-[7px] w-12 animate-[rc-lb3_.55s_var(--rc-ease-enter)_both] rounded-[2px] bg-white" />
              </span>
              <span aria-hidden="true" className="absolute -bottom-8 left-4 inline-flex size-[66px] items-center justify-center rounded-full border-4 border-rc-surface bg-rc-ink text-xl font-semibold text-rc-on-ink">{ini}</span>
            </div>
            <div className="px-4 pb-4 pt-10">
              <div className="font-mono text-xl font-semibold">{s.username}</div>
              <dl className="m-0 mt-3 flex flex-col gap-2 text-[13px]">
                <div className="flex justify-between gap-3"><dt className="text-rc-text-2">Username</dt><dd className="m-0 font-mono">{s.username}</dd></div>
                <div className="flex justify-between gap-3"><dt className="text-rc-text-2">Role</dt><dd className="m-0 font-mono">{s.role}</dd></div>
                <div className="flex justify-between gap-3"><dt className="text-rc-text-2">Password changed</dt><dd className="m-0 font-mono">{a.passwordChangedAt ? `${fmtPT(a.passwordChangedAt, "MMM d · h:mm a")} PT` : "Not since setup"}</dd></div>
              </dl>
            </div>
          </section>
          <section aria-label="What you can do" className="overflow-hidden rounded-rc-card border border-rc-border bg-rc-surface">
            <header className="flex items-baseline justify-between gap-2 border-b border-rc-border px-4 py-3"><h2 className="m-0 text-base font-semibold">What you can do</h2><span className="font-mono text-xs text-rc-muted">role · {s.role}</span></header>
            <ul className="m-0 flex list-none flex-col gap-3 p-4">
              {RULES.map((r) => {
                const yes = r.perms.every((p) => MATRIX[p].includes(s.role));
                return (
                  <li key={r.label} className={`flex items-center gap-3 text-sm ${yes ? "" : "text-rc-muted"}`}>
                    {yes ? <span aria-hidden="true" className="inline-flex size-[22px] items-center justify-center rounded-[6px] bg-rc-success-tint text-rc-success-text">✓</span> : <Mark kind="lock" />}
                    <span className="flex-1">{r.label}<span className="sr-only">{yes ? " (allowed)" : " (not allowed)"}</span></span>
                    {!yes && <span className="text-xs">{minRole(r.perms)}</span>}
                  </li>
                );
              })}
            </ul>
            <p className="m-0 px-4 pb-4 text-xs text-rc-muted">Controls you can’t use are disabled. The server checks your role again on every change.</p>
          </section>
        </div>
        <section aria-label="Change password" className="overflow-hidden rounded-rc-card border border-rc-border bg-rc-surface">
          <header className="border-b border-rc-border px-4 py-3"><h2 className="m-0 text-base font-semibold">Change password</h2></header>
          <div className="p-4"><PasswordForm username={s.username} action={changePasswordAction} /></div>
        </section>
      </div>
    </div>
  );
}
