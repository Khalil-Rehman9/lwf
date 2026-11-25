import { LoginForm } from "./login-form";
import { Lockup } from "@/components/shell/logo";

/** Interim sign-in on the Reconnect brand. The two-column illustrated layout from the handoff lands in phase 3. */
export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next } = await searchParams;
  const safe = next && next.startsWith("/") && !next.startsWith("//") ? next : "/";
  return (
    <div className="grid min-h-screen gap-2 bg-rc-canvas p-2 lg:grid-cols-[1.1fr_1fr]">
      <aside aria-hidden="true" className="relative hidden flex-col justify-end gap-3.5 overflow-hidden rounded-[22px] p-12 text-rc-dark-text lg:flex"
        style={{ background: "radial-gradient(ellipse 80% 70% at 30% 30%, #2A2A28 0%, #141413 70%)" }}>
        <p className="text-[32px] font-medium leading-[1.15] tracking-[-0.02em]">Reconnect makes the calls.<br /><span className="text-rc-dark-muted">Tal takes the meetings.</span></p>
      </aside>
      <main className="page-rise relative mx-auto flex w-full max-w-[420px] flex-col justify-center px-4 py-8">
        <div className="mb-8"><Lockup /></div>
        <LoginForm next={safe} />
      </main>
    </div>
  );
}
