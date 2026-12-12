import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * Small drawings of Google Takeout's screens for the import walkthrough. They
 * stay light whatever OwnTube's theme is: they picture Google's page, and a
 * pulsing ring marks the one thing to click.
 */

function Frame({ url, children }: { url: string; children: ReactNode }) {
  return (
    <div
      aria-hidden
      className="overflow-hidden rounded-xl border border-black/10 bg-white text-[11px] leading-tight text-neutral-800 shadow-sm"
    >
      <div className="flex items-center gap-1.5 border-b border-black/10 bg-neutral-100 px-3 py-2">
        <span className="size-2 rounded-full bg-red-400" />
        <span className="size-2 rounded-full bg-amber-400" />
        <span className="size-2 rounded-full bg-green-400" />
        <span className="ml-2 flex-1 truncate rounded-full bg-white px-3 py-0.5 text-[10px] text-neutral-500">
          {url}
        </span>
      </div>
      <div className="space-y-2 p-3 sm:p-4">{children}</div>
    </div>
  );
}

/** The ring that says "click here". */
function Spot({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <span className={cn("relative inline-flex", className)}>
      <span className="pointer-events-none absolute -inset-1 rounded-lg ring-2 ring-[hsl(var(--primary))] motion-safe:animate-pulse" />
      {children}
    </span>
  );
}

function Check({ on }: { on: boolean }) {
  return (
    <span
      className={cn(
        "inline-flex size-3.5 shrink-0 items-center justify-center rounded-[3px] border",
        on
          ? "border-blue-600 bg-blue-600 text-white"
          : "border-neutral-400 bg-white",
      )}
    >
      {on ? (
        <svg viewBox="0 0 12 12" className="size-2.5" aria-hidden>
          <title>Ticked</title>
          <path
            d="M2.5 6.2 5 8.5l4.5-5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      ) : null}
    </span>
  );
}

function Row({
  on,
  label,
  note,
  dim,
}: {
  on: boolean;
  label: string;
  note?: string;
  dim?: boolean;
}) {
  return (
    <div
      className={cn(
        "flex items-center gap-2 rounded-md px-2 py-1.5",
        on ? "bg-blue-50" : "",
        dim ? "opacity-45" : "",
      )}
    >
      <Check on={on} />
      <span className="font-medium">{label}</span>
      {note ? (
        <span className="ml-auto text-[10px] text-neutral-500">{note}</span>
      ) : null}
    </div>
  );
}

function GoogleButton({
  children,
  primary,
}: {
  children: ReactNode;
  primary?: boolean;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full px-3 py-1 text-[10px] font-semibold",
        primary
          ? "bg-blue-600 text-white"
          : "border border-neutral-300 text-blue-700",
      )}
    >
      {children}
    </span>
  );
}

export function OpenTakeoutArt() {
  return (
    <Frame url="takeout.google.com/settings/takeout/custom/youtube">
      <p className="text-[13px] font-semibold">Create a new export</p>
      <p className="text-neutral-500">Select data to include</p>
      <div className="space-y-1">
        <Row on={false} label="Chrome" dim />
        <Row on={false} label="Google Drive" dim />
        <Spot className="w-full">
          <span className="w-full">
            <Row on label="YouTube and YouTube Music" note="already ticked" />
          </span>
        </Spot>
      </div>
    </Frame>
  );
}

export function ChooseDataArt() {
  return (
    <Frame url="takeout.google.com · YouTube content options">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[13px] font-semibold">YouTube content options</p>
        <Spot>
          <GoogleButton>Deselect all</GoogleButton>
        </Spot>
      </div>
      <div className="space-y-1">
        <Spot className="w-full">
          <span className="w-full">
            <Row on label="history" note="what you watched" />
          </span>
        </Spot>
        <Spot className="w-full">
          <span className="w-full">
            <Row on label="subscriptions" note="your channels" />
          </span>
        </Spot>
        <Row on={false} label="videos" note="skip: can be gigabytes" dim />
        <Row on={false} label="playlists" dim />
        <Row on={false} label="comments" dim />
      </div>
      <div className="flex justify-end">
        <GoogleButton primary>OK</GoogleButton>
      </div>
    </Frame>
  );
}

export function FormatArt() {
  return (
    <Frame url="takeout.google.com · Multiple formats">
      <p className="text-[13px] font-semibold">YouTube export formats</p>
      <div className="grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-2">
        <span className="text-neutral-500">history</span>
        <Spot>
          <span className="inline-flex items-center gap-1 rounded-md border border-neutral-300 px-2 py-1 font-medium">
            <span className="text-neutral-400 line-through">HTML</span>
            <span aria-hidden>→</span>
            <span className="text-blue-700">JSON</span>
            <svg viewBox="0 0 10 10" className="size-2" aria-hidden>
              <title>Menu</title>
              <path d="M2 3.5 5 6.5l3-3" fill="none" stroke="currentColor" />
            </svg>
          </span>
        </Spot>
        <span className="text-neutral-500">subscriptions</span>
        <span className="font-medium">CSV</span>
      </div>
      <div className="flex justify-end">
        <GoogleButton primary>OK</GoogleButton>
      </div>
    </Frame>
  );
}

export function ExportArt() {
  return (
    <Frame url="takeout.google.com · Choose file type, frequency & destination">
      <div className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5">
        <span className="text-neutral-500">Destination</span>
        <span className="font-medium">Send download link via email</span>
        <span className="text-neutral-500">Frequency</span>
        <span className="font-medium">Export once</span>
        <span className="text-neutral-500">File type</span>
        <span className="font-medium">.zip · 2 GB</span>
      </div>
      <div className="flex justify-end pt-1">
        <Spot>
          <GoogleButton primary>Create export</GoogleButton>
        </Spot>
      </div>
      <div className="mt-1 flex items-center gap-2 rounded-lg border border-dashed border-neutral-300 bg-neutral-50 px-2.5 py-2">
        <svg
          viewBox="0 0 20 20"
          className="size-4 shrink-0 text-red-500"
          aria-hidden
        >
          <title>Email</title>
          <path
            d="M2.5 5h15v10h-15zM2.5 5l7.5 6 7.5-6"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinejoin="round"
          />
        </svg>
        <span className="min-w-0">
          <span className="block truncate font-semibold">
            Your Google data is ready to download
          </span>
          <span className="block text-[10px] text-neutral-500">
            from Google · minutes to a few hours later
          </span>
        </span>
      </div>
    </Frame>
  );
}
