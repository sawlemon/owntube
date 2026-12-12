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

/** The latest attempt for one kind; what was saved is counted separately. */
type Slot =
  | { state: "waiting" }
  | { state: "importing"; name: string; part: number; parts: number }
  | { state: "done"; name: string }
  | { state: "error"; message: string };

const KIND_LABEL: Record<TakeoutKind, string> = {
  history: "watch history",
  subscriptions: "subscriptions",
};

/** What has actually arrived so far; null for a kind not imported yet. */
export type TakeoutImportSummary = {
  videos: number | null;
  channels: number | null;
};

export type TakeoutGuideState = {
  busy: boolean;
  summary: TakeoutImportSummary;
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
        Sign in with the Google account you use on YouTube. The button opens
        Takeout with <strong>only YouTube</strong> ticked. If every Google
        product is ticked instead, click <strong>Deselect all</strong>, then
        tick <strong>YouTube and YouTube Music</strong>.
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
        <strong>Send download link via email</strong>,{" "}
        <strong>Export once</strong> and <strong>.zip</strong>, then{" "}
        <strong>Create export</strong>. Google emails you when it's ready:
        usually within minutes, but a long history can take hours, rarely a few
        days.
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

/** Phones and tablets pick files; there is nothing to drag. */
function useTouchScreen(): boolean {
  const [touch, setTouch] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(pointer: coarse)");
    setTouch(mq.matches);
    const on = (e: MediaQueryListEvent) => setTouch(e.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return touch;
}

const nf = new Intl.NumberFormat();

function Stepper({
  current,
  disabled,
  onPick,
}: {
  current: number;
  disabled: boolean;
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
              disabled={disabled}
              aria-current={active ? "step" : undefined}
              aria-label={`Step ${i + 1}: ${s.short}${done ? " (done)" : ""}`}
              className="group flex w-full flex-col items-center gap-1.5 rounded-lg py-1 text-[11px] font-medium disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--ring))]"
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
  saved,
  added,
  existing,
  icon,
}: {
  label: string;
  unit: string;
  slot: Slot;
  /** Records the server confirmed, across every file so far. */
  saved: number;
  /** Of those, how many were new to the account. */
  added: number;
  /** What the account held before this visit (another import, or here). */
  existing: number;
  icon: ReactNode;
}) {
  const ok = saved > 0;
  return (
    <div
      className={cn(
        "flex items-center gap-3 rounded-xl border p-3 transition-colors",
        slot.state === "error"
          ? "border-[hsl(var(--destructive)_/_0.5)]"
          : ok
            ? "border-[hsl(var(--primary)_/_0.5)] bg-[hsl(var(--primary)_/_0.08)]"
            : "border-[hsl(var(--border))]",
      )}
    >
      <span
        className={cn(
          "flex size-9 shrink-0 items-center justify-center rounded-full",
          ok
            ? "ot-brand-gradient text-[hsl(var(--primary-foreground))] motion-safe:animate-[ot-pop_0.4s_ease]"
            : "bg-[hsl(var(--muted))] text-[hsl(var(--muted-foreground))]",
        )}
      >
        {ok ? "✓" : icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold">
          {ok
            ? `${nf.format(saved)} ${saved === 1 ? unit.replace(/s$/, "") : unit} imported`
            : label}
        </span>
        {slot.state === "error" ? (
          <span className="block text-xs text-[hsl(var(--destructive))]">
            {slot.message}
          </span>
        ) : (
          <span className="block break-words text-xs text-[hsl(var(--muted-foreground))]">
            {slot.state === "waiting"
              ? existing > 0
                ? `${nf.format(existing)} already in your account`
                : "Not imported yet"
              : null}
            {slot.state === "importing"
              ? slot.parts > 1
                ? `Importing part ${slot.part} of ${slot.parts}…`
                : `Importing ${slot.name}…`
              : null}
            {slot.state === "done"
              ? ok
                ? added > 0
                  ? `${nf.format(added)} new · ${slot.name}`
                  : `Already in your account · ${slot.name}`
                : "Not imported yet"
              : null}
          </span>
        )}
      </span>
      {slot.state === "importing" ? (
        <span
          className="size-4 shrink-0 rounded-full border-2 border-[hsl(var(--primary))] border-t-transparent motion-safe:animate-spin"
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
  touch,
  onFiles,
}: {
  busy: boolean;
  /** After an import: a slim strip for adding the rest. */
  compact: boolean;
  touch: boolean;
  onFiles: (files: File[]) => void;
}) {
  const inputId = useId();
  const [dragging, setDragging] = useState(false);
  const idle = touch
    ? "Choose your Takeout .zip"
    : "Drop your Takeout .zip here";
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
        "flex cursor-pointer items-center rounded-2xl border-2 border-dashed px-4 text-center transition-colors focus-within:ring-2 focus-within:ring-[hsl(var(--ring))]",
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
          {busy ? "Importing…" : "Add another file"}
        </span>
      ) : (
        <>
          <span className="text-base font-semibold">
            {busy ? "Reading your Takeout…" : idle}
          </span>
          <span className="text-sm text-[hsl(var(--muted-foreground))]">
            {touch ? (
              "Tap to pick it from Downloads or Files · .zip, .json, .html or .csv"
            ) : (
              <>
                or{" "}
                <span className="font-medium text-[hsl(var(--primary))]">
                  choose files
                </span>{" "}
                · .zip, .json, .html or .csv
              </>
            )}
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
 * /import, where people return once Google's email arrives. Only Takeout
 * records leave the browser (see lib/takeout-files), one file at a time.
 */
export function TakeoutGuide({
  onChange,
  onLater,
  want,
}: {
  onChange?: (state: TakeoutGuideState) => void;
  /** Shown next to each step's main action: leave the guide for now. */
  onLater?: () => void;
  /** Came for one missing kind: open on the file picker, named for it. */
  want?: TakeoutKind;
}) {
  const utils = trpc.useUtils();
  const historyMutation = trpc.takeout.importHistory.useMutation();
  const subscriptionsMutation = trpc.takeout.importSubscriptions.useMutation();
  const touch = useTouchScreen();
  // Read once: what the account held when the guide opened.
  const countsQuery = trpc.takeout.counts.useQuery(undefined, {
    staleTime: Number.POSITIVE_INFINITY,
  });

  const [step, setStep] = useState(want ? IMPORT_STEP : 0);
  const [requestedAt, setRequestedAt] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [notices, setNotices] = useState<string[]>([]);
  const [slots, setSlots] = useState<Record<TakeoutKind, Slot>>({
    subscriptions: { state: "waiting" },
    history: { state: "waiting" },
  });
  // Ids the server confirmed, per kind, across every file and attempt: a
  // later failure or a second file never erases what is already saved.
  // Records the server couldn't date in this batch (HTML it can't read).
  const undatedSeen = useRef(0);
  const savedIds = useRef<Record<TakeoutKind, Set<string>>>({
    subscriptions: new Set(),
    history: new Set(),
  });
  const [saved, setSaved] = useState<Record<TakeoutKind, number>>({
    subscriptions: 0,
    history: 0,
  });
  const [added, setAdded] = useState<Record<TakeoutKind, number>>({
    subscriptions: 0,
    history: 0,
  });
  const headingRef = useRef<HTMLHeadingElement>(null);
  const moved = useRef(false);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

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

  useEffect(() => {
    onChangeRef.current?.({
      busy,
      summary: {
        videos: saved.history > 0 ? saved.history : null,
        channels: saved.subscriptions > 0 ? saved.subscriptions : null,
      },
    });
  }, [busy, saved]);

  const go = (i: number) => {
    if (busy) return;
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

  /**
   * Sends one file's records, part by part. Counts only what the server
   * confirmed; true when something new was saved.
   */
  async function importPayload(p: TakeoutPayload): Promise<boolean> {
    const parts = p.chunks.length;
    const ids = savedIds.current[p.kind];
    const before = ids.size;
    for (let i = 0; i < parts; i++) {
      setSlot(p.kind, { state: "importing", name: p.name, part: i + 1, parts });
      try {
        const chunk = p.chunks[i] ?? "";
        const res =
          p.kind === "history"
            ? await historyMutation.mutateAsync({
                payloadJson: chunk,
                replaceExisting: false,
                // Takeout's HTML dates are in the account's zone; this
                // browser's is the best guess for ambiguous abbreviations.
                timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
              })
            : await subscriptionsMutation.mutateAsync({
                payloadCsv: chunk,
                replaceExisting: false,
              });
        if (res.imported > 0) {
          for (const id of p.chunkIds[i] ?? []) ids.add(id);
          setSaved((prev) => ({ ...prev, [p.kind]: ids.size }));
          setAdded((prev) => ({ ...prev, [p.kind]: prev[p.kind] + res.added }));
        }
        const undated = "undated" in res ? Number(res.undated) : 0;
        if (undated > 0) undatedSeen.current += undated;
      } catch (e) {
        const why = e instanceof Error ? e.message : "the server refused it";
        setSlot(p.kind, {
          state: "error",
          message:
            parts > 1
              ? `Part ${i + 1} of ${parts} of ${p.name} failed (${why}). Everything saved before it is kept; add the file again to finish, nothing is added twice.`
              : `Couldn't import ${p.name} (${why}). Add it again to retry.`,
        });
        return ids.size > before;
      }
    }
    if (ids.size === before && before === 0) {
      setSlot(p.kind, {
        state: "error",
        message: `Nothing in ${p.name} could be imported.`,
      });
      return false;
    }
    setSlot(p.kind, { state: "done", name: p.name });
    return ids.size > before;
  }

  async function readFile(
    file: File,
  ): Promise<{ payloads: TakeoutPayload[]; problems: string[] }> {
    if (isZipName(file.name)) return readTakeoutZip(file);
    const one = await readTakeoutFile(file, file.name);
    return { payloads: one ? [one] : [], problems: [] };
  }

  async function onFiles(files: File[]) {
    setBusy(true);
    setNotices([]);
    undatedSeen.current = 0;
    const notes: string[] = [];
    let imported = false;
    // One file at a time: each is read, reduced and sent before the next is
    // opened, so a split export never sits in memory all at once.
    for (const file of files) {
      let found: TakeoutPayload[];
      try {
        const read = await readFile(file);
        found = read.payloads;
        notes.push(...read.problems);
      } catch (e) {
        notes.push(
          e instanceof Error ? e.message : `Couldn't read ${file.name}.`,
        );
        continue;
      }
      if (found.length === 0) {
        notes.push(
          isZipName(file.name)
            ? `${file.name} has no YouTube history or subscriptions. If Google split your export into several .zip files, add the others.`
            : `${file.name} isn't a Takeout watch history or subscription list, so it wasn't sent.`,
        );
        continue;
      }
      for (const p of found) {
        if (p.chunks.length === 0) {
          notes.push(
            `${p.name} has no dated entries, so there was nothing to import from it.`,
          );
          continue;
        }
        if (await importPayload(p)) imported = true;
        if (p.undated > 0) {
          notes.push(
            `${nf.format(p.undated)} entries in ${p.name} had no date and were left out.`,
          );
        }
      }
    }
    if (undatedSeen.current > 0) {
      notes.push(
        `${nf.format(undatedSeen.current)} entries had a date OwnTube couldn't read: they are in your history, but not counted as plays.`,
      );
    }
    setNotices(notes);
    if (imported) {
      writeRequestedAt(null);
      setRequestedAt(null);
      await Promise.all([
        utils.history.invalidate(),
        utils.stats.invalidate(),
        utils.subscriptions.invalidate(),
        utils.feed.invalidate(),
        utils.taste.invalidate(),
      ]);
    }
    setBusy(false);
  }

  const current = STEPS[step] ?? STEPS[0];
  const anyDone = saved.history > 0 || saved.subscriptions > 0;
  const allDone = saved.history > 0 && saved.subscriptions > 0;
  const missing: TakeoutKind = saved.history > 0 ? "subscriptions" : "history";
  const wanted = want && saved[want] === 0 ? want : undefined;
  const title =
    step !== IMPORT_STEP
      ? current?.title
      : wanted
        ? `Add your ${KIND_LABEL[wanted]}`
        : touch
          ? "Add your Takeout here"
          : current?.title;
  const importBody = wanted
    ? `Choose your ${wanted === "history" ? "watch-history.json or .html" : "subscriptions.csv"} file, or the Takeout .zip it is in${touch ? "" : " (drop it below)"}.`
    : touch
      ? "Download the .zip from Google's email, then tap below and pick it: no need to unzip."
      : null;
  const later = onLater ? (
    <Button type="button" variant="ghost" onClick={onLater} disabled={busy}>
      Do this later
    </Button>
  ) : null;

  return (
    <div className="space-y-5">
      <Stepper current={step} disabled={busy} onPick={go} />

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
            {title}
          </h2>
          <p className="text-sm leading-relaxed text-[hsl(var(--muted-foreground))]">
            {step === IMPORT_STEP && importBody ? importBody : current?.body}
          </p>
        </div>

        {/* The real action comes before the drawing, so a phone shows it
            without scrolling. */}
        {step === 0 ? (
          <div className="flex flex-col gap-2 sm:flex-row-reverse">
            <Button asChild size="lg" className="sm:flex-1">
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
            {later}
          </div>
        ) : null}

        {current?.art}

        {step === IMPORT_STEP ? (
          <div className="space-y-3">
            {requestedAt !== null && !anyDone ? (
              <p className="rounded-xl bg-[hsl(var(--muted))] px-3 py-2.5 text-sm">
                You created your export {timeAgo(requestedAt)}. Look for an
                email from Google:{" "}
                <em>“Your Google data is ready to download”</em>.
              </p>
            ) : null}
            <DropZone
              busy={busy}
              compact={anyDone}
              touch={touch}
              onFiles={(f) => void onFiles(f)}
            />
            <div className="grid gap-2 sm:grid-cols-2" aria-live="polite">
              <SlotCard
                label="Subscriptions"
                unit="channels"
                slot={slots.subscriptions}
                saved={saved.subscriptions}
                added={added.subscriptions}
                existing={countsQuery.data?.channels ?? 0}
                icon={PeopleIcon}
              />
              <SlotCard
                label="Watch history"
                unit="videos"
                slot={slots.history}
                saved={saved.history}
                added={added.history}
                existing={countsQuery.data?.videos ?? 0}
                icon={ClockIcon}
              />
            </div>
            {notices.length > 0 ? (
              <ul
                aria-live="polite"
                className="space-y-1 rounded-xl border border-[hsl(var(--border))] px-3 py-2.5 text-sm text-[hsl(var(--muted-foreground))]"
              >
                {notices.map((n) => (
                  <li key={n}>{n}</li>
                ))}
              </ul>
            ) : null}
            {anyDone && !busy ? (
              <output className="block rounded-xl border border-[hsl(var(--primary)_/_0.4)] bg-[hsl(var(--primary)_/_0.08)] px-3 py-2.5 text-sm font-medium motion-safe:animate-[ot-toast-in_0.3s_ease]">
                {allDone && added.history + added.subscriptions === 0
                  ? "Everything in these files was already in your account: nothing was added twice."
                  : allDone
                    ? "Your YouTube just moved in. Subscriptions fill your feed, and recommendations now learn from what you watched."
                    : `Nice start. Your ${KIND_LABEL[missing]} ${missing === "history" ? "is" : "are"} still missing: add the ${missing === "history" ? "watch-history" : "subscriptions"} file or another Takeout .zip, now or later from Settings.`}
              </output>
            ) : null}
            <p className="text-xs text-[hsl(var(--muted-foreground))]">
              Your file is opened in this browser. Only the watch-history and
              subscription records are sent, and only to this OwnTube server.
            </p>
            {wanted ? (
              <p className="text-sm text-[hsl(var(--muted-foreground))]">
                Need to create an export first?{" "}
                <button
                  type="button"
                  className="font-medium text-[hsl(var(--primary))] underline-offset-4 hover:underline"
                  onClick={() => go(0)}
                >
                  Start at step 1
                </button>
              </p>
            ) : null}
          </div>
        ) : null}
      </div>

      {step > 0 && step < IMPORT_STEP ? (
        <div className="flex items-center gap-2">
          <Button type="button" variant="ghost" onClick={() => go(step - 1)}>
            Back
          </Button>
          <Button type="button" className="flex-1" onClick={onNext}>
            {current?.next ?? "Next"}
          </Button>
        </div>
      ) : null}
      {step < IMPORT_STEP ? (
        <p className="text-center text-sm text-[hsl(var(--muted-foreground))]">
          {step === 0 ? (
            <>
              <button
                type="button"
                className="font-medium text-[hsl(var(--primary))] underline-offset-4 hover:underline"
                onClick={onNext}
              >
                {current?.next}
              </button>
              {" · "}
            </>
          ) : null}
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
