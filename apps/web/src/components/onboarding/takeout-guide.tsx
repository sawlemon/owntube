"use client";

import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import {
  ChooseDataArt,
  ExportArt,
  FormatArt,
  OpenTakeoutArt,
} from "@/components/onboarding/takeout-illustrations";
import { Button } from "@/components/ui/button";
import {
  isZipName,
  readTakeoutFile,
  readTakeoutZip,
  type TakeoutKind,
  type TakeoutPayload,
} from "@/lib/takeout-files";
import { cn } from "@/lib/utils";
import { trpc } from "@/trpc/react";

/** Opens Takeout with only "YouTube and YouTube Music" selected. */
const TAKEOUT_URL =
  "https://takeout.google.com/settings/takeout/custom/youtube";
/** When this browser last said the export was created (unix ms). */
const REQUESTED_KEY = "owntube:takeout-requested-at";

type Slot =
  | { state: "waiting" }
  | { state: "importing"; name: string }
  | { state: "done"; name: string; count: number }
  | { state: "error"; message: string };

export type TakeoutImportSummary = {
  videos: number;
  channels: number;
};

type GuideStep = {
  short: string;
  title: string;
  body: ReactNode;
  art?: ReactNode;
  next?: string;
};

const STEPS: readonly GuideStep[] = [
  {
    short: "Open",
    title: "Open Google Takeout",
    body: (
      <>
        Sign in with the Google account you use on YouTube. The button below
        opens Takeout with <strong>only YouTube</strong> already ticked, so you
        can skip the long list of Google products.
      </>
    ),
    art: <OpenTakeoutArt />,
    next: "I opened it already",
  },
  {
    short: "Choose",
    title: "Keep just history and subscriptions",
    body: (
      <>
        Click <strong>All YouTube data included</strong>, then{" "}
        <strong>Deselect all</strong>, tick <strong>history</strong> and{" "}
        <strong>subscriptions</strong>, and press OK. Leaving out your uploaded
        videos keeps the export small and fast.
      </>
    ),
    art: <ChooseDataArt />,
    next: "Done, both ticked",
  },
  {
    short: "Format",
    title: "Optional: history as JSON",
    body: (
      <>
        Click <strong>Multiple formats</strong> and set history to{" "}
        <strong>JSON</strong>. It carries channel names, so your history looks
        complete. HTML works too, so skip this if you like.
      </>
    ),
    art: <FormatArt />,
    next: "Next",
  },
  {
    short: "Export",
    title: "Create the export",
    body: (
      <>
        Scroll down, press <strong>Next step</strong>, keep{" "}
        <strong>Export once</strong> and <strong>.zip</strong>, then{" "}
        <strong>Create export</strong>. Google emails you a download link,
        usually within minutes, sometimes a few hours for long histories.
      </>
    ),
    art: <ExportArt />,
    next: "I've created the export",
  },
  {
    short: "Import",
    title: "Drop your Takeout here",
    body: (
      <>
        Download the .zip from Google's email and drop it below as it is: no
        need to unzip. Loose <code>watch-history.json</code>, <code>.html</code>{" "}
        or <code>subscriptions.csv</code> files work too.
      </>
    ),
  },
];

const IMPORT_STEP = STEPS.length - 1;

function readRequestedAt(): number | null {
  try {
    const raw = window.localStorage.getItem(REQUESTED_KEY);
    const n = raw ? Number(raw) : Number.NaN;
    return Number.isFinite(n) ? n : null;
  } catch {
    return null;
  }
}

function writeRequestedAt(ms: number | null) {
  try {
    if (ms === null) window.localStorage.removeItem(REQUESTED_KEY);
    else window.localStorage.setItem(REQUESTED_KEY, String(ms));
  } catch {
    // Private mode: the reminder just isn't kept.
  }
}

function timeAgo(ms: number): string {
  const minutes = Math.round((Date.now() - ms) / 60_000);
  const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
  if (minutes < 60) return rtf.format(-Math.max(0, minutes), "minute");
  const hours = Math.round(minutes / 60);
  if (hours < 48) return rtf.format(-hours, "hour");
  return rtf.format(-Math.round(hours / 24), "day");
}

const nf = new Intl.NumberFormat();

