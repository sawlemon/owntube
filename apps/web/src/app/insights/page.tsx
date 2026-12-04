import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { InsightsView } from "@/components/insights/insights-view";
import { auth } from "@/server/auth";

export const metadata: Metadata = { title: "Your watching" };

export default async function InsightsPage() {
  const session = await auth();
  if (!session?.user?.id) {
    redirect("/login?callbackUrl=/insights");
  }

  return (
    <main className="ot-page max-w-5xl">
      {/* The view reads ?tab= from the URL, which needs a boundary. */}
      <Suspense fallback={null}>
        <InsightsView />
      </Suspense>
    </main>
  );
}
