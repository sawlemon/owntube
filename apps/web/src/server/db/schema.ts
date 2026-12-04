import { sql } from "drizzle-orm";
import {
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

export const users = sqliteTable("users", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  email: text("email").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  /** Generated Basic-Auth secret for the companion's RSS feeds (hex, plaintext
   * on purpose: the settings UI must show it, and only its hash leaves home). */
  rssPass: text("rss_pass"),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
});

/**
 * Revocable Bearer tokens for services (e.g. the n8n playback mesh), managed in
 * Settings. Only a SHA-256 of the token is stored; the token itself is shown
 * once at creation. `scopes` is a JSON array of API_TOKEN_SCOPES keys.
 */
export const apiTokens = sqliteTable(
  "api_tokens",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    label: text("label").notNull(),
    tokenHash: text("token_hash").notNull(),
    scopes: text("scopes").notNull(),
    createdAt: integer("created_at").notNull(),
    lastUsedAt: integer("last_used_at"),
    revokedAt: integer("revoked_at"),
  },
  (t) => [
    uniqueIndex("api_tokens_hash_uidx").on(t.tokenHash),
    index("api_tokens_user_idx").on(t.userId),
  ],
);

export const userProfile = sqliteTable("user_profile", {
  userId: integer("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  profileJson: text("profile_json").notNull(),
  updatedAt: integer("updated_at").notNull(),
});

export const watchHistory = sqliteTable(
  "watch_history",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    videoId: text("video_id").notNull(),
    channelId: text("channel_id").notNull(),
    startedAt: integer("started_at").notNull(),
    durationWatched: integer("duration_watched").notNull().default(0),
    /** Last real playback position (video.currentTime) for resume; 0 = unknown. */
    positionSeconds: integer("position_seconds").notNull().default(0),
    completed: integer("completed").notNull().default(0),
    /** Total video length when the watch was recorded; 0 = unknown (pre-tracking rows, engagement signals ignore them). */
    videoDurationSeconds: integer("video_duration_seconds")
      .notNull()
      .default(0),
    isDeleted: integer("is_deleted").notNull().default(0),
    /** 1 when recorded from the Shorts feed — excluded from the long-form recommendation signal. */
    isShort: integer("is_short").notNull().default(0),
    /** Denormalized at watch time so history search/display work without upstream fetches; null on pre-migration rows. */
    videoTitle: text("video_title"),
    channelName: text("channel_name"),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [
    index("watch_history_user_started_idx").on(t.userId, t.startedAt),
    index("watch_history_video_idx").on(t.videoId),
    index("watch_history_channel_idx").on(t.channelId),
    // One active row per (user, video); duplicates are soft-deleted.
    uniqueIndex("watch_history_user_video_active_uidx")
      .on(t.userId, t.videoId)
      .where(sql`is_deleted = 0`),
  ],
);

/**
 * One row per sitting with a video, kept forever (watch_history keeps only the
 * latest state per video). Live rows are written by the player's recorder
 * (components/player/play-session-recorder.tsx) as cumulative totals; Takeout
 * rows are each listed watch, with only the time known. Which play of a video
 * a row is comes from ordering by startedAt, never stored.
 */
export const playSessions = sqliteTable(
  "play_sessions",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** Client-made id of the sitting (or `takeout:<video>:<time>`), unique per user. */
    sessionKey: text("session_key").notNull(),
    /** "live" (recorded here) or "takeout" (imported, time only). */
    origin: text("origin").notNull(),
    videoId: text("video_id").notNull(),
    channelId: text("channel_id").notNull(),
    videoTitle: text("video_title"),
    channelName: text("channel_name"),
    isShort: integer("is_short").notNull().default(0),
    isLive: integer("is_live").notNull().default(0),
    /** Unix ms of the first frame played, and of the last report. */
    startedAtMs: integer("started_at_ms").notNull(),
    endedAtMs: integer("ended_at_ms").notNull(),
    /** Minutes east of UTC on the device, so local time of day can be rebuilt. */
    tzOffsetMinutes: integer("tz_offset_minutes"),
    videoDurationSeconds: integer("video_duration_seconds"),
    startPositionSeconds: real("start_position_seconds"),
    endPositionSeconds: real("end_position_seconds"),
    maxPositionSeconds: real("max_position_seconds"),
    /** Media time actually played (seeks excluded), any speed. */
    watchedSeconds: real("watched_seconds"),
    /** Wall-clock time spent playing; with the tab visible; with it hidden. */
    playWallSeconds: real("play_wall_seconds"),
    visiblePlaySeconds: real("visible_play_seconds"),
    backgroundPlaySeconds: real("background_play_seconds"),
    /** Wall-clock time paused with the video still open. */
    pausedSeconds: real("paused_seconds"),
    /** Share of the video's distinct seconds played, 0–1, and those ranges. */
    coverageRatio: real("coverage_ratio"),
    segmentsJson: text("segments_json"),
    /** Reached 97% of the length, and whether the player fired `ended`. */
    completed: integer("completed"),
    reachedEnd: integer("reached_end"),
    seekCount: integer("seek_count"),
    seekForwardSeconds: real("seek_forward_seconds"),
    seekBackSeconds: real("seek_back_seconds"),
    pauseCount: integer("pause_count"),
    bufferCount: integer("buffer_count"),
    bufferSeconds: real("buffer_seconds"),
    rateChangeCount: integer("rate_change_count"),
    maxPlaybackRate: real("max_playback_rate"),
    mutedSeconds: real("muted_seconds"),
    volume: real("volume"),
    captionsSeconds: real("captions_seconds"),
    fullscreenSeconds: real("fullscreen_seconds"),
    pipSeconds: real("pip_seconds"),
    miniPlayerSeconds: real("mini_player_seconds"),
    /** Highest decoded height seen (e.g. 1080). */
    maxVideoHeight: integer("max_video_height"),
    /** Where the play was started from: a category and the app path (with query). */
    source: text("source"),
    sourcePath: text("source_path"),
    /** "phone" | "tablet" | "desktop", OS family, viewport, installed app. */
    deviceClass: text("device_class"),
    os: text("os"),
    viewportWidth: integer("viewport_width"),
    viewportHeight: integer("viewport_height"),
    standalone: integer("standalone"),
    /** The Home mode, and the favourites' share it gave, when the sitting began. */
    homeMode: text("home_mode"),
    favouriteShare: real("favourite_share"),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (t) => [
    uniqueIndex("play_sessions_user_key_uidx").on(t.userId, t.sessionKey),
    index("play_sessions_user_video_idx").on(
      t.userId,
      t.videoId,
      t.startedAtMs,
    ),
    index("play_sessions_user_started_idx").on(t.userId, t.startedAtMs),
  ],
);

export const interactions = sqliteTable(
  "interactions",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    videoId: text("video_id").notNull(),
    channelId: text("channel_id"),
    type: text("type").notNull(),
    createdAt: integer("created_at").notNull(),
    title: text("title"),
  },
  (t) => [
    index("interactions_user_video_idx").on(t.userId, t.videoId),
    index("interactions_video_idx").on(t.videoId),
    index("interactions_channel_idx").on(t.channelId),
  ],
);

