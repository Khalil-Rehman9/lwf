import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { Badge, Card, Label, PageHeader, inputCls } from "@/components/ui";
import { ActionForm } from "@/components/action-form";
import { changePasswordAction } from "@/app/actions/account";

export default async function AccountPage() {
  const s = await getSession(); if (!s) redirect("/login");
  return (
    <>
      <PageHeader title="Account" sub={<>Signed in as <b>{s.username}</b> <Badge tone="neutral">{s.role}</Badge></>} />
      <Card title="Change password" className="max-w-md">
        <ActionForm action={changePasswordAction} submit="Change password" variant="primary" resetOnSuccess className="flex flex-col gap-3">
          <Label>Current password<input name="currentPassword" type="password" required autoComplete="current-password" className={inputCls} /></Label>
          <Label>New password<input name="newPassword" type="password" required minLength={12} maxLength={128} autoComplete="new-password" className={inputCls} /></Label>
          <Label>Confirm new password<input name="confirmPassword" type="password" required minLength={12} maxLength={128} autoComplete="new-password" className={inputCls} /></Label>
          <p className="text-xs text-muted">12 to 128 characters, different from the current password and your username.</p>
        </ActionForm>
      </Card>
    </>
  );
}
