import { HomeFeedClient } from "@/components/home/home-feed-client";
import { HomeModeSwitch } from "@/components/home/home-mode-switch";
import { auth } from "@/server/auth";
import { getDb } from "@/server/db/client";
import {
  getUserSettings,
  normalizeTrendingRegionStored,
} from "@/server/settings/profile";

export default async function RecommendedPage() {
  const session = await auth();
  const rawUserId = session?.user?.id;
  const userId =
    typeof rawUserId === "string" ? Number.parseInt(rawUserId, 10) : Number.NaN;
  const isAuthed = Number.isFinite(userId) && userId > 0;
  const region = isAuthed
    ? normalizeTrendingRegionStored(
        getUserSettings(getDb(), userId).trendingRegion,
      )
    : "US";

  return (
    <main className="ot-page">
      {/* Below md the topbar has no room: the mode switch leads the page. */}
      <HomeModeSwitch labels className="mb-4 md:hidden" />
      <HomeFeedClient region={region} isAuthed={isAuthed} />
    </main>
  );
}
