"use client";

import {
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import type { CaptionModel } from "@/components/player/player-captions";
import {
  AmbientModeIcon,
  AudioTrackIcon,
  BugIcon,
  CaptionsIcon,
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  InfoIcon,
  LinkIcon,
  LinkTimeIcon,
  LoopIcon,
  MinusIcon,
  PipIcon,
  PlusIcon,
  QualityIcon,
  SleepTimerIcon,
  SpeedIcon,
} from "@/components/player/player-icons";
import {
  type AudioModel,
  type QualityModel,
  qualityItemLabel,
} from "@/components/player/player-quality";
import {
  useAmbientMode,
  useCaptionStyle,
  useLoopMode,
  useSleepTimer,
} from "@/components/player/player-settings-store";
import {
  copyDebugInfo,
  useStatsForNerds,
} from "@/components/player/player-stats";
import { Sheet } from "@/components/ui/sheet";
import {
  CAPTION_OPTION_DEFS,
  type CaptionOptionKey,
  captionOptionDef,
  captionOptionValue,
  DESKTOP_SPEED_PRESETS,
  MAX_PLAYBACK_RATE,
  MIN_PLAYBACK_RATE,
  MOBILE_SPEED_PRESETS,
  normalizePlaybackRate,
  PLAYBACK_RATE_STEP,
  sleepTimerMenuValue,
  sleepTimerOptions,
  speedChipLabel,
  speedDisplayValue,
  speedMenuValue,
} from "@/lib/player-settings";
import { cn } from "@/lib/utils";
import { watchHref } from "@/lib/yt-routes";

export type PlayerSettingsProps = {
  quality: QualityModel;
  audio: AudioModel;
  captions: CaptionModel;
  rate: number;
  setRate: (r: number) => void;
  durationSeconds?: number;
  currentTimeSeconds?: number;
  videoId: string;
  shellRef: RefObject<HTMLElement | null>;
};

type SettingsView =
  | { kind: "root" }
  | { kind: "quality" }
  | { kind: "speed" }
  | { kind: "audio" }
  | { kind: "captions" }
  | { kind: "captionsOptions" }
  | { kind: "captionOption"; key: CaptionOptionKey }
  | { kind: "sleep" };

type Variant = "popover" | "sheet";

/* ------------------------------- Small atoms ------------------------------ */

function ToggleSwitch({ checked }: { checked: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "relative inline-flex h-6 w-10 shrink-0 items-center rounded-full transition-colors",
        checked ? "bg-[#f1f1f1]" : "bg-white/30",
      )}
    >
      <span
        className={cn(
          "h-5 w-5 rounded-full shadow-sm transition-transform",
          checked
            ? "translate-x-[18px] bg-[#0f0f0f]"
            : "translate-x-0.5 bg-[#9e9e9e]",
        )}
      />
    </span>
  );
}

function MenuIcon({ children }: { children: ReactNode }) {
  return (
    <span className="flex h-6 w-6 shrink-0 items-center justify-center [&>svg]:h-6 [&>svg]:w-6">
      {children}
    </span>
  );
}

function DesktopItem({
  icon,
  label,
  value,
  chevron = false,
  toggle,
  checked = false,
  selected = false,
  radio = false,
  compact = false,
  onClick,
}: {
  icon?: ReactNode;
  label: string;
  value?: string;
  chevron?: boolean;
  toggle?: boolean;
  checked?: boolean;
  selected?: boolean;
  radio?: boolean;
  compact?: boolean;
  onClick: () => void;
}) {
  const className = cn(
    "group flex w-full items-center text-left text-[14px] text-[#eee] outline-none transition-colors hover:bg-white/10 focus-visible:bg-white/10",
    compact ? "h-10" : "h-12",
    radio ? "relative pl-6 pr-3" : "pr-2",
  );
  const content = (
    <>
      {radio ? (
        selected ? (
          <CheckIcon className="absolute left-2 h-4 w-4" />
        ) : null
      ) : icon ? (
        <span
          className={cn(
            "flex shrink-0 items-center",
            compact ? "h-10 w-11 px-2.5" : "h-12 w-14 pl-2 pr-6",
          )}
        >
          <MenuIcon>{icon}</MenuIcon>
        </span>
      ) : null}
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {toggle ? (
        <span className="pr-1">
          <ToggleSwitch checked={!!checked} />
        </span>
      ) : value || chevron ? (
        <span className="flex min-w-0 shrink-0 items-center gap-0.5 pl-3 text-[14px] text-white/70">
          {value ? (
            <span className="max-w-[13rem] truncate">{value}</span>
          ) : null}
          {chevron ? (
            <ChevronRightIcon className="h-4 w-4 shrink-0 text-white/60" />
          ) : null}
        </span>
      ) : null}
    </>
  );
  if (radio) {
    return (
      <button
        type="button"
        role="menuitemradio"
        aria-checked={selected}
        onClick={onClick}
        className={className}
      >
        {content}
      </button>
    );
  }
  if (toggle) {
    return (
      <button
        type="button"
        role="menuitemcheckbox"
        aria-checked={!!checked}
        onClick={onClick}
        className={className}
      >
        {content}
      </button>
    );
  }
  return (
    <button
      type="button"
      role="menuitem"
      aria-haspopup={chevron ? "true" : undefined}
      onClick={onClick}
      className={className}
    >
      {content}
    </button>
  );
}