export const subscriptions = sqliteTable(
  "subscriptions",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    channelId: text("channel_id").notNull(),
    subscribedAt: integer("subscribed_at").notNull(),
  },
  (t) => [
    uniqueIndex("subscriptions_user_channel_uidx").on(t.userId, t.channelId),
    index("subscriptions_channel_idx").on(t.channelId),
  ],
);

export const channelTags = sqliteTable(
  "channel_tags",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    channelId: text("channel_id").notNull(),
    tag: text("tag").notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [
    uniqueIndex("channel_tags_user_channel_tag_uidx").on(
      t.userId,
      t.channelId,
      t.tag,
    ),
    index("channel_tags_user_tag_idx").on(t.userId, t.tag),
  ],
);

export const channelMeta = sqliteTable(
  "channel_meta",
  {
    channelId: text("channel_id").primaryKey(),
    channelName: text("channel_name").notNull(),
    avatarUrl: text("avatar_url"),
    /** Channel "about" text (first line shown on the channels list). */
    description: text("description"),
    /** Subscriber count (from the channel page), shown on channel rows/cards. */
    subscriberCount: integer("subscriber_count"),
    /** Unix seconds of the channel's newest known upload; orders the sidebar. */
    latestVideoAt: integer("latest_video_at"),
    /** Unix seconds recency was last computed; lets interactive refreshes skip warm channels. */
    latestCheckedAt: integer("latest_checked_at"),
    updatedAt: integer("updated_at").notNull(),
  },
  (t) => [index("channel_meta_updated_idx").on(t.updatedAt)],
);

