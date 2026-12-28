"use client";

import { create } from "zustand";
import {
  type CaptionStyle,
  DEFAULT_CAPTION_STYLE,
  normalizeCaptionStyle,
} from "@/lib/player-settings";

const AMBIENT_KEY = "owntube:ambientMode";
const CAPTION_STYLE_KEY = "owntube:captionStyle";

export type SleepTimerState =
  | { kind: "off" }
  | { kind: "minutes"; minutes: number; endsAt: number }
  | { kind: "end" };

type AmbientStore = {
  on: boolean;
  setOn: (on: boolean) => void;
  toggle: () => void;
};

export const useAmbientMode = create<AmbientStore>((set) => ({
  on: true,
  setOn: (on) => {
    try {
      window.localStorage.setItem(AMBIENT_KEY, on ? "1" : "0");
    } catch {
      /* quota / private mode */
    }
    set({ on });
  },
  toggle: () => {
    set((s) => {
      const on = !s.on;
      try {
        window.localStorage.setItem(AMBIENT_KEY, on ? "1" : "0");
      } catch {
        /* quota / private mode */
      }
      return { on };
    });
  },
}));

type LoopStore = {
  on: boolean;
  setOn: (on: boolean) => void;
  toggle: () => void;
  reset: () => void;
};

/** Loop is per-video (YouTube's context-menu checkbox), not persisted. */
export const useLoopMode = create<LoopStore>((set, get) => ({
  on: false,
  setOn: (on) => {
    // Native looping suppresses the `ended` event the end-of-video timer
    // relies on, so enabling Loop cancels that timer. A minutes timer is
    // independent and stays armed.
    if (on && useSleepTimer.getState().timer.kind === "end") {
      useSleepTimer.getState().setOff();
    }
    set({ on });
  },
  toggle: () => get().setOn(!get().on),
  reset: () => set({ on: false }),
}));

type SleepTimerStore = {
  timer: SleepTimerState;
  setOff: () => void;
  setMinutes: (minutes: number) => void;
  setEndOfVideo: () => void;
};

export const useSleepTimer = create<SleepTimerStore>((set) => ({
  timer: { kind: "off" },
  setOff: () => set({ timer: { kind: "off" } }),
  setMinutes: (minutes) =>
    set({
      timer: {
        kind: "minutes",
        minutes,
        endsAt: Date.now() + minutes * 60_000,
      },
    }),
  setEndOfVideo: () => {
    // Arming "End of video" turns Loop off so the menu and the player agree
    // (and `ended` can fire at the end of the video).
    useLoopMode.getState().reset();
    set({ timer: { kind: "end" } });
  },
}));

type CaptionStyleStore = {
  style: CaptionStyle;
  set: (patch: Partial<CaptionStyle>) => void;
  reset: () => void;
};

function persistCaptionStyle(style: CaptionStyle) {
  try {
    window.localStorage.setItem(CAPTION_STYLE_KEY, JSON.stringify(style));
  } catch {
    /* quota / private mode */
  }
}

export const useCaptionStyle = create<CaptionStyleStore>((set) => ({
  style: DEFAULT_CAPTION_STYLE,
  set: (patch) =>
    set((s) => {
      const style = normalizeCaptionStyle({ ...s.style, ...patch });
      persistCaptionStyle(style);
      return { style };
    }),
  reset: () => {
    persistCaptionStyle(DEFAULT_CAPTION_STYLE);
    set({ style: DEFAULT_CAPTION_STYLE });
  },
}));

/** Load persisted UI preferences on the client after mount. */
export function hydratePlayerSettings(): void {
  if (typeof window === "undefined") return;
  try {
    const ambient = window.localStorage.getItem(AMBIENT_KEY);
    if (ambient === "0") useAmbientMode.setState({ on: false });
    if (ambient === "1") useAmbientMode.setState({ on: true });
  } catch {
    /* ignore */
  }
  try {
    const raw = window.localStorage.getItem(CAPTION_STYLE_KEY);
    if (raw) {
      const parsed: unknown = JSON.parse(raw);
      const style = normalizeCaptionStyle(
        parsed && typeof parsed === "object"
          ? (parsed as Partial<CaptionStyle>)
          : null,
      );
      useCaptionStyle.setState({ style });
    }
  } catch {
    /* ignore */
  }
}

if (typeof window !== "undefined") hydratePlayerSettings();
