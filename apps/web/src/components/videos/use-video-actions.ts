"use client";

import { type InfiniteData, useQueryClient } from "@tanstack/react-query";
import { getQueryKey } from "@trpc/react-query";
import type { inferRouterOutputs } from "@trpc/server";
import { useRouter } from "next/navigation";
import { useCallback, useRef, useState } from "react";
import { useActionToast } from "@/components/videos/action-toast";
import { useIgnoredVideos } from "@/components/videos/ignored-videos-context";
import {
  isVideoActionActive,
  type VideoActionId,
  type VideoActionState,
  type VideoActionSurface,
  videoActionLabel,
} from "@/components/videos/video-action-registry";
import {
  useVideoMembership,
  useWatchProgress,
} from "@/components/videos/video-membership-context";
import type { AppRouter } from "@/server/trpc/root";
import { trpc } from "@/trpc/react";

type HomeFeedPage = inferRouterOutputs<AppRouter>["feed"]["home"];

export type UseVideoActionsArgs = {
  videoId: string;
  channelId?: string;
  channelName?: string;
  title?: string;
  /** Trims the action list per context (defaults to a generic feed). */
  surface?: VideoActionSurface;
  /**
   * Load per-video like/dislike + blocked-channel state from the server.
   * Enable only where that state is visible (open menu, watch page, shorts
   * rail) — grids of collapsed cards should not fan out N state queries.
   */
  withInteractionState?: boolean;
  /** Load the user's playlists (for the picker view). */
  loadPlaylists?: boolean;
};

/**
 * The single hook behind every video action surface — cards, rows, menus,
 * sheets, swipe gestures, shorts rail, and the watch page. Server state comes
 * from the shared membership context (queued/playlists, one query per
 * page) plus an optional per-video interactions query; every mutation applies
 * optimistically and reports through the global action toast with Undo where
 * an inverse exists.
 */
