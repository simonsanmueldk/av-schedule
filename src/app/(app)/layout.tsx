import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/shell/AppShell";
import { SESSION_COOKIE, verifySessionToken } from "@/lib/auth/session";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  // Defence in depth: the proxy already guards every route.
  const user = await verifySessionToken((await cookies()).get(SESSION_COOKIE)?.value);
  if (!user) redirect("/login");
  return <AppShell>{children}</AppShell>;
}
