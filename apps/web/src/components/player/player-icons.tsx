import type { ReactNode } from "react";
import { CAPTIONS_FRAME, FILLED_ICON_PATHS } from "@/lib/action-icon-paths";
export function PlayIcon({ className }: { className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="currentColor"
      role="img"
      aria-label="Play"
    >
      <title>Play</title>
      <path d={FILLED_ICON_PATHS.play} />
    </svg>
  );
}

export function BigPlayOverlayIcon({ className }: { className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="currentColor"
      role="img"
      aria-label="Play"
    >
      <title>Play</title>
      <path d={FILLED_ICON_PATHS.play} />
    </svg>
  );
}
export function PauseIcon({ className }: { className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="currentColor"
      role="img"
      aria-label="Pause"
    >
      <title>Pause</title>
      <path d={FILLED_ICON_PATHS.pause} />
    </svg>
  );
}
export function MuteIcon({ className }: { className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="currentColor"
      role="img"
      aria-label="Muted"
    >
      <title>Muted</title>
      <path d="M16.5 12c0-1.77-1.02-3.29-2.5-4.03v2.21l2.45 2.45c.03-.2.05-.41.05-.63zm2.5 0c0 .94-.2 1.82-.54 2.64l1.51 1.51A8.796 8.796 0 0021 12c0-4.28-2.99-7.86-7-8.77v2.06c2.89.86 5 3.54 5 6.71zM4.27 3L3 4.27 7.73 9H3v6h4l5 5v-6.73l4.25 4.25c-.67.52-1.42.93-2.25 1.17v2.06a8.99 8.99 0 003.69-1.81L19.73 21 21 19.73l-9-9L4.27 3zM12 4L9.91 6.09 12 8.18V4z" />
    </svg>
  );
}
export function VolHighIcon({ className }: { className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="currentColor"
      role="img"
      aria-label="Volume high"
    >
      <title>Volume high</title>
      <path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z" />
    </svg>
  );
}
export function VolLowIcon({ className }: { className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="currentColor"
      role="img"
      aria-label="Volume low"
    >
      <title>Volume low</title>
      <path d="M7 9v6h4l5 5V4l-5 5H7zm9.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02z" />
    </svg>
  );
}
/** Two arrows out to opposite corners, as YouTube's current player. */
export function FsEnterIcon({ className }: { className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      role="img"
      aria-label="Enter fullscreen"
    >
      <title>Enter fullscreen</title>
      <path d="M14 4h6v6M20 4l-6.5 6.5M10 20H4v-6M4 20l6.5-6.5" />
    </svg>
  );
}
export function FsExitIcon({ className }: { className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      role="img"
      aria-label="Exit fullscreen"
    >
      <title>Exit fullscreen</title>
      <path d="M20 10h-6V4M14 10l6.5-6.5M4 14h6v6M10 14l-6.5 6.5" />
    </svg>
  );
}
/** An outlined gear (eight teeth), as YouTube's current player. */
export function GearIcon({ className }: { className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      role="img"
      aria-label="Settings"
    >
      <title>Settings</title>
      <path d="M10.14 5.05L10.51 2.62A9.5 9.5 0 0 1 13.49 2.62L13.86 5.05A7.2 7.2 0 0 1 15.6 5.76L17.58 4.31A9.5 9.5 0 0 1 19.69 6.42L18.24 8.4A7.2 7.2 0 0 1 18.95 10.14L21.38 10.51A9.5 9.5 0 0 1 21.38 13.49L18.95 13.86A7.2 7.2 0 0 1 18.24 15.6L19.69 17.58A9.5 9.5 0 0 1 17.58 19.69L15.6 18.24A7.2 7.2 0 0 1 13.86 18.95L13.49 21.38A9.5 9.5 0 0 1 10.51 21.38L10.14 18.95A7.2 7.2 0 0 1 8.4 18.24L6.42 19.69A9.5 9.5 0 0 1 4.31 17.58L5.76 15.6A7.2 7.2 0 0 1 5.05 13.86L2.62 13.49A9.5 9.5 0 0 1 2.62 10.51L5.05 10.14A7.2 7.2 0 0 1 5.76 8.4L4.31 6.42A9.5 9.5 0 0 1 6.42 4.31L8.4 5.76A7.2 7.2 0 0 1 10.14 5.05Z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

/**
 * Outlined on the captions icon's frame, so it sits with captions and Play on
 * TV as one set; the small window is filled, bottom right.
 */
export function PipIcon({ className }: { className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinejoin="round"
      role="img"
      aria-label="Picture in picture"
    >
      <title>Picture in picture</title>
      <rect
        x={CAPTIONS_FRAME.x}
        y={CAPTIONS_FRAME.y}
        width={CAPTIONS_FRAME.width}
        height={CAPTIONS_FRAME.height}
        rx={CAPTIONS_FRAME.rx}
      />
      <rect
        x="12"
        y="11"
        width="6"
        height="5"
        rx="1"
        fill="currentColor"
        stroke="none"
      />
    </svg>
  );
}

/**
 * Cinema (YouTube's theater mode): a wide frame with arrows pointing out, or
 * in when it's on.
 */
export function CinemaIcon({
  className,
  active = false,
}: {
  className?: string;
  active?: boolean;
}) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      role="img"
      aria-label="Cinema mode"
    >
      <title>Cinema mode</title>
      <rect x="2" y="5" width="20" height="14" rx="2.5" />
      <path
        d={
          active
            ? "M6.5 9.5L9 12l-2.5 2.5M17.5 9.5L15 12l2.5 2.5"
            : "M9 9.5L6.5 12 9 14.5M15 9.5l2.5 2.5-2.5 2.5"
        }
      />
    </svg>
  );
}

