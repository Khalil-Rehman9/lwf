import Link from "next/link";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { shellView } from "@/lib/queries";
import { PageHeader, ErrorBox, btnCls } from "@/components/ui";

export const dynamic = "force-dynamic";

/** Calls to make. Interim page with the pending count; the ordered queue (state, next call time, Call now / Skip) lands with phase 4. */
export default async function QueuePage() {
  const s = await getSession(); if (!s) redirect("/login");
  const v = await shellView(s).catch(() => null);
  return (
    <>
      <PageHeader title="Calls to make" sub={v ? `${v.counts.queue.toLocaleString("en-US")} leads still pending in running campaigns` : undefined}>
        <Link href="/campaigns" className={btnCls}>Open campaigns</Link>
      </PageHeader>
      {!v && <ErrorBox>Could not load the queue. Refresh the page.</ErrorBox>}
    </>
  );
}
