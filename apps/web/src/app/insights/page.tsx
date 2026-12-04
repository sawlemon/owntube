import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { InsightsView } from "@/components/insights/insights-view";
import { PageHeader } from "@/components/layout/page-header";
import { auth } from "@/server/auth";

export const metadata: Metadata = { title: "Your watching" };

export default async function InsightsPage() {
  const session = await auth();
  if (!session?.user?.id) {
    redirect("/login?callbackUrl=/insights");
  }

  return (
    <main className="ot-page max-w-5xl space-y-8">
      <PageHeader
        title="Your watching"
        subtitle="When you watch, what you come back to, and how much of it you actually watch. Worked out on your own server from everything you've played."
      />
      <InsightsView />
    </main>
  );
}
