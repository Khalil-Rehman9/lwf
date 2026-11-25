import { notFound } from "next/navigation";
/** Unknown URLs answer a real 404 (outside the app layout there is no loading UI to commit a 200 first). */
export default function Missing() { notFound(); }
