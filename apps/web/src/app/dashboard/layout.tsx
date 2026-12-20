import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import React from "react";
import { DashboardNav } from "@/components/venue-os/DashboardNav";
import { SESSION_COOKIE_NAME, verifySessionToken } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const cookieStore = cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  const session = token ? await verifySessionToken(token) : null;

  if (!session || session.role === "player") {
    redirect("/login?next=/dashboard/onboarding");
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <DashboardNav role={session.role} userPhone={session.phone} />
      <main className="pb-20 md:pb-8 md:pl-64">
        <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6 lg:px-8">
          {children}
        </div>
      </main>
    </div>
  );
}