function SheetItem({
  icon,
  label,
  value,
  chevron = false,
  toggle,
  checked = false,
  onClick,
}: {
  icon?: ReactNode;
  label: string;
  value?: string;
  chevron?: boolean;
  toggle?: boolean;
  checked?: boolean;
  onClick: () => void;
}) {
  const className =
    "flex h-12 w-full items-center px-4 text-left text-[16px] text-[#f1f1f1] outline-none transition-colors active:bg-white/10 focus-visible:bg-white/10";
  const content = (
    <>
      {icon ? (
        <span className="mr-6 flex h-6 w-6 shrink-0 items-center justify-center [&>svg]:h-6 [&>svg]:w-6">
          {icon}
        </span>
      ) : null}
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {toggle ? (
        <ToggleSwitch checked={!!checked} />
      ) : value || chevron ? (
        <span className="ml-3 flex min-w-0 shrink-0 items-center gap-1 text-[16px] text-[#f1f1f1]/70">
          {value ? (
            <span className="max-w-[12rem] truncate">{value}</span>
          ) : null}
          {chevron ? (
            <ChevronRightIcon className="h-5 w-5 shrink-0 text-white/70" />
          ) : null}
        </span>
      ) : null}
    </>
  );
  if (toggle) {
    return (
      <button
        type="button"
        role="menuitemcheckbox"
        aria-checked={!!checked}
        onClick={onClick}
        className={className}
      >
        {content}
      </button>
    );
  }
  return (
    <button
      type="button"
      role="menuitem"
      aria-haspopup={chevron ? "true" : undefined}
      onClick={onClick}
      className={className}
    >
      {content}
    </button>
  );
}

function SheetRadioItem({
  label,
  selected,
  onClick,
}: {
  label: string;
  selected: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="menuitemradio"
      aria-checked={selected}
      onClick={onClick}
      className="relative flex h-14 w-full items-center pl-16 pr-4 text-left text-[16px] text-[#f1f1f1] outline-none transition-colors active:bg-white/10 focus-visible:bg-white/10"
    >
      {selected ? (
        <CheckIcon className="absolute left-8 h-5 w-5 text-[#f1f1f1]" />
      ) : null}
      <span className="min-w-0 flex-1 truncate">{label}</span>
    </button>
  );
}

