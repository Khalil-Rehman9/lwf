import { CalendarMenu } from "@/components/calendar/menu";

/** Calendar second menu; the open booking (?panel=booking&id=) is highlighted. */
export default async function CalendarSecondMenu({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  return <CalendarMenu base="/calendar" activeId={sp.panel === "booking" && typeof sp.id === "string" ? sp.id : undefined} />;
}