/**
 * A filled CC badge, as YouTube's player (Material Icons "closed_caption",
 * Apache 2.0).
 */
export function CaptionsIcon({ className }: { className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="currentColor"
      role="img"
      aria-label="Subtitles"
    >
      <title>Subtitles</title>
      <path d="M19 4H5c-1.11 0-2 .9-2 2v12c0 1.1.89 2 2 2h14c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2zm-8 7H9.5v-.5h-2v3h2V13H11v1c0 .55-.45 1-1 1H7c-.55 0-1-.45-1-1v-4c0-.55.45-1 1-1h3c.55 0 1 .45 1 1v1zm7 0h-1.5v-.5h-2v3h2V13H18v1c0 .55-.45 1-1 1h-3c-.55 0-1-.45-1-1v-4c0-.55.45-1 1-1h3c.55 0 1 .45 1 1v1z" />
    </svg>
  );
}

export function AirPlayIcon({ className }: { className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="currentColor"
      role="img"
      aria-label="AirPlay"
    >
      <title>AirPlay</title>
      <path d="M5 17H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-1v-2h1V5H4v10h1v2zm7-2l6 6H6l6-6z" />
    </svg>
  );
}

/** A TV: "Play on a TV" (OwnTube TV apps, AirPlay, Cast). */
export function TvIcon({ className }: { className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="2" y="7" width="20" height="15" rx="2" />
      <polyline points="17 2 12 7 7 2" />
    </svg>
  );
}

/**
 * Google Cast's icon (Material Icons "cast" / "cast_connected", Apache 2.0):
 * the one viewers know from YouTube and Android for "send to a TV".
 */
export function CastIcon({
  className,
  connected = false,
}: {
  className?: string;
  connected?: boolean;
}) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
    >
      <path
        d={
          connected
            ? "M1 18v3h3c0-1.66-1.34-3-3-3zm0-4v2c2.76 0 5 2.24 5 5h2c0-3.87-3.13-7-7-7zm18-7H5v1.63c3.96 1.28 7.09 4.41 8.37 8.37H19V7zM1 10v2c4.97 0 9 4.03 9 9h2c0-6.08-4.93-11-11-11zm20-7H3c-1.1 0-2 .9-2 2v3h2V5h18v14h-7v2h7c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2z"
            : "M21 3H3c-1.1 0-2 .9-2 2v3h2V5h18v14h-7v2h7c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zM1 18v3h3c0-1.66-1.34-3-3-3zm0-4v2c2.76 0 5 2.24 5 5h2c0-3.87-3.13-7-7-7zm0-4v2c4.97 0 9 4.03 9 9h2c0-6.08-4.93-11-11-11z"
        }
      />
    </svg>
  );
}

export function PreviousIcon({ className }: { className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="currentColor"
      role="img"
      aria-label="Previous"
    >
      <title>Previous</title>
      <path d="M6 6h2v12H6zm3.5 6L18 18V6z" />
    </svg>
  );
}

export function NextIcon({ className }: { className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="currentColor"
      role="img"
      aria-label="Next"
    >
      <title>Next</title>
      <path d="M6 18l8.5-6L6 6v12zm10-12v12h2V6z" />
    </svg>
  );
}

/* --------------------- Player settings menu (YouTube-style) ---------------- */

