/**
 * One cue for "can I find this later?": the Save control's label says which
 * playlists the video is in.
 *
 *   Save       — in none (inactive)
 *   <name>     — exactly one playlist
 *   Saved (n)  — n playlists
 */
export function playlistMembershipLabel(
  playlistCount: number,
  playlistName?: string,
): { label: string; active: boolean } {
  if (playlistCount === 0) return { label: "Save", active: false };
  if (playlistCount === 1) {
    return { label: playlistName ?? "Saved", active: true };
  }
  return { label: `Saved (${playlistCount})`, active: true };
}
