import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { floorSnapshot } from "@/lib/queries";
import { FloorLive } from "@/components/floor-live";
import { ActionForm } from "@/components/action-form";
import { callMeAction } from "@/app/actions/floor";
import { Card, ErrorBox, Label, PageHeader, inputCls } from "@/components/ui";

export default async function FloorPage() {
  const s = await getSession(); if (!s) redirect("/login");
  let snap: Awaited<ReturnType<typeof floorSnapshot>> | null = null; let failed = false;
  try { snap = await floorSnapshot(s); } catch { failed = true; }
  return (
    <>
      <PageHeader title="Floor" sub="Live view of Reconnect's calls. Times are Pacific." />
      {can(s.role, "call_now") && (
        <Card title="Test Reconnect on your phone" className="mb-5">
          <ActionForm action={callMeAction} submit="Call me" variant="primary" resetOnSuccess className="grid gap-3 sm:flex sm:flex-wrap sm:items-end sm:gap-2">
            <Label>Name<input name="name" required maxLength={80} placeholder="Your name" className={`${inputCls} w-full sm:w-44`} /></Label>
            <Label>Your number<input name="number" required inputMode="tel" autoComplete="off" placeholder="(555) 555-0100" className={`${inputCls} w-full sm:w-44`} /></Label>
            <Label>Script<select name="variant" className={`${inputCls} w-full sm:w-auto`}><option value="A">Script A (ask to text)</option><option value="B">Script B</option></select></Label>
          </ActionForm>
          <p className="mt-2 text-xs text-muted">Reconnect dials only the number you type. The kill switch, mode and Do not call rules still apply.</p>
        </Card>
      )}
      {failed || !snap ? <ErrorBox>Could not load the floor. Refresh the page; if it keeps failing check the database connection.</ErrorBox> : <FloorLive initial={snap} />}
    </>
  );
}
