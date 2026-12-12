import { redirect } from "next/navigation";
import { PageHeader } from "@/components/layout/page-header";
import { TakeoutGuide } from "@/components/onboarding/takeout-guide";
import { auth } from "@/server/auth";

export default async function ImportPage() {
  const session = await auth();
  if (!session?.user?.id) {
    redirect("/login?callbackUrl=/import");
  }

  return (
    <main className="ot-page">
      <div className="mx-auto w-full max-w-xl">
        <PageHeader
          title="Import from YouTube"
          subtitle="Bring your subscriptions and watch history over from Google Takeout. Importing the same export again won't add anything twice."
        />
        <section className="ot-surface-card p-5 shadow-sm sm:p-6">
          <TakeoutGuide />
        </section>
      </div>
    </main>
  );
}
