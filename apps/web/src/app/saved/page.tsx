import { redirect } from "next/navigation";

/** Saved was folded into playlists; old links and bookmarks land there. */
export default function SavedPage() {
  redirect("/playlists");
}