function Stepper({
  current,
  onPick,
}: {
  current: number;
  onPick: (i: number) => void;
}) {
  return (
    <ol className="grid grid-cols-5 gap-1.5">
      {STEPS.map((s, i) => {
        const done = i < current;
        const active = i === current;
        return (
          <li key={s.short}>
            <button
              type="button"
              onClick={() => onPick(i)}
              aria-current={active ? "step" : undefined}
              className="group flex w-full flex-col items-center gap-1.5 rounded-lg py-1 text-[11px] font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--ring))]"
            >
              <span
                className={cn(
                  "flex size-7 items-center justify-center rounded-full border text-xs font-bold transition-colors",
                  active &&
                    "ot-brand-gradient border-transparent text-[hsl(var(--primary-foreground))]",
                  done &&
                    "border-[hsl(var(--primary))] text-[hsl(var(--primary))]",
                  !active &&
                    !done &&
                    "border-[hsl(var(--border))] text-[hsl(var(--muted-foreground))] group-hover:border-[hsl(var(--foreground)_/_0.4)]",
                )}
              >
                {done ? "✓" : i + 1}
              </span>
              <span
                className={cn(
                  active
                    ? "text-[hsl(var(--foreground))]"
                    : "text-[hsl(var(--muted-foreground))]",
                )}
              >
                {s.short}
              </span>
            </button>
          </li>
        );
      })}
    </ol>
  );
}

function SlotCard({
  label,
  unit,
  slot,
  icon,
}: {
  label: string;
  unit: string;
  slot: Slot;
  icon: ReactNode;
}) {
  return (
    <div
      className={cn(
        "flex items-center gap-3 rounded-xl border p-3 transition-colors",
        slot.state === "done"
          ? "border-[hsl(var(--primary)_/_0.5)] bg-[hsl(var(--primary)_/_0.08)]"
          : "border-[hsl(var(--border))]",
      )}
    >
      <span
        className={cn(
          "flex size-9 shrink-0 items-center justify-center rounded-full",
          slot.state === "done"
            ? "ot-brand-gradient text-[hsl(var(--primary-foreground))] motion-safe:animate-[ot-pop_0.4s_ease]"
            : "bg-[hsl(var(--muted))] text-[hsl(var(--muted-foreground))]",
        )}
      >
        {slot.state === "done" ? "✓" : icon}
      </span>
      <span className="min-w-0">
        <span className="block text-sm font-semibold">
          {slot.state === "done" ? `${nf.format(slot.count)} ${unit}` : label}
        </span>
        <span className="block truncate text-xs text-[hsl(var(--muted-foreground))]">
          {slot.state === "waiting" ? "Waiting for your file" : null}
          {slot.state === "importing" ? `Importing ${slot.name}…` : null}
          {slot.state === "done" ? `${label} · ${slot.name}` : null}
          {slot.state === "error" ? (
            <span className="text-[hsl(var(--destructive))]">
              {slot.message}
            </span>
          ) : null}
        </span>
      </span>
      {slot.state === "importing" ? (
        <span
          className="ml-auto size-4 shrink-0 animate-spin rounded-full border-2 border-[hsl(var(--primary))] border-t-transparent"
          aria-hidden
        />
      ) : null}
    </div>
  );
}

const PeopleIcon = (
  <svg viewBox="0 0 20 20" className="size-4" aria-hidden>
    <title>Subscriptions</title>
    <path
      d="M7 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm-5 8a5 5 0 0 1 10 0M14 9a2.5 2.5 0 1 0 0-5M15 12.2A4.5 4.5 0 0 1 18 17"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
    />
  </svg>
);
const ClockIcon = (
  <svg viewBox="0 0 20 20" className="size-4" aria-hidden>
    <title>Watch history</title>
    <path
      d="M10 17a7 7 0 1 0 0-14 7 7 0 0 0 0 14Zm0-10v3.5l2.5 1.5"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
    />
  </svg>
);

