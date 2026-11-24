import { LoginForm } from "./login-form";
import { ThemeToggle } from "@/components/nav";

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next } = await searchParams;
  const safe = next && next.startsWith("/") && !next.startsWith("//") ? next : "/";
  return (
    <div className="grid min-h-screen bg-canvas lg:grid-cols-[1.1fr_1fr]">
      <aside aria-hidden="true" className="relative hidden flex-col justify-end gap-3.5 overflow-hidden p-12 text-white lg:flex"
        style={{ backgroundColor: "#0a3d36", backgroundImage: "linear-gradient(90deg,rgba(4,26,22,.9) 0%,rgba(4,26,22,.5) 45%,rgba(4,26,22,.2) 100%),radial-gradient(ellipse 40% 80% at 70% 40%,rgba(155,232,214,.5),rgba(155,232,214,0) 70%),repeating-linear-gradient(90deg,#0b4a41 0,#108474 8px,#1fa592 11px,#0d5b50 15px,#083d35 21px,#14907f 26px,#0a4a41 31px)" }}>
        <span className="inline-flex min-h-7 w-fit items-center rounded-full border border-white/20 bg-[rgba(4,26,22,.7)] px-3 text-xs">HELOC outreach pilot</span>
        <p className="text-[30px] font-semibold leading-[1.1] tracking-[-0.025em]">Alex books the call.<br />Tal takes it from there.</p>
        <p className="max-w-[420px] text-sm text-[#d6f1ea]">Live floor, call review, leads and Tal&apos;s calendar in one place.</p>
      </aside>
      <main className="page-rise relative mx-auto flex w-full max-w-[420px] flex-col justify-center px-4 py-8">
        <div className="absolute right-4 top-4"><ThemeToggle /></div>
        <div className="mb-6 flex items-center gap-2.5">
          <span className="flex h-7 w-7 items-center justify-center rounded-[9px] bg-brand text-sm font-bold text-white">A</span>
          <span><b className="block text-sm leading-tight tracking-[-0.02em]">Alex</b><span className="text-[11px] text-muted">Light Work Finance</span></span>
        </div>
        <LoginForm next={safe} />
      </main>
    </div>
  );
}