/**
 * Persistent handle/custom-name → UC id resolutions. resolveChannelUcid used to
 * cache these only in a per-process Map, so every restart re-hit the flaky live
 * resolveurl. This survives restarts.
 */
export const channelIdAliases = sqliteTable("channel_id_aliases", {
  alias: text("alias").primaryKey(),
  channelId: text("channel_id").notNull(),
  updatedAt: integer("updated_at").notNull(),
});

export const playlists = sqliteTable(
  "playlists",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description"),
    /**
     * Set while the playlist is shared by link: anyone with
     * /playlists/shared/<token> can see it, signed in or not. Null = private.
     */
    shareToken: text("share_token"),
    /** How the playlist page orders the items (PLAYLIST_SORTS); `manual` = position. */
    sortOrder: text("sort_order").notNull().default("manual"),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (t) => [
    index("playlists_user_idx").on(t.userId),
    uniqueIndex("playlists_share_token_unique").on(t.shareToken),
  ],
);

export const playlistItems = sqliteTable(
  "playlist_items",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    playlistId: integer("playlist_id")
      .notNull()
      .references(() => playlists.id, { onDelete: "cascade" }),
    videoId: text("video_id").notNull(),
    channelId: text("channel_id"),
    addedAt: integer("added_at").notNull(),
    /** Manual order within the playlist (drag reorder); ties break on addedAt. */
    position: integer("position").notNull().default(0),
  },
  (t) => [
    uniqueIndex("playlist_items_unique_video").on(t.playlistId, t.videoId),
    index("playlist_items_playlist_idx").on(t.playlistId),
    index("playlist_items_playlist_added_idx").on(t.playlistId, t.addedAt),
  ],
);

/**
 * Video titles kept locally, so a playlist can be sorted A–Z and searched in
 * SQL instead of asking the gateway for every item. Filled from the summaries
 * the playlist page already fetches; `title` null = the gateway had none
 * (deleted/private), asked again after a while (checkedAt, unix seconds).
 */
export const videoTitles = sqliteTable("video_titles", {
  videoId: text("video_id").primaryKey(),
  title: text("title"),
  channelName: text("channel_name"),
  checkedAt: integer("checked_at").notNull(),
});

/** Per-user tags on playlists — same idea as channel_tags. */
export const playlistTags = sqliteTable(
  "playlist_tags",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    playlistId: integer("playlist_id")
      .notNull()
      .references(() => playlists.id, { onDelete: "cascade" }),
    tag: text("tag").notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [
    uniqueIndex("playlist_tags_user_playlist_tag_uidx").on(
      t.userId,
      t.playlistId,
      t.tag,
    ),
    index("playlist_tags_user_tag_idx").on(t.userId, t.tag),
  ],
);

/** Shorts the user scrolled past in the vertical feed (separate from long-form history; loaders apply a seen window so old rows recycle). */
export const shortsSeen = sqliteTable(
  "shorts_seen",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    videoId: text("video_id").notNull(),
    channelId: text("channel_id").notNull(),
    seenAt: integer("seen_at").notNull(),
  },
  (t) => [
    uniqueIndex("shorts_seen_user_video_uidx").on(t.userId, t.videoId),
    index("shorts_seen_user_seen_idx").on(t.userId, t.seenAt),
  ],
);

