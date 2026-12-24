"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { useVideoActions } from "@/components/videos/use-video-actions";
import {
  isVideoActionActive,
  VideoActionGlyph,
  type VideoActionSurface,
  videoActionShortLabel,
} from "@/components/videos/video-action-registry";
import {
  PlaylistPicker,
  type PopoverPosition,
  popoverPosition,
  useHoverCapable,
} from "@/components/videos/video-actions-menu";
import { DEFAULT_QUICK_ACTIONS, type QuickAction } from "@/lib/quick-actions";
import { cn } from "@/lib/utils";
import { trpc } from "@/trpc/react";

type VideoCardQuickActionsProps = {
  videoId: string;
  title: string;
  channelId?: string;
  surface?: VideoActionSurface;
  /** Positioning classes from the host card. */
  className?: string;
};

/**
 * The thumbnail hover buttons — the user's first three quick-action verbs
 * (defaults: Save, Queue, Mark watched). Hover-capable devices only: on
 * touch (phone/tablet) a tap on the thumbnail opens the video straight away,
 * and every action lives in the always-visible ⋯ menu instead.
 * Save opens the shared "Save to" playlist picker in a popover; membership state
 * shows as pills, so these buttons never persist un-hovered.
 */
export function VideoCardQuickActions({
  videoId,
  title,
  channelId,
  surface = "feed",
  className,
}: VideoCardQuickActionsProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const anchorRef = useRef<HTMLButtonElement>(null);
  const pickerRef = useRef<HTMLDivElement>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerPlace, setPickerPlace] = useState<PopoverPosition | null>(null);
  const hoverCapable = useHoverCapable();

  const authed = trpc.auth.session.useQuery().data?.authed ?? false;
  const settings = trpc.settings.get.useQuery(undefined, {
    enabled: authed,
    retry: false,
  });
  const quick: readonly QuickAction[] = (
    settings.data?.quickActions ?? DEFAULT_QUICK_ACTIONS
  ).slice(0, 3);

  const needsInteractionState = quick.some(
    (id) => id === "like" || id === "dislike",
  );
  const actions = useVideoActions({
    videoId,
    channelId,
    title,
    surface,
    withInteractionState: authed && needsInteractionState,
    loadPlaylists: pickerOpen,
  });

  const closePicker = useCallback(() => {
    setPickerOpen(false);
    setPickerPlace(null);
  }, []);

  // The picker is portaled to <body> and fixed to the viewport, like the
  // ⋯ menu (video-actions-menu.tsx): rendered in place it was clipped by
  // the homepage Row shelf's overflow-x-auto container — only the first
  // playlists showed, and "New playlist…" fell below the shelf's edge.
  const placePicker = useCallback(() => {
    const anchor = anchorRef.current?.getBoundingClientRect();
    if (!anchor) return;
    if (anchor.bottom < 0 || anchor.top > window.innerHeight) {
      closePicker();
      return;
    }
    setPickerPlace(popoverPosition(anchor));
  }, [closePicker]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: playlists.data changes the menu's height
  useLayoutEffect(() => {
    if (pickerOpen) placePicker();
  }, [pickerOpen, actions.playlists.data, placePicker]);

  useEffect(() => {
    if (!pickerOpen) return;
    const inside = (target: EventTarget | null) =>
      target instanceof Node &&
      (rootRef.current?.contains(target) ||
        pickerRef.current?.contains(target));
    const onPointerDown = (e: PointerEvent) => {
      if (!inside(e.target)) closePicker();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") closePicker();
    };
    let frame = 0;
    const follow = (e: Event) => {
      if (pickerRef.current?.contains(e.target as Node)) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(placePicker);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("scroll", follow, { capture: true, passive: true });
    window.addEventListener("resize", follow);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("scroll", follow, { capture: true });
      window.removeEventListener("resize", follow);
    };
  }, [pickerOpen, closePicker, placePicker]);

  if (!hoverCapable || !authed || quick.length === 0) return null;

  const buttonClass = (active: boolean) =>
    cn(
      "flex h-8 w-8 items-center justify-center rounded-lg border border-white/20 bg-black/65 shadow-sm backdrop-blur-sm transition hover:bg-black/85 focus-visible:opacity-100 disabled:opacity-50",
      active ? "text-[hsl(var(--primary))]" : "text-white",
    );

  return (
    <div
      ref={rootRef}
      className={cn(
        "flex flex-col gap-1.5",
        // Hidden at rest; hover (or keyboard focus) reveals.
        "pointer-events-none opacity-0 transition-opacity duration-150",
        "focus-within:pointer-events-auto focus-within:opacity-100 group-hover:pointer-events-auto group-hover:opacity-100",
        pickerOpen && "pointer-events-auto opacity-100",
        className,
      )}
    >
      {quick.map((id) => {
        if (id === "playlist") {
          return (
            <button
              key={id}
              ref={anchorRef}
              type="button"
              className={buttonClass(actions.state.inPlaylist || pickerOpen)}
              title={actions.labelFor("playlist")}
              aria-label="Save to playlist"
              aria-pressed={actions.state.inPlaylist}
              aria-expanded={pickerOpen}
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setPickerOpen((o) => !o);
              }}
            >
              <VideoActionGlyph
                id="playlist"
                active={actions.state.inPlaylist}
                className="h-4 w-4"
              />
            </button>
          );
        }
        const active = isVideoActionActive(id, actions.state);
        return (
          <button
            key={id}
            type="button"
            className={buttonClass(active)}
            title={actions.labelFor(id)}
            aria-label={actions.labelFor(id)}
            aria-pressed={active}
            disabled={actions.pending}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              actions.runAction(id);
            }}
          >
            <VideoActionGlyph id={id} active={active} className="h-4 w-4" />
            <span className="sr-only">
              {videoActionShortLabel(id, actions.state)}
            </span>
          </button>
        );
      })}
      {pickerOpen
        ? createPortal(
            <div
              ref={pickerRef}
              role="dialog"
              aria-label="Save to"
              className="fixed z-50 w-60 overflow-y-auto overscroll-contain rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--card))] pt-2 text-sm shadow-lg"
              style={
                pickerPlace
                  ? {
                      ...pickerPlace,
                      right: undefined,
                    }
                  : // First frame: measured off-screen before it is placed.
                    { top: 0, right: 0, visibility: "hidden" }
              }
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
              }}
              onKeyDown={(e) => e.stopPropagation()}
            >
              <PlaylistPicker actions={actions} onBack={closePicker} />
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