function DropZone({
  busy,
  compact,
  onFiles,
}: {
  busy: boolean;
  /** After an import: a slim strip for adding the rest. */
  compact: boolean;
  onFiles: (files: File[]) => void;
}) {
  const inputId = useId();
  const [dragging, setDragging] = useState(false);
  return (
    <label
      htmlFor={inputId}
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        if (!busy) onFiles([...e.dataTransfer.files]);
      }}
      className={cn(
        "flex cursor-pointer items-center rounded-2xl border-2 border-dashed px-4 text-center transition-colors",
        compact ? "justify-center gap-3 py-3" : "flex-col gap-2 py-8",
        dragging
          ? "border-[hsl(var(--primary))] bg-[hsl(var(--primary)_/_0.08)]"
          : "border-[hsl(var(--border))] hover:border-[hsl(var(--primary)_/_0.6)]",
        busy && "pointer-events-none opacity-60",
      )}
    >
      <span
        className={cn(
          "ot-brand-gradient flex shrink-0 items-center justify-center rounded-full text-[hsl(var(--primary-foreground))] ot-brand-shadow",
          compact ? "size-8" : "size-12",
        )}
      >
        <svg
          viewBox="0 0 24 24"
          className={compact ? "size-4" : "size-6"}
          aria-hidden
        >
          <title>Upload</title>
          <path
            d="M12 15V4m0 0-4 4m4-4 4 4M5 15v3a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-3"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </span>
      {compact ? (
        <span className="text-sm font-medium">
          {busy ? "Reading…" : "Add another file"}
        </span>
      ) : (
        <>
          <span className="text-base font-semibold">
            {busy ? "Reading your Takeout…" : "Drop your Takeout .zip here"}
          </span>
          <span className="text-sm text-[hsl(var(--muted-foreground))]">
            or{" "}
            <span className="font-medium text-[hsl(var(--primary))]">
              choose files
            </span>{" "}
            · .zip, .json, .html or .csv
          </span>
        </>
      )}
      <input
        id={inputId}
        type="file"
        multiple
        accept=".zip,.json,.html,.csv,application/zip,application/json,text/html,text/csv"
        className="sr-only"
        disabled={busy}
        onChange={(e) => {
          const files = [...(e.currentTarget.files ?? [])];
          e.currentTarget.value = "";
          if (files.length > 0) onFiles(files);
        }}
      />
    </label>
  );
}

/**
 * Walks a new user through Google Takeout, step by step, and imports what they
 * bring back: subscriptions and watch history. Used in onboarding and on
 * /import, where people return once Google's email arrives.
 */