/**
 * Seen shorts for signed-out viewers, keyed by the random `owntube_anon` cookie
 * (see `server/anon-viewer.ts`). Mirrors `shorts_seen` so `/shorts` excludes
 * already-seen shorts server-side for everyone; rows expire after
 * ANON_SHORTS_SEEN_TTL_SEC.
 */
export const anonShortsSeen = sqliteTable(
  "anon_shorts_seen",
  {
    anonId: text("anon_id").notNull(),
    videoId: text("video_id").notNull(),
    seenAt: integer("seen_at").notNull(),
  },
  (t) => [
    uniqueIndex("anon_shorts_seen_anon_video_uidx").on(t.anonId, t.videoId),
    index("anon_shorts_seen_seen_idx").on(t.seenAt),
  ],
);

/**
 * Uploads pushed by WebSub (via the public feeds server) and not yet visible
 * in the channel's RSS — youtube.com's feed lags the push, often by many
 * minutes. `refreshChannelRss` merges these into every refresh until the live
 * feed catches up; `deleted` rows are tombstones that filter a video out.
 */
export const websubPushed = sqliteTable(
  "websub_pushed",
  {
    videoId: text("video_id").primaryKey(),
    channelId: text("channel_id").notNull(),
    deleted: integer("deleted").notNull(),
    title: text("title"),
    channelName: text("channel_name"),
    publishedAt: integer("published_at"),
    receivedAt: integer("received_at").notNull(),
    /** Last time this channel's RSS was re-fetched on this push's behalf. */
    checkedAt: integer("checked_at").notNull(),
  },
  (t) => [index("websub_pushed_channel_idx").on(t.channelId)],
);

export const videoCache = sqliteTable(
  "video_cache",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    cacheKey: text("cache_key").notNull().unique(),
    source: text("source").notNull(),
    kind: text("kind").notNull(),
    payloadJson: text("payload_json").notNull(),
    fetchedAt: integer("fetched_at").notNull(),
    expiresAt: integer("expires_at").notNull(),
  },
  (t) => [
    index("video_cache_expires_idx").on(t.expiresAt),
    index("video_cache_kind_idx").on(t.kind),
  ],
);

/**
 * A video's YouTube tags and category, collected in the background for watched
 * videos (server/recommendation/topic-fill). A video YouTube no longer has gets
 * an empty row so it is not asked for again.
 */
export const videoTopics = sqliteTable(
  "video_topics",
  {
    videoId: text("video_id").primaryKey(),
    tagsJson: text("tags_json").notNull(),
    category: text("category"),
    fetchedAt: integer("fetched_at").notNull(),
  },
  (t) => [index("video_topics_fetched_idx").on(t.fetchedAt)],
);

/** A user's distilled interest topics (server/recommendation/topic-suggestions). */
export const userTopicSuggestions = sqliteTable("user_topic_suggestions", {
  userId: integer("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  /** `llm` (distilled by the configured model) or `local` (counted only). */
  source: text("source").notNull(),
  payloadJson: text("payload_json").notNull(),
  /** Watched videos with topics when this was built, to tell when it is stale. */
  basisVideos: integer("basis_videos").notNull(),
  createdAt: integer("created_at").notNull(),
});

/**
 * The topic model's verdict on a word or phrase from titles and tags: filler
 * ("gameplay", "weird") or a subject (server/recommendation/filler-terms).
 */
export const termVerdicts = sqliteTable("term_verdicts", {
  term: text("term").primaryKey(),
  /** 1 = filler, 0 = names a subject. */
  filler: integer("filler").notNull(),
  decidedAt: integer("decided_at").notNull(),
});

export const watchQueue = sqliteTable(
  "watch_queue",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    videoId: text("video_id").notNull(),
    title: text("title").notNull(),
    channelId: text("channel_id"),
    position: integer("position").notNull(),
    addedAt: integer("added_at").notNull(),
  },
  (t) => [
    uniqueIndex("watch_queue_user_video_uidx").on(t.userId, t.videoId),
    index("watch_queue_user_pos_idx").on(t.userId, t.position),
  ],
);