export function useVideoActions({
  videoId,
  channelId,
  channelName,
  title,
  surface = "feed",
  withInteractionState = false,
  loadPlaylists = false,
}: UseVideoActionsArgs) {
  const router = useRouter();
  const utils = trpc.useUtils();
  const queryClient = useQueryClient();
  const { showToast } = useActionToast();
  const { ignore, unignore } = useIgnoredVideos();
  const membership = useVideoMembership(videoId);
  const watchProgress = useWatchProgress(videoId);

  // Optimistic overrides so a click reflects instantly before queries settle.
  const [queuedOverride, setQueuedOverride] = useState<boolean | null>(null);
  const [watchedOverride, setWatchedOverride] = useState<boolean | null>(null);
  const watched = watchedOverride ?? watchProgress?.completed ?? false;
  const [likedOverride, setLikedOverride] = useState<boolean | null>(null);
  const [dislikedOverride, setDislikedOverride] = useState<boolean | null>(
    null,
  );

  const interactionState = trpc.interactions.state.useQuery(
    { videoId },
    { enabled: withInteractionState },
  );
  const settings = trpc.settings.get.useQuery(undefined, {
    enabled: withInteractionState && Boolean(channelId),
  });
  const playlists = trpc.playlists.list.useQuery(undefined, {
    enabled: loadPlaylists,
  });

  // Checkbox ticks show at once; cleared when the membership refetch lands.
  const [playlistOverrides, setPlaylistOverrides] = useState<
    ReadonlyMap<number, boolean>
  >(new Map());
  const playlistIds: ReadonlySet<number> = (() => {
    if (playlistOverrides.size === 0) return membership.playlistIds;
    const ids = new Set(membership.playlistIds);
    for (const [id, isIn] of playlistOverrides) {
      if (isIn) ids.add(id);
      else ids.delete(id);
    }
    return ids;
  })();
  const setPlaylistOverride = useCallback(
    (playlistId: number, isIn: boolean | null) =>
      setPlaylistOverrides((prev) => {
        const next = new Map(prev);
        if (isIn === null) next.delete(playlistId);
        else next.set(playlistId, isIn);
        return next;
      }),
    [],
  );

  const state: VideoActionState = {
    inPlaylist: playlistIds.size > 0,
    queued: queuedOverride ?? membership.queued,
    liked: likedOverride ?? interactionState.data?.like ?? false,
    disliked: dislikedOverride ?? interactionState.data?.dislike ?? false,
    watched,
    channelBlocked:
      channelId != null &&
      (settings.data?.blockedRecommendationChannels.includes(channelId) ??
        false),
  };

  /* ------------------------------ mutations ------------------------------ */

  const setInteraction = trpc.interactions.set.useMutation({
    onSettled: () => {
      setLikedOverride(null);
      setDislikedOverride(null);
      return utils.interactions.state.invalidate({ videoId });
    },
  });
  const queueAdd = trpc.queue.add.useMutation({
    onSettled: () => {
      setQueuedOverride(null);
      return Promise.all([
        utils.queue.list.invalidate(),
        utils.queue.listDetailed.invalidate(),
      ]);
    },
  });
  const queueRemove = trpc.queue.remove.useMutation({
    onSettled: () => {
      setQueuedOverride(null);
      return Promise.all([
        utils.queue.list.invalidate(),
        utils.queue.listDetailed.invalidate(),
      ]);
    },
  });
  const markWatchedMutation = trpc.subscriptions.markWatched.useMutation({
    onMutate: async (vars) => {
      // Optimistic: flip the shared progress map so hide-finished sections
      // drop the video immediately.
      await utils.history.progressAll.cancel();
      const prev = utils.history.progressAll.getData();
      utils.history.progressAll.setData(undefined, (old) => [
        {
          videoId: vars.videoId,
          positionSeconds: 0,
          durationWatched: 0,
          videoDurationSeconds: 1,
          completed: 1,
        },
        ...(old ?? []),
      ]);
      return { prev };
    },
    onError: (_e, _v, ctx) => {
      if (ctx?.prev) utils.history.progressAll.setData(undefined, ctx.prev);
    },
    onSuccess: () =>
      Promise.all([
        utils.subscriptions.mergedFeedInfinite.invalidate(),
        utils.feed.home.invalidate(),
        utils.video.related.invalidate(),
        utils.history.list.invalidate(),
        utils.history.continueWatching.invalidate(),
        // Marking watched dequeues server-side.
        utils.queue.list.invalidate(),
        utils.queue.listDetailed.invalidate(),
      ]),
    onSettled: () => {
      setWatchedOverride(null);
      return utils.history.progressAll.invalidate();
    },
  });
  const unmarkWatchedMutation = trpc.subscriptions.unmarkWatched.useMutation({
    onMutate: async (vars) => {
      // Optimistic: drop the video's progress so bars/filters revert at once.
      await utils.history.progressAll.cancel();
      const prev = utils.history.progressAll.getData();
      utils.history.progressAll.setData(undefined, (old) =>
        (old ?? []).map((row) =>
          row.videoId === vars.videoId
            ? {
                ...row,
                completed: 0,
                positionSeconds: 0,
                durationWatched: 0,
              }
            : row,
        ),
      );
      return { prev };
    },
    onError: (_e, _v, ctx) => {
      if (ctx?.prev) utils.history.progressAll.setData(undefined, ctx.prev);
    },
    onSuccess: () =>
      Promise.all([
        utils.history.list.invalidate(),
        utils.history.continueWatching.invalidate(),
      ]),
    onSettled: () => {
      setWatchedOverride(null);
      return utils.history.progressAll.invalidate();
    },
  });
  const blockChannelMutation =
    trpc.interactions.blockRecommendationChannel.useMutation({
      onSuccess: () =>
        Promise.all([
          utils.settings.get.invalidate(),
          utils.video.related.invalidate(),
          utils.shorts.feed.invalidate(),
        ]),
    });
  const unblockChannelMutation =
    trpc.interactions.unblockRecommendationChannel.useMutation({
      onSuccess: () =>
        Promise.all([
          utils.settings.get.invalidate(),
          utils.video.related.invalidate(),
          utils.shorts.feed.invalidate(),
          utils.feed.home.invalidate(),
        ]),
    });
  const addToPlaylist = trpc.playlists.addItem.useMutation({
    onSettled: (_d, _e, vars) =>
      Promise.all([
        utils.playlists.list.invalidate(),
        utils.playlists.membership.invalidate(),
      ]).finally(() => setPlaylistOverride(vars.playlistId, null)),
  });
  const removeFromPlaylist = trpc.playlists.removeItem.useMutation({
    onSettled: (_d, _e, vars) =>
      Promise.all([
        utils.playlists.list.invalidate(),
        utils.playlists.membership.invalidate(),
      ]).finally(() => setPlaylistOverride(vars.playlistId, null)),
  });
  const createPlaylist = trpc.playlists.create.useMutation({
    onSuccess: () => utils.playlists.list.invalidate(),
  });

  // Playlist toggles are optimistic and per-row, so they never lock the controls.
  const pending =
    setInteraction.isPending ||
    markWatchedMutation.isPending ||
    blockChannelMutation.isPending ||
    createPlaylist.isPending;

  /* ------------------------------- helpers ------------------------------- */

  /** Patches every cached home-feed page, dropping rows that match. */
  const patchHomeFeed = useCallback(
    (keep: (video: HomeFeedPage["videos"][number]) => boolean) => {
      queryClient.setQueriesData<InfiniteData<HomeFeedPage>>(
        { queryKey: getQueryKey(trpc.feed.home, undefined, "infinite") },
        (old) => {
          if (!old) return old;
          return {
            ...old,
            pages: old.pages.map((page) => ({
              ...page,
              videos: page.videos.filter(keep),
            })),
          };
        },
      );
    },
    [queryClient],
  );

  const redirectToLogin = useCallback(() => {
    router.push(
      `/login?callbackUrl=${encodeURIComponent(
        window.location.pathname + window.location.search,
      )}`,
    );
  }, [router]);

  const runAuthed = useCallback(
    async (fn: () => Promise<void>) => {
      try {
        await fn();
      } catch (err) {
        const code =
          err &&
          typeof err === "object" &&
          "data" in err &&
          err.data &&
          typeof err.data === "object" &&
          "code" in err.data
            ? String(err.data.code)
            : "";
        if (code === "UNAUTHORIZED") {
          redirectToLogin();
          return;
        }
        throw err;
      }
    },
    [redirectToLogin],
  );

  /* ------------------------------- actions ------------------------------- */

  const toggleQueue = useCallback(
    (next?: boolean) => {
      const target = next ?? !(queuedOverride ?? membership.queued);
      setQueuedOverride(target);
      if (target) {
        queueAdd.mutate({ videoId, title: title ?? videoId, channelId });
        showToast("Added to queue", {
          undo: () => toggleQueueRef.current(false),
        });
      } else {
        queueRemove.mutate({ videoId });
        showToast("Removed from queue", {
          undo: () => toggleQueueRef.current(true),
        });
      }
    },
    [
      queuedOverride,
      membership.queued,
      queueAdd,
      queueRemove,
      videoId,
      title,
      channelId,
      showToast,
    ],
  );
  const toggleQueueRef = useRef(toggleQueue);
  toggleQueueRef.current = toggleQueue;

  const toggleLike = useCallback(async () => {
    const next = !state.liked;
    setLikedOverride(next);
    if (next && state.disliked) setDislikedOverride(false);
    await runAuthed(async () => {
      await setInteraction.mutateAsync({
        videoId,
        channelId,
        type: "like",
        active: next,
      });
      if (next && state.disliked) {
        await setInteraction.mutateAsync({
          videoId,
          channelId,
          type: "dislike",
          active: false,
        });
      }
      await utils.feed.home.invalidate();
      showToast(next ? "Liked" : "Like removed");
    });
  }, [
    state.liked,
    state.disliked,
    runAuthed,
    setInteraction,
    videoId,
    channelId,
    utils.feed.home,
    showToast,
  ]);

  const toggleDislike = useCallback(async () => {
    const next = !state.disliked;
    setDislikedOverride(next);
    if (next && state.liked) setLikedOverride(false);
    await runAuthed(async () => {
      await setInteraction.mutateAsync({
        videoId,
        channelId,
        type: "dislike",
        active: next,
      });
      if (next && state.liked) {
        await setInteraction.mutateAsync({
          videoId,
          channelId,
          type: "like",
          active: false,
        });
      }
      if (next) {
        // Hide the disliked card immediately; the server pool excludes it.
        patchHomeFeed((v) => v.videoId !== videoId);
        showToast("Marked as not interested", {
          undo: () => void toggleDislikeRef.current(),
        });
      } else {
        // Un-disliked: let the feed refetch so the video can surface again.
        await utils.feed.home.invalidate();
        showToast("Dislike removed");
      }
    });
  }, [
    state.disliked,
    state.liked,
    runAuthed,
    setInteraction,
    videoId,
    channelId,
    patchHomeFeed,
    utils.feed.home,
    showToast,
  ]);
  const toggleDislikeRef = useRef(toggleDislike);
  toggleDislikeRef.current = toggleDislike;

  const markWatched = useCallback(async () => {
    if (markWatchedMutation.isPending || unmarkWatchedMutation.isPending) {
      return;
    }
    if (watched) {
      // Toggle off: clear the watch progress.
      setWatchedOverride(false);
      try {
        await runAuthed(async () => {
          await unmarkWatchedMutation.mutateAsync({ videoId });
          showToast("Marked as unwatched");
        });
      } catch {
        setWatchedOverride(null);
      }
      return;
    }
    setWatchedOverride(true);
    // Watched means done — jump the video to its end and stop it wherever it
    // plays (persistent player, hover previews). Scrubbers track the seek and
    // read fully watched. Stops just shy of the end so no 'ended' event fires
    // (auto-advance must not trigger).
    const finishPlayback = (el: HTMLVideoElement) => {
      el.pause();
      if (Number.isFinite(el.duration) && el.duration > 0) {
        el.currentTime = Math.max(0, el.duration - 0.1);
        // The seek can hand control back to a player that still believes it is
        // playing (dash.js/hls.js resume on `seeked`), which resumed playback
        // for a second or two. Pause once more when the seek lands.
        el.addEventListener("seeked", () => el.pause(), { once: true });
      }
    };
    // Match on the element itself: the persistent-player context is empty on the
    // watch page, so keying off `activePlayer` skipped the seek entirely there.
    const onPageVideo = document.querySelector<HTMLVideoElement>(
      `[data-ot-player-root][data-ot-player-video-id="${CSS.escape(videoId)}"] video`,
    );
    if (onPageVideo) finishPlayback(onPageVideo);
    for (const el of document.querySelectorAll<HTMLVideoElement>(
      `video[data-ot-preview="${CSS.escape(videoId)}"]`,
    )) {
      finishPlayback(el);
    }
    try {
      await runAuthed(async () => {
        await markWatchedMutation.mutateAsync({ videoId, channelId });
        showToast("Marked as watched", {
          undo: () => {
            setWatchedOverride(false);
            unmarkWatchedMutation.mutate({ videoId });
          },
        });
      });
    } catch {
      setWatchedOverride(null);
    }
  }, [
    watched,
    markWatchedMutation,
    unmarkWatchedMutation,
    runAuthed,
    videoId,
    channelId,
    showToast,
  ]);

  const ignoreVideo = useCallback(() => {
    ignore(videoId, channelId);
    showToast("Video hidden from feeds", {
      undo: () => unignore(videoId, channelId),
    });
  }, [ignore, unignore, videoId, channelId, showToast]);

  const blockChannel = useCallback(async () => {
    if (!channelId) return;
    await runAuthed(async () => {
      await blockChannelMutation.mutateAsync({ channelId });
      patchHomeFeed((v) => v.channelId !== channelId);
      showToast(
        channelName
          ? `"${channelName}" excluded from recommendations`
          : "Channel excluded from recommendations",
        {
          undo: () => {
            unblockChannelMutation.mutate({ channelId });
          },
        },
      );
    });
  }, [
    channelId,
    channelName,
    runAuthed,
    blockChannelMutation,
    unblockChannelMutation,
    patchHomeFeed,
    showToast,
  ]);

  const togglePlaylist = useCallback(
    async (playlistId: number, playlistName: string) => {
      const isIn = playlistIds.has(playlistId);
      setPlaylistOverride(playlistId, !isIn);
      try {
        await runAuthed(async () => {
          if (isIn) {
            await removeFromPlaylist.mutateAsync({ playlistId, videoId });
            showToast(`Removed from "${playlistName}"`);
          } else {
            await addToPlaylist.mutateAsync({ playlistId, videoId, channelId });
            showToast(`Saved to "${playlistName}"`);
          }
        });
      } catch {
        setPlaylistOverride(playlistId, null);
        showToast(`Couldn't update "${playlistName}"`);
      }
    },
    [
      playlistIds,
      setPlaylistOverride,
      runAuthed,
      removeFromPlaylist,
      addToPlaylist,
      videoId,
      channelId,
      showToast,
    ],
  );

  const createPlaylistAndAdd = useCallback(
    async (name: string) => {
      const trimmed = name.trim();
      if (!trimmed) return;
      await runAuthed(async () => {
        const created = await createPlaylist.mutateAsync({ name: trimmed });
        await addToPlaylist.mutateAsync({
          playlistId: created.id,
          videoId,
          channelId,
        });
        showToast(`Saved to "${trimmed}"`);
      });
    },
    [runAuthed, createPlaylist, addToPlaylist, videoId, channelId, showToast],
  );

  /** Dispatch by registry id — lets list surfaces render generically. */
  const runAction = useCallback(
    (id: Exclude<VideoActionId, "playlist">) => {
      switch (id) {
        case "queue":
          return toggleQueue();
        case "like":
          return void toggleLike();
        case "dislike":
          return void toggleDislike();
        case "watched":
          return void markWatched();
        case "ignore":
          return ignoreVideo();
        case "block-channel":
          return void blockChannel();
      }
    },
    [
      toggleQueue,
      toggleLike,
      toggleDislike,
      markWatched,
      ignoreVideo,
      blockChannel,
    ],
  );

  // Plain closures — `state` is rebuilt every render anyway.
  const isActive = (id: VideoActionId) => isVideoActionActive(id, state);
  const labelFor = (id: VideoActionId) => videoActionLabel(id, state, surface);

  return {
    surface,
    state,
    pending,
    playlists,
    playlistIds,
    playlistName: membership.playlistName,
    toggleQueue,
    toggleLike,
    toggleDislike,
    markWatched,
    ignoreVideo,
    blockChannel,
    togglePlaylist,
    createPlaylistAndAdd,
    runAction,
    isActive,
    labelFor,
  };
}

export type VideoActions = ReturnType<typeof useVideoActions>;