export function TakeoutGuide({
  onImported,
}: {
  onImported?: (summary: TakeoutImportSummary) => void;
}) {
  const utils = trpc.useUtils();
  const historyMutation = trpc.takeout.importHistory.useMutation();
  const subscriptionsMutation = trpc.takeout.importSubscriptions.useMutation();

  const [step, setStep] = useState(0);
  const [requestedAt, setRequestedAt] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [slots, setSlots] = useState<Record<TakeoutKind, Slot>>({
    subscriptions: { state: "waiting" },
    history: { state: "waiting" },
  });
  const headingRef = useRef<HTMLHeadingElement>(null);
  const moved = useRef(false);

  // Coming back after Google's email: open straight on the drop zone.
  useEffect(() => {
    const at = readRequestedAt();
    setRequestedAt(at);
    if (at !== null) setStep(IMPORT_STEP);
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: focus follows each step change.
  useEffect(() => {
    if (moved.current) headingRef.current?.focus();
  }, [step]);

  const go = (i: number) => {
    moved.current = true;
    setStep(Math.max(0, Math.min(IMPORT_STEP, i)));
  };

  const onNext = () => {
    if (step === IMPORT_STEP - 1) {
      const now = Date.now();
      writeRequestedAt(now);
      setRequestedAt(now);
    }
    go(step + 1);
  };

  const setSlot = (kind: TakeoutKind, slot: Slot) =>
    setSlots((prev) => ({ ...prev, [kind]: slot }));

  async function importPayload(p: TakeoutPayload): Promise<number> {
    setSlot(p.kind, { state: "importing", name: p.name });
    try {
      const count =
        p.kind === "history"
          ? (
              await historyMutation.mutateAsync({
                payloadJson: p.text,
                replaceExisting: false,
              })
            ).imported
          : (
              await subscriptionsMutation.mutateAsync({
                payloadCsv: p.text,
                replaceExisting: false,
              })
            ).imported;
      setSlot(p.kind, { state: "done", name: p.name, count });
      return count;
    } catch (e) {
      setSlot(p.kind, {
        state: "error",
        message: e instanceof Error ? e.message : "Import failed.",
      });
      return 0;
    }
  }

  async function onFiles(files: File[]) {
    setBusy(true);
    setNotice(null);
    const payloads: TakeoutPayload[] = [];
    const ignored: string[] = [];
    for (const file of files) {
      try {
        if (isZipName(file.name)) {
          const found = await readTakeoutZip(file);
          if (found.length === 0) ignored.push(file.name);
          payloads.push(...found);
        } else {
          const found = await readTakeoutFile(file, file.name);
          if (found) payloads.push(found);
          else ignored.push(file.name);
        }
      } catch (e) {
        ignored.push(
          `${file.name} (${e instanceof Error ? e.message : "unreadable"})`,
        );
      }
    }

    const summary: TakeoutImportSummary = { videos: 0, channels: 0 };
    for (const p of payloads) {
      const count = await importPayload(p);
      if (p.kind === "history") summary.videos += count;
      else summary.channels += count;
    }

    if (ignored.length > 0) {
      setNotice(
        payloads.length === 0
          ? `No watch history or subscriptions found in ${ignored.join(", ")}. If Google split your export into several .zip files, drop the others too.`
          : `Skipped ${ignored.join(", ")}: no YouTube history or subscriptions in it.`,
      );
    }
    if (summary.videos + summary.channels > 0) {
      writeRequestedAt(null);
      setRequestedAt(null);
      await Promise.all([
        utils.history.invalidate(),
        utils.stats.invalidate(),
        utils.subscriptions.invalidate(),
        utils.feed.invalidate(),
        utils.taste.invalidate(),
      ]);
      onImported?.(summary);
    }
    setBusy(false);
  }

  const current = STEPS[step] ?? STEPS[0];
  const doneSlots = Object.values(slots).filter((s) => s.state === "done");
  const allDone = doneSlots.length === 2;

  return (
    <div className="space-y-5">
      <Stepper current={step} onPick={go} />

      <div
        key={step}
        className="space-y-4 motion-safe:animate-[ot-toast-in_0.25s_ease]"
      >
        <div className="space-y-1.5">
          <h2
            ref={headingRef}
            tabIndex={-1}
            className="text-xl font-bold tracking-tight focus:outline-none"
          >
            {current?.title}
          </h2>
          <p className="text-sm leading-relaxed text-[hsl(var(--muted-foreground))]">
            {current?.body}
          </p>
        </div>

        {current?.art}

        {step === 0 ? (
          <Button asChild size="lg" className="w-full">
            <a
              href={TAKEOUT_URL}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => go(1)}
            >
              Open Google Takeout
              <svg viewBox="0 0 16 16" aria-hidden>
                <title>Opens in a new tab</title>
                <path
                  d="M6 3h7v7M13 3 4 12"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                />
              </svg>
            </a>
          </Button>
        ) : null}

        {step === IMPORT_STEP ? (
          <div className="space-y-3">
            {requestedAt !== null && doneSlots.length === 0 ? (
              <p className="rounded-xl bg-[hsl(var(--muted))] px-3 py-2.5 text-sm">
                You created your export {timeAgo(requestedAt)}. Look for an
                email from Google:{" "}
                <em>“Your Google data is ready to download”</em>.
              </p>
            ) : null}
            <DropZone
              busy={busy}
              compact={doneSlots.length > 0}
              onFiles={(f) => void onFiles(f)}
            />
            <div className="grid gap-2 sm:grid-cols-2">
              <SlotCard
                label="Subscriptions"
                unit="channels"
                slot={slots.subscriptions}
                icon={PeopleIcon}
              />
              <SlotCard
                label="Watch history"
                unit="videos"
                slot={slots.history}
                icon={ClockIcon}
              />
            </div>
            {notice ? (
              <output className="block text-sm text-[hsl(var(--muted-foreground))]">
                {notice}
              </output>
            ) : null}
            {allDone ? (
              <output className="block rounded-xl border border-[hsl(var(--primary)_/_0.4)] bg-[hsl(var(--primary)_/_0.08)] px-3 py-2.5 text-sm font-medium motion-safe:animate-[ot-toast-in_0.3s_ease]">
                Your YouTube just moved in. Subscriptions fill your feed, and
                recommendations now learn from what you watched.
              </output>
            ) : null}
            <p className="text-xs text-[hsl(var(--muted-foreground))]">
              The .zip is opened in your browser; only the watch history and
              subscription list are sent, and only to this OwnTube server.
            </p>
          </div>
        ) : null}
      </div>

      {step < IMPORT_STEP ? (
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="ghost"
            onClick={() => go(step - 1)}
            disabled={step === 0}
          >
            Back
          </Button>
          <Button
            type="button"
            variant={step === 0 ? "outline" : "default"}
            className="flex-1"
            onClick={onNext}
          >
            {current?.next ?? "Next"}
          </Button>
        </div>
      ) : null}
      {step < IMPORT_STEP ? (
        <p className="text-center text-sm text-[hsl(var(--muted-foreground))]">
          Already have your Takeout?{" "}
          <button
            type="button"
            className="font-medium text-[hsl(var(--primary))] underline-offset-4 hover:underline"
            onClick={() => go(IMPORT_STEP)}
          >
            Jump to import
          </button>
        </p>
      ) : null}
    </div>
  );
}