/**
 * The feed slugs the publisher assigned on its last run, per user — the
 * lookup the UI needs to turn "this playlist / the queue" into a companion
 * feed URL. ref_id identifies the source entity within its kind: playlist id,
 * tag name, channel id, or the kind itself for the singleton feeds.
 */
export const publishedFeeds = sqliteTable(
  "published_feeds",
  {
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    refId: text("ref_id").notNull(),
    slug: text("slug").notNull(),
    title: text("title").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (t) => [
    uniqueIndex("published_feeds_user_kind_ref_uidx").on(
      t.userId,
      t.kind,
      t.refId,
    ),
  ],
);

/**
 * Private notes on a video: typed in OwnTube (`direct`) or added by an
 * automation through the API (`slack`, `link`), with where and when they were
 * said. A source memo is a quote and stays read-only. (source_url, video) is
 * unique per user, so an automation that retries the same Slack message stores
 * it once per video it shares. Title and channel name are denormalized at write time (like
 * watch_history) so library search finds memo videos no other table knows.
 */
export const videoMemos = sqliteTable(
  "video_memos",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    videoId: text("video_id").notNull(),
    channelId: text("channel_id"),
    text: text("text").notNull(),
    /** Unix seconds the memo was said (Slack post time, or when it was typed). */
    occurredAt: integer("occurred_at").notNull(),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
    /** `direct` | `slack` | `link` (MEMO_SOURCE_KINDS). */
    sourceKind: text("source_kind").notNull(),
    sourceUrl: text("source_url"),
    sourceLabel: text("source_label"),
    sourceAuthor: text("source_author"),
    sourceWorkspace: text("source_workspace"),
    videoTitle: text("video_title"),
    channelName: text("channel_name"),
  },
  (t) => [
    index("video_memos_user_video_idx").on(t.userId, t.videoId),
    uniqueIndex("video_memos_user_source_video_uidx")
      .on(t.userId, t.sourceUrl, t.videoId)
      .where(sql`source_url IS NOT NULL`),
  ],
);

/**
 * Kids mode, per account: the parent PIN (bcrypt; null until set), YouTube
 * Kids' age level, whether search is on, and channels the parent blocked
 * (JSON array of channel ids).
 */
export const kidsSettings = sqliteTable("kids_settings", {
  userId: integer("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  pinHash: text("pin_hash"),
  age: text("age").notNull().default("younger"),
  searchEnabled: integer("search_enabled").notNull().default(1),
  blockedChannels: text("blocked_channels").notNull().default("[]"),
  /** YouTube Kids' language (`hl`, "nl") and country (`gl`, "NL"); null: automatic. */
  language: text("language"),
  country: text("country"),
  updatedAt: integer("updated_at").notNull(),
});

/**
 * Videos YouTube Kids has listed (home, search, channel pages, suggestions):
 * in Kids mode only these play, so a video id typed into the address bar
 * doesn't open the rest of YouTube.
 */
export const kidsVideos = sqliteTable("kids_videos", {
  videoId: text("video_id").primaryKey(),
  channelId: text("channel_id"),
  seenAt: integer("seen_at").notNull(),
});

/**
 * The Music app's library, per account: liked songs (`kind` "song") and saved
 * albums, playlists and artists, each kept as the item YouTube Music listed
 * (`item_json`: WebMusicItem), so the library shows without asking YouTube.
 */
export const musicSaved = sqliteTable(
  "music_saved",
  {
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    itemId: text("item_id").notNull(),
    itemJson: text("item_json").notNull(),
    savedAt: integer("saved_at").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.kind, t.itemId] }),
    index("music_saved_user_kind_idx").on(t.userId, t.kind, t.savedAt),
  ],
);

/** Songs played in the Music app, newest last: its Recently played and History. */
export const musicPlays = sqliteTable(
  "music_plays",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    videoId: text("video_id").notNull(),
    itemJson: text("item_json").notNull(),
    playedAt: integer("played_at").notNull(),
  },
  (t) => [index("music_plays_user_idx").on(t.userId, t.playedAt)],
);