function DesktopPanelHeader({
  title,
  onBack,
  rightAction,
}: {
  title: string;
  onBack?: () => void;
  rightAction?: ReactNode;
}) {
  return (
    <div className="flex h-[57px] shrink-0 items-center px-2">
      {onBack ? (
        <button
          type="button"
          onClick={onBack}
          aria-label="Back to previous menu"
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[#eee] outline-none transition-colors hover:bg-white/10 focus-visible:bg-white/10"
        >
          <ChevronLeftIcon className="h-5 w-5" />
        </button>
      ) : null}
      <h2 className="m-0 ml-1 truncate text-[12px] font-medium leading-[15.6px] text-[#eee]">
        {title}
      </h2>
      {rightAction ? <span className="ml-auto pr-1">{rightAction}</span> : null}
    </div>
  );
}

function SheetHeader({ title }: { title: string }) {
  return (
    <>
      <div className="px-4 pb-2 pt-3 text-[18px] font-bold leading-6 text-[#f1f1f1]">
        {title}
      </div>
      <div className="border-b border-white/15" />
    </>
  );
}

function SpeedPanel({
  rate,
  setRate,
  variant,
}: {
  rate: number;
  setRate: (r: number) => void;
  variant: Variant;
}) {
  const normalized = normalizePlaybackRate(rate);
  const set = (value: number) => setRate(normalizePlaybackRate(value));
  const pct =
    ((normalized - MIN_PLAYBACK_RATE) /
      (MAX_PLAYBACK_RATE - MIN_PLAYBACK_RATE)) *
    100;
  const presets =
    variant === "sheet" ? MOBILE_SPEED_PRESETS : DESKTOP_SPEED_PRESETS;
  const step = (dir: -1 | 1) => set(normalized + dir * PLAYBACK_RATE_STEP);
  return (
    <div className={variant === "sheet" ? "px-5 pb-5 pt-4" : "px-4 pb-3"}>
      <div
        className={cn(
          "text-center font-black leading-[22px] text-[#eee]",
          variant === "sheet" ? "text-[16px] leading-6" : "text-[18px]",
        )}
      >
        {variant === "sheet"
          ? speedChipLabel(normalized)
          : speedDisplayValue(normalized)}
      </div>
      <div
        className={cn(
          "flex items-center",
          variant === "sheet" ? "mt-4 gap-4" : "mt-2 gap-3",
        )}
      >
        <button
          type="button"
          aria-label={`Decrease playback speed ${PLAYBACK_RATE_STEP}`}
          onClick={() => step(-1)}
          className={cn(
            "flex shrink-0 items-center justify-center rounded-full bg-white/10 text-white transition-colors hover:bg-white/20",
            variant === "sheet" ? "h-10 w-10" : "h-8 w-8",
          )}
        >
          <MinusIcon className={variant === "sheet" ? "h-5 w-5" : "h-4 w-4"} />
        </button>
        <input
          type="range"
          min={MIN_PLAYBACK_RATE}
          max={MAX_PLAYBACK_RATE}
          step={PLAYBACK_RATE_STEP}
          value={normalized}
          onChange={(e) => set(Number(e.currentTarget.value))}
          aria-label="Playback speed"
          aria-valuetext={speedDisplayValue(normalized)}
          className="ot-speed-slider min-w-0 flex-1"
          style={{ "--ot-slider-pct": `${pct}%` } as CSSProperties}
        />
        <button
          type="button"
          aria-label={`Increase playback speed ${PLAYBACK_RATE_STEP}`}
          onClick={() => step(1)}
          className={cn(
            "flex shrink-0 items-center justify-center rounded-full bg-white/10 text-white transition-colors hover:bg-white/20",
            variant === "sheet" ? "h-10 w-10" : "h-8 w-8",
          )}
        >
          <PlusIcon className={variant === "sheet" ? "h-5 w-5" : "h-4 w-4"} />
        </button>
      </div>
      <div
        className={cn(
          "flex justify-between",
          variant === "sheet" ? "mt-4 gap-2" : "mt-3 gap-2",
        )}
      >
        {presets.map((preset) => {
          const active = Math.abs(normalized - preset) < 0.001;
          return (
            <div
              key={preset}
              className="flex min-w-0 flex-1 flex-col items-center gap-1"
            >
              <button
                type="button"
                onClick={() => set(preset)}
                aria-pressed={active}
                className={cn(
                  "flex w-full items-center justify-center rounded-full text-[12px] font-medium text-white transition-colors hover:bg-white/20",
                  variant === "sheet" ? "h-8 text-[13px]" : "h-8",
                  active ? "bg-white/20" : "bg-white/10",
                )}
              >
                {variant === "sheet"
                  ? speedChipLabel(preset)
                  : preset % 1 === 0
                    ? preset.toFixed(1)
                    : String(preset)}
              </button>
              {preset === 1 ? (
                <span className="text-[10px] leading-none text-white/70">
                  Normal
                </span>
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ---------------------------- Desktop popover ----------------------------- */

/** Focusable actions inside a settings panel, in DOM order. */
const ACTIONABLE_SELECTOR =
  'button:not([disabled]), input:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])';

export function SettingsMenu({
  onClose,
  ...props
}: PlayerSettingsProps & { onClose: () => void }) {
  const rootRef = useRef<HTMLDivElement>(null);
  // Keep the latest callback without re-running the mount/unmount effect when
  // PlayerChrome re-renders (playing time updates). Re-running it also stole
  // focus back to the gear button while the menu was open.
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Element | null;
      if (rootRef.current?.contains(target)) return;
      if (target?.closest("[data-settings-toggle], [data-tap-surface]")) return;
      onCloseRef.current();
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      // Return focus to the gear button that opened the menu.
      const trigger = document.querySelector<HTMLElement>(
        "[data-settings-toggle]",
      );
      if (trigger?.isConnected) trigger.focus();
    };
  }, []);
  return (
    <div ref={rootRef} className="contents">
      <SettingsPanel {...props} variant="popover" onClose={onClose} />
    </div>
  );
}

export function PlayerSettingsSheet({
  open,
  onOpenChange,
  container,
  ...props
}: PlayerSettingsProps & {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  container?: RefObject<HTMLElement | null>;
}) {
  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      title="Settings"
      container={container}
      panelClassName="mb-2 w-[calc(100%-1rem)] max-w-[400px] self-center rounded-xl border-0 bg-[#212121] text-[#f1f1f1] shadow-2xl"
      contentClassName="ot-hide-scrollbar pb-2 text-[16px]"
    >
      <SettingsPanel
        {...props}
        variant="sheet"
        onClose={() => onOpenChange(false)}
      />
    </Sheet>
  );
}

function SettingsPanel({
  variant,
  onClose,
  quality,
  audio,
  captions,
  rate,
  setRate,
  durationSeconds,
  currentTimeSeconds,
  videoId,
  shellRef,
}: PlayerSettingsProps & {
  variant: Variant;
  onClose: () => void;
}) {
  const [view, setView] = useState<SettingsView>({ kind: "root" });
  const ambientOn = useAmbientMode((s) => s.on);
  const toggleAmbient = useAmbientMode((s) => s.toggle);
  const loopOn = useLoopMode((s) => s.on);
  const toggleLoop = useLoopMode((s) => s.toggle);
  const sleepTimer = useSleepTimer((s) => s.timer);
  const setSleepMinutes = useSleepTimer((s) => s.setMinutes);
  const setSleepEnd = useSleepTimer((s) => s.setEndOfVideo);
  const setSleepOff = useSleepTimer((s) => s.setOff);
  const captionStyle = useCaptionStyle((s) => s.style);
  const setCaptionStyle = useCaptionStyle((s) => s.set);
  const resetCaptionStyle = useCaptionStyle((s) => s.reset);
  const statsToggle = useStatsForNerds((s) => s.toggle);
  const [now, setNow] = useState(() => Date.now());
  const scrollRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const isSheet = variant === "sheet";

  // biome-ignore lint/correctness/useExhaustiveDependencies: reset the clock when the timer changes.
  useEffect(() => {
    setNow(Date.now());
  }, [sleepTimer]);
  useEffect(() => {
    if (sleepTimer.kind !== "minutes") return;
    const id = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, [sleepTimer.kind]);

  // A closed menu/sheet (or a video swap) starts at the root panel.
  // biome-ignore lint/correctness/useExhaustiveDependencies: reset on open.
  useEffect(() => {
    setView({ kind: "root" });
  }, [quality.kind, audio.kind, captions.kind]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: reset scroll on view change.
  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0 });
  }, [view]);

  const qualityAvailable = quality.kind === "progressive";
  const captionsAvailable = captions.kind === "tracks";
  const audioAvailable = audio.kind === "tracks";

  const captionsValue =
    captions.kind === "tracks"
      ? captions.activeIndex === null
        ? "Off"
        : (captions.items[captions.activeIndex]?.label ?? "Off")
      : "Off";
  const audioValue =
    audio.kind === "tracks" ? (audio.items[audio.index]?.label ?? "") : "";
  const qualityValue =
    quality.kind === "progressive"
      ? qualityItemLabel(quality, quality.index)
      : "";

  const goBack = useCallback(() => {
    if (view.kind === "captionOption") setView({ kind: "captionsOptions" });
    else if (view.kind === "captionsOptions") setView({ kind: "captions" });
    else setView({ kind: "root" });
  }, [view]);

  // The popover owns Escape and keyboard focus; the sheet leaves Escape and
  // focus trapping to Base UI Drawer.
  useEffect(() => {
    if (isSheet) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      if (view.kind !== "root") goBack();
      else onClose();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [isSheet, view, goBack, onClose]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: focus the new panel on every view change.
  useEffect(() => {
    if (isSheet) return;
    panelRef.current?.querySelector<HTMLElement>(ACTIONABLE_SELECTOR)?.focus();
  }, [isSheet, view]);

  const openQuality = () => {
    if (qualityAvailable) setView({ kind: "quality" });
  };
  const openSpeed = () => setView({ kind: "speed" });
  const openAudio = () => {
    if (audioAvailable) setView({ kind: "audio" });
  };
  const openCaptions = () => {
    if (captionsAvailable) setView({ kind: "captions" });
  };
  const openSleep = () => setView({ kind: "sleep" });

  const handleCopyDebug = () => {
    const shell = shellRef.current;
    if (shell) {
      void copyDebugInfo(shell, videoId, [
        `URL: ${window.location.origin}${window.location.pathname}${window.location.search}`,
      ]);
    }
    onClose();
  };
  const handleStats = () => {
    statsToggle();
    onClose();
  };

  const desktopTitle = (() => {
    switch (view.kind) {
      case "quality":
        return "Quality";
      case "speed":
        return "Playback speed";
      case "audio":
        return "Audio track";
      case "captions":
        return "Subtitles/CC";
      case "captionsOptions":
        return "Options";
      case "captionOption":
        return captionOptionDef(view.key).label;
      case "sleep":
        return "Sleep timer";
      default:
        return "";
    }
  })();

  const desktopWidth =
    view.kind === "root"
      ? "w-[358px] max-w-[calc(100%-1.5rem)]"
      : view.kind === "speed"
        ? "w-[330px] max-w-[calc(100%-1.5rem)]"
        : view.kind === "captionsOptions" || view.kind === "captionOption"
          ? "w-[340px] max-w-[calc(100%-1.5rem)]"
          : "w-[260px] max-w-[calc(100%-1.5rem)]";

  const sheetRoot = (
    <div className="pb-1">
      <SheetItem
        icon={<AmbientModeIcon />}
        label="Ambient mode"
        toggle
        checked={ambientOn}
        onClick={toggleAmbient}
      />
      {qualityAvailable ? (
        <SheetItem
          icon={<QualityIcon />}
          label="Quality"
          value={qualityValue}
          chevron
          onClick={openQuality}
        />
      ) : null}
      <SheetItem
        icon={<SpeedIcon />}
        label="Speed"
        value={speedMenuValue(rate)}
        chevron
        onClick={openSpeed}
      />
      {captionsAvailable ? (
        <SheetItem
          icon={<CaptionsIcon />}
          label="Captions"
          value={captionsValue}
          chevron
          onClick={openCaptions}
        />
      ) : null}
      {audioAvailable ? (
        <SheetItem
          icon={<AudioTrackIcon />}
          label="Audio Track"
          value={audioValue}
          chevron
          onClick={openAudio}
        />
      ) : null}
      <SheetItem
        icon={<SleepTimerIcon />}
        label="Sleep timer"
        value={sleepTimerMenuValue(sleepTimer, now)}
        chevron
        onClick={openSleep}
      />
      <SheetItem
        icon={<LoopIcon />}
        label="Loop"
        toggle
        checked={loopOn}
        onClick={toggleLoop}
      />
      <SheetItem
        icon={<BugIcon />}
        label="Copy Debug Info"
        onClick={handleCopyDebug}
      />
      <SheetItem
        icon={<InfoIcon />}
        label="Stats For Nerds"
        onClick={handleStats}
      />
    </div>
  );

  const desktopRoot = (
    <div className="px-2 py-1">
      <DesktopItem
        icon={<AmbientModeIcon />}
        label="Ambient mode"
        toggle
        checked={ambientOn}
        onClick={toggleAmbient}
      />
      {audioAvailable ? (
        <DesktopItem
          icon={<AudioTrackIcon />}
          label="Audio track"
          value={audioValue}
          chevron
          onClick={openAudio}
        />
      ) : null}
      {captionsAvailable ? (
        <DesktopItem
          icon={<CaptionsIcon />}
          label="Subtitles/CC"
          value={captionsValue}
          chevron
          onClick={openCaptions}
        />
      ) : null}
      <DesktopItem
        icon={<SleepTimerIcon />}
        label="Sleep timer"
        value={sleepTimerMenuValue(sleepTimer, now)}
        chevron
        onClick={openSleep}
      />
      <DesktopItem
        icon={<SpeedIcon />}
        label="Playback speed"
        value={speedMenuValue(rate)}
        chevron
        onClick={openSpeed}
      />
      {qualityAvailable ? (
        <DesktopItem
          icon={<QualityIcon />}
          label="Quality"
          value={qualityValue}
          chevron
          onClick={openQuality}
        />
      ) : null}
    </div>
  );

  const progressiveOrder = (() => {
    if (quality.kind !== "progressive") return [];
    const autoIdx = quality.items.findIndex((it) => it.label === "Auto");
    const ordered = quality.items
      .map((_, i) => i)
      .filter((i) => i !== autoIdx)
      .reverse();
    if (autoIdx >= 0) ordered.push(autoIdx);
    return ordered;
  })();
  const qualityRows = (
    <div className={isSheet ? "py-1" : "px-2 py-1"}>
      {quality.kind === "progressive"
        ? progressiveOrder.map((i) => {
            const label = qualityItemLabel(quality, i);
            const selected = i === quality.index;
            return isSheet ? (
              <SheetRadioItem
                key={`${quality.items[i]?.label}-${i}`}
                label={label}
                selected={selected}
                onClick={() => {
                  quality.setIndex(i);
                  setView({ kind: "root" });
                }}
              />
            ) : (
              <DesktopItem
                key={`${quality.items[i]?.label}-${i}`}
                radio
                label={label}
                selected={selected}
                onClick={() => {
                  quality.setIndex(i);
                  setView({ kind: "root" });
                }}
              />
            );
          })
        : null}
    </div>
  );

  const audioRows = (
    <div className={isSheet ? "py-1" : "px-2 py-1"}>
      {audio.kind === "tracks"
        ? audio.items.map((it, i) => {
            const selected = i === audio.index;
            return isSheet ? (
              <SheetRadioItem
                key={`${it.label}-${i}`}
                label={it.label}
                selected={selected}
                onClick={() => {
                  audio.setIndex(i);
                  setView({ kind: "root" });
                }}
              />
            ) : (
              <DesktopItem
                key={`${it.label}-${i}`}
                radio
                label={it.label}
                selected={selected}
                onClick={() => {
                  audio.setIndex(i);
                  setView({ kind: "root" });
                }}
              />
            );
          })
        : null}
    </div>
  );

  const captionsRows = (
    <div className={isSheet ? "py-1" : "px-2 py-1"}>
      {captions.kind === "tracks" ? (
        <>
          {isSheet ? (
            <SheetRadioItem
              label="Off"
              selected={captions.activeIndex === null}
              onClick={() => {
                captions.setActive(null);
                setView({ kind: "root" });
              }}
            />
          ) : (
            <DesktopItem
              radio
              label="Off"
              selected={captions.activeIndex === null}
              onClick={() => {
                captions.setActive(null);
                setView({ kind: "root" });
              }}
            />
          )}
          {captions.items.map((it, i) => {
            const selected = i === captions.activeIndex;
            const label = it.label;
            return isSheet ? (
              <SheetRadioItem
                key={`${it.languageCode}-${label}-${i}`}
                label={label}
                selected={selected}
                onClick={() => {
                  captions.setActive(i);
                  setView({ kind: "root" });
                }}
              />
            ) : (
              <DesktopItem
                key={`${it.languageCode}-${label}-${i}`}
                radio
                label={label}
                selected={selected}
                onClick={() => {
                  captions.setActive(i);
                  setView({ kind: "root" });
                }}
              />
            );
          })}
        </>
      ) : null}
    </div>
  );

  const sleepOptions = sleepTimerOptions(durationSeconds, currentTimeSeconds);
  const sleepSelectedValue =
    sleepTimer.kind === "off"
      ? "off"
      : sleepTimer.kind === "end"
        ? "end"
        : String(sleepTimer.minutes);
  const sleepRows = (
    <div className={isSheet ? "py-1" : "px-2 py-1"}>
      {sleepOptions.map((option) =>
        isSheet ? (
          <SheetRadioItem
            key={option.value}
            label={option.label}
            selected={sleepSelectedValue === option.value}
            onClick={() => {
              if (option.value === "off") setSleepOff();
              else if (option.endOfVideo) setSleepEnd();
              else if (option.minutes) setSleepMinutes(option.minutes);
              setView({ kind: "root" });
            }}
          />
        ) : (
          <DesktopItem
            key={option.value}
            radio
            label={option.label}
            selected={sleepSelectedValue === option.value}
            onClick={() => {
              if (option.value === "off") setSleepOff();
              else if (option.endOfVideo) setSleepEnd();
              else if (option.minutes) setSleepMinutes(option.minutes);
              setView({ kind: "root" });
            }}
          />
        ),
      )}
    </div>
  );

  const captionOptionsRows = (
    <div className="px-2 py-1">
      {CAPTION_OPTION_DEFS.map((def) => {
        if (def.kind === "reset") {
          return (
            <DesktopItem
              key="reset"
              label="Reset"
              onClick={() => resetCaptionStyle()}
            />
          );
        }
        return (
          <DesktopItem
            key={def.key}
            label={def.label}
            value={captionOptionValue(captionStyle, def.key)}
            chevron
            onClick={() =>
              setView({
                kind: "captionOption",
                key: def.key as CaptionOptionKey,
              })
            }
          />
        );
      })}
    </div>
  );

  const captionPickerRows = (() => {
    if (view.kind !== "captionOption") return null;
    const def = captionOptionDef(view.key);
    if (def.kind !== "select") return null;
    const current = String(captionStyle[view.key]);
    return (
      <div className="px-2 py-1">
        {def.options.map((option) => (
          <DesktopItem
            key={option.value}
            radio
            label={option.label}
            selected={current === option.value}
            onClick={() => {
              if (view.key === "fontFamily") {
                setCaptionStyle({
                  fontFamily: option.value as typeof captionStyle.fontFamily,
                });
              } else if (view.key === "edgeStyle") {
                setCaptionStyle({
                  edgeStyle: option.value as typeof captionStyle.edgeStyle,
                });
              } else if (
                view.key === "fontSizePct" ||
                view.key === "backgroundOpacityPct" ||
                view.key === "windowOpacityPct" ||
                view.key === "fontOpacityPct"
              ) {
                setCaptionStyle({ [view.key]: Number(option.value) });
              } else if (view.key === "fontColor") {
                setCaptionStyle({
                  fontColor: option.value as typeof captionStyle.fontColor,
                });
              } else if (view.key === "backgroundColor") {
                setCaptionStyle({
                  backgroundColor:
                    option.value as typeof captionStyle.backgroundColor,
                });
              } else if (view.key === "windowColor") {
                setCaptionStyle({
                  windowColor: option.value as typeof captionStyle.windowColor,
                });
              }
              setView({ kind: "captionsOptions" });
            }}
          />
        ))}
      </div>
    );
  })();

  const onDesktopKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const target = e.target;
    // Range inputs (the speed slider) own arrow keys natively.
    if (
      target instanceof HTMLElement &&
      (target.tagName === "INPUT" ||
        target.getAttribute("role") === "slider" ||
        target.isContentEditable)
    ) {
      return;
    }
    const panel = panelRef.current;
    if (!panel) return;
    const items = Array.from(
      panel.querySelectorAll<HTMLElement>(ACTIONABLE_SELECTOR),
    );
    if (items.length === 0) return;
    e.preventDefault();
    e.stopPropagation();
    const delta = e.key === "ArrowDown" ? 1 : -1;
    const current = items.indexOf(document.activeElement as HTMLElement);
    const next =
      current === -1
        ? delta === 1
          ? 0
          : items.length - 1
        : (current + delta + items.length) % items.length;
    items[next]?.focus();
  };

  if (!isSheet) {
    return (
      <div
        ref={panelRef}
        role="menu"
        aria-label="Settings"
        tabIndex={-1}
        onKeyDown={onDesktopKeyDown}
        onContextMenu={(e) => e.preventDefault()}
        className={cn(
          "absolute bottom-14 right-3 z-40 flex max-h-[calc(100%-4.5rem)] flex-col overflow-hidden rounded-xl bg-black/60 text-[#eee] shadow-xl",
          desktopWidth,
        )}
      >
        {view.kind !== "root" ? (
          <DesktopPanelHeader
            title={desktopTitle}
            onBack={goBack}
            rightAction={
              view.kind === "captions" ? (
                <button
                  type="button"
                  onClick={() => setView({ kind: "captionsOptions" })}
                  className="px-2 text-[12px] font-medium text-[#eee] underline underline-offset-2 outline-none hover:text-white focus-visible:text-white"
                >
                  Options
                </button>
              ) : undefined
            }
          />
        ) : null}
        <div
          ref={scrollRef}
          className="ot-hide-scrollbar min-h-0 flex-1 overflow-y-auto overscroll-contain"
        >
          {view.kind === "root" ? desktopRoot : null}
          {view.kind === "quality" ? qualityRows : null}
          {view.kind === "speed" ? (
            <SpeedPanel rate={rate} setRate={setRate} variant="popover" />
          ) : null}
          {view.kind === "audio" ? audioRows : null}
          {view.kind === "captions" ? captionsRows : null}
          {view.kind === "captionsOptions" ? captionOptionsRows : null}
          {view.kind === "captionOption" ? captionPickerRows : null}
          {view.kind === "sleep" ? sleepRows : null}
        </div>
      </div>
    );
  }

  // Sheet variant: the Sheet renders the drag handle; content replaces per view.
  return (
    <div role="menu" aria-label="Settings">
      {view.kind === "root" ? sheetRoot : null}
      {view.kind === "quality" ? qualityRows : null}
      {view.kind === "speed" ? (
        <SpeedPanel rate={rate} setRate={setRate} variant="sheet" />
      ) : null}
      {view.kind === "audio" ? (
        <>
          <SheetHeader title="Audio Track" />
          {audioRows}
        </>
      ) : null}
      {view.kind === "captions" ? (
        <>
          <SheetHeader title="Captions" />
          {captionsRows}
        </>
      ) : null}
      {view.kind === "captionsOptions" ? (
        <>
          <SheetHeader title="Options" />
          {captionOptionsRows}
        </>
      ) : null}
      {view.kind === "captionOption" ? (
        <>
          <SheetHeader title={desktopTitle} />
          {captionPickerRows}
        </>
      ) : null}
      {view.kind === "sleep" ? (
        <>
          <SheetHeader title="Sleep timer" />
          {sleepRows}
        </>
      ) : null}
    </div>
  );
}

/* ---------------------------- Context menu ------------------------------- */

export function PlayerContextMenu({
  x,
  y,
  onClose,
  videoId,
  currentTimeSeconds,
  canPip,
  pipActive,
  onTogglePip,
  onShowStats,
  shellRef,
}: {
  x: number;
  y: number;
  onClose: () => void;
  videoId: string;
  currentTimeSeconds: number;
  canPip: boolean;
  pipActive: boolean;
  onTogglePip: () => void;
  onShowStats: () => void;
  shellRef: RefObject<HTMLElement | null>;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const loopOn = useLoopMode((s) => s.on);
  const toggleLoop = useLoopMode((s) => s.toggle);
  const maxLeft = Math.max(4, (shellRef.current?.clientWidth ?? 1000) - 300);
  const maxTop = Math.max(4, (shellRef.current?.clientHeight ?? 562) - 260);
  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      if (rootRef.current?.contains(e.target as Node)) return;
      onClose();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [onClose]);
  const copyUrl = (withTime: boolean) => {
    const href = watchHref(
      videoId,
      withTime ? { t: Math.max(0, Math.floor(currentTimeSeconds)) } : undefined,
    );
    void navigator.clipboard
      .writeText(`${window.location.origin}${href}`)
      .catch(() => {});
    onClose();
  };
  const copyDebug = () => {
    const shellEl = rootRef.current?.parentElement;
    if (shellEl) {
      void copyDebugInfo(shellEl, videoId, [
        `URL: ${window.location.origin}${window.location.pathname}${window.location.search}`,
      ]);
    }
    onClose();
  };
  return (
    <div
      ref={rootRef}
      role="menu"
      aria-label="Video actions"
      className="absolute z-50 w-[293px] max-w-[calc(100%-0.5rem)] overflow-hidden rounded-xl bg-black/60 py-0 text-[#eee] shadow-xl"
      style={{
        left: Math.min(Math.max(4, x), maxLeft),
        top: Math.min(Math.max(4, y), maxTop),
      }}
      onContextMenu={(e) => e.preventDefault()}
    >
      <DesktopItem
        compact
        icon={<LoopIcon />}
        label="Loop"
        toggle
        checked={loopOn}
        onClick={() => {
          toggleLoop();
          onClose();
        }}
      />
      {canPip ? (
        <DesktopItem
          compact
          icon={<PipIcon />}
          label="Picture in picture"
          toggle
          checked={pipActive}
          onClick={() => {
            onTogglePip();
            onClose();
          }}
        />
      ) : null}
      <DesktopItem
        compact
        icon={<LinkIcon />}
        label="Copy video URL"
        onClick={() => copyUrl(false)}
      />
      <DesktopItem
        compact
        icon={<LinkTimeIcon />}
        label="Copy video URL at current time"
        onClick={() => copyUrl(true)}
      />
      <DesktopItem
        compact
        icon={<BugIcon />}
        label="Copy debug info"
        onClick={copyDebug}
      />
      <DesktopItem
        compact
        icon={<InfoIcon />}
        label="Stats for nerds"
        onClick={() => {
          onShowStats();
          onClose();
        }}
      />
    </div>
  );
}