function StrokeIcon({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}

export function AmbientModeIcon({ className }: { className?: string }) {
  return (
    <StrokeIcon className={className}>
      <rect x="5" y="6.5" width="14" height="10" rx="1.5" />
      <path d="M12 2.5v1.5M12 20v1.5M2.5 12H4M20 12h1.5M5.2 4.7l1 1M17.8 18.3l1 1M18.8 4.7l-1 1M6.2 18.3l-1 1" />
      <path d="M8.5 9.5h7v4h-7z" strokeWidth="1.4" />
    </StrokeIcon>
  );
}

export function AudioTrackIcon({ className }: { className?: string }) {
  return (
    <StrokeIcon className={className}>
      <circle cx="8.5" cy="7" r="3" />
      <path d="M2.5 20c0-3.3 2.7-6 6-6s6 2.7 6 6" />
      <path d="M16.5 7.5c1.6 1.6 1.6 5.4 0 7M19.5 5c3 3 3 9 0 12" />
    </StrokeIcon>
  );
}

export function SleepTimerIcon({ className }: { className?: string }) {
  return (
    <StrokeIcon className={className}>
      <path d="M20.2 14.2A8.3 8.3 0 0 1 9.8 3.8a8.3 8.3 0 1 0 10.4 10.4Z" />
      <path d="M15.5 4.5v3l2 1.2" />
    </StrokeIcon>
  );
}

export function SpeedIcon({ className }: { className?: string }) {
  return (
    <StrokeIcon className={className}>
      <path d="M5.2 17.5a8 8 0 1 1 13.6 0" />
      <path d="M12 13.2 16 8.8" />
      <circle cx="12" cy="13.2" r="1.3" fill="currentColor" stroke="none" />
    </StrokeIcon>
  );
}

export function QualityIcon({ className }: { className?: string }) {
  return (
    <StrokeIcon className={className}>
      <path d="M3 7h18M3 12h18M3 17h18" />
      <circle cx="8.5" cy="7" r="2" fill="currentColor" stroke="none" />
      <circle cx="15" cy="12" r="2" fill="currentColor" stroke="none" />
      <circle cx="9.5" cy="17" r="2" fill="currentColor" stroke="none" />
    </StrokeIcon>
  );
}

export function LoopIcon({ className }: { className?: string }) {
  return (
    <StrokeIcon className={className}>
      <path d="M17 2.5 20.5 6 17 9.5" />
      <path d="M3.5 11V8a2 2 0 0 1 2-2h15" />
      <path d="M7 21.5 3.5 18 7 14.5" />
      <path d="M20.5 13v3a2 2 0 0 1-2 2h-15" />
    </StrokeIcon>
  );
}

export function BugIcon({ className }: { className?: string }) {
  return (
    <StrokeIcon className={className}>
      <rect x="7" y="8" width="10" height="12" rx="5" />
      <path d="M9 5l-1.5-2M15 5l1.5-2M12 5v3M3.5 11H7M17 11h3.5M3.5 16H7M17 16h3.5M4.5 8l2 1.5M19.5 8l-2 1.5M4.5 19l2-1.5M19.5 19l-2-1.5M12 12v8" />
    </StrokeIcon>
  );
}

export function InfoIcon({ className }: { className?: string }) {
  return (
    <StrokeIcon className={className}>
      <circle cx="12" cy="12" r="9.2" />
      <path d="M12 10.5v6" />
      <circle cx="12" cy="7.4" r="1.1" fill="currentColor" stroke="none" />
    </StrokeIcon>
  );
}

export function CheckIcon({ className }: { className?: string }) {
  return (
    <StrokeIcon className={className}>
      <path d="M4.5 12.5 9.5 17.5 19.5 6.5" strokeWidth="2.2" />
    </StrokeIcon>
  );
}

export function ChevronRightIcon({ className }: { className?: string }) {
  return (
    <StrokeIcon className={className}>
      <path d="m9 5.5 6.5 6.5L9 18.5" />
    </StrokeIcon>
  );
}

export function ChevronLeftIcon({ className }: { className?: string }) {
  return (
    <StrokeIcon className={className}>
      <path d="M15 5.5 8.5 12 15 18.5" />
    </StrokeIcon>
  );
}

export function MinusIcon({ className }: { className?: string }) {
  return (
    <StrokeIcon className={className}>
      <path d="M5 12h14" />
    </StrokeIcon>
  );
}

export function PlusIcon({ className }: { className?: string }) {
  return (
    <StrokeIcon className={className}>
      <path d="M12 5v14M5 12h14" />
    </StrokeIcon>
  );
}

export function LinkIcon({ className }: { className?: string }) {
  return (
    <StrokeIcon className={className}>
      <path d="M10 13.5a4 4 0 0 0 5.7 0l2.8-2.8a4 4 0 0 0-5.7-5.7L11.3 6.5" />
      <path d="M14 10.5a4 4 0 0 0-5.7 0l-2.8 2.8a4 4 0 0 0 5.7 5.7l1.5-1.5" />
    </StrokeIcon>
  );
}

export function LinkTimeIcon({ className }: { className?: string }) {
  return (
    <StrokeIcon className={className}>
      <path d="M9.5 13a4 4 0 0 0 5.7 0l2.3-2.3a4 4 0 0 0-5.7-5.7l-1.2 1.2" />
      <path d="M13.5 11a4 4 0 0 0-5.7 0L5.5 13.3a4 4 0 0 0 5.7 5.7l1.2-1.2" />
      <circle cx="18.5" cy="18.5" r="3" fill="currentColor" stroke="none" />
      <path d="M18.5 17v1.8l1.2.8" stroke="white" strokeWidth="1.2" />
    </StrokeIcon>
  );
}

export function ResetIcon({ className }: { className?: string }) {
  return (
    <StrokeIcon className={className}>
      <path d="M4 12a8 8 0 1 0 2.3-5.7" />
      <path d="M4 4.5v4h4" />
    </StrokeIcon>
  );
}
