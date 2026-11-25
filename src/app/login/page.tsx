import { ShieldCheck } from "lucide-react";
import { LoginForm } from "./login-form";
import { LoginArt } from "./login-art";
import { MarkBars } from "@/components/shell/logo";
import "./login.css";

export const metadata = { title: "Sign in · Reconnect" };

/** Sign in (handoff v3, 01-sign-in): illustrated panel left, username + password right. Under 1100px (where the handoff flex-wrap stacks the columns) the panel becomes a short dark band with logo + headline. */
export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next } = await searchParams;
  const safe = next && next.startsWith("/") && !next.startsWith("//") ? next : "/";
  return (
    <div className="flex min-h-screen flex-col gap-2.5 bg-rc-canvas p-2.5 font-sans text-rc-text min-[1100px]:flex-row">
      <section aria-label="Reconnect" className="relative min-h-[220px] overflow-hidden rounded-[22px] sm:min-h-[260px] min-[1100px]:min-h-[calc(100vh-20px)] min-[1100px]:flex-[1_1_560px]"
        style={{ background: "radial-gradient(120% 80% at 50% 40%, #232321 0%, #141413 60%, #0F0F0E 100%)" }}>
        <LoginArt />
        <div className="rc-logo absolute left-6 top-6 flex items-center gap-3 sm:left-8 sm:top-7">
          <span className="flex size-9 items-center justify-center rounded-[10px] bg-white"><MarkBars size={19} animate fill="#111111" /></span>
          <span className="font-logo leading-none">
            <span className="block text-[19px] font-bold tracking-[-0.02em] text-white">Re<span className="text-rc-dark-muted">connect</span></span>
            <span className="mt-[3px] block text-xs text-rc-faint">by ReStructure AI</span>
          </span>
        </div>
        {/* Illustration only: no real homeowner data is ever shown before sign-in. */}
        <div aria-hidden="true" className="lg-up-late absolute bottom-[150px] left-8 hidden w-[330px] rounded-xl border border-rc-dark-border bg-[rgba(40,40,38,.82)] px-4 py-3 text-rc-dark-text backdrop-blur-[6px] min-[1100px]:block">
          <div className="flex items-center gap-1.5 text-xs text-rc-dark-muted"><span className="size-1.5 rounded-full bg-rc-live" />Reconnect just booked a call · <span className="font-mono">11:40 AM</span></div>
          <div className="mt-1 text-sm leading-[1.4]">A West Hills homeowner · Wed 3:00 PM with Tal</div>
        </div>
        <p className="absolute bottom-6 left-6 right-6 m-0 text-[26px] font-semibold leading-[1.12] tracking-[-0.025em] text-white sm:bottom-[34px] sm:left-8 sm:text-[30px] min-[1100px]:text-[40px]">
          Reconnect makes the calls.<br /><span className="text-rc-faint">Tal takes the meetings.</span>
        </p>
      </section>
      <main className="relative flex flex-col items-center justify-center px-4 pb-6 pt-8 sm:pb-16 sm:px-6 min-[1100px]:flex-[1_1_520px] min-[1100px]:py-10">
        <LoginForm next={safe} />
        <footer className="mt-10 flex w-full max-w-[420px] flex-wrap justify-between gap-2 text-xs text-rc-faint sm:absolute sm:bottom-[22px] sm:left-0 sm:right-0 sm:mt-0 sm:max-w-none sm:px-8">
          <span>© {new Date().getFullYear()} Reconnect · ReStructure AI</span>
          <span className="inline-flex items-center gap-1.5"><ShieldCheck className="size-3.5" aria-hidden="true" />Calls and recordings stay private</span>
        </footer>
      </main>
    </div>
  );
}
