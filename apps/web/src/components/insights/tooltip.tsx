"use client";

import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

/** What the tooltip says: a heading, then rows of exact figures. */
export type TipContent = {
  title: string;
  rows?: { label: string; value: string; colour?: string }[];
  note?: string;
};

type Anchor = Element;

type TipApi = {
  /** Show `content` above `anchor`; `key` names what is shown. */
  show: (anchor: Anchor, key: string, content: TipContent) => void;
  hide: () => void;
  /** Mouse hover and touch tap props for one element. */
  bind: (key: string, content: TipContent) => TipBinding;
};

type TipBinding = {
  "data-tip-key": string;
  onPointerDown: (e: React.PointerEvent<Element>) => void;
  onPointerEnter: (e: React.PointerEvent<Element>) => void;
  onPointerLeave: (e: React.PointerEvent<Element>) => void;
  onClick: (e: React.MouseEvent<Element>) => void;
  onFocus: (e: React.FocusEvent<Element>) => void;
  onBlur: (e: React.FocusEvent<Element>) => void;
};

const TipContext = createContext<TipApi | null>(null);

/** The shared tooltip. Outside a provider it does nothing. */
export function useTip(): TipApi {
  const api = useContext(TipContext);
  return api ?? NO_TIP;
}

const NO_TIP: TipApi = {
  show: () => {},
  hide: () => {},
  bind: (key) => ({
    "data-tip-key": key,
    onPointerDown: () => {},
    onPointerEnter: () => {},
    onPointerLeave: () => {},
    onClick: () => {},
    onFocus: () => {},
    onBlur: () => {},
  }),
};

const GAP = 8;
const MARGIN = 8;

/**
 * One tooltip for the whole page. A mouse hovers to open and leaves to close; a
 * finger taps to open and taps anywhere else (or presses Escape) to close.
 * Elements opt in with `bind(key, content)`; charts that read the pointer
 * themselves call `show` and `hide`.
 */
export function TooltipProvider({ children }: { children: ReactNode }) {
  const [tip, setTip] = useState<{
    key: string;
    content: TipContent;
    anchor: Anchor;
  } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const current = useRef<string | null>(null);
  const pointerType = useRef("mouse");

  const show = useCallback(
    (anchor: Anchor, key: string, content: TipContent) => {
      current.current = key;
      // Moving over the same thing again changes nothing.
      setTip((prev) =>
        prev && prev.key === key && prev.anchor === anchor
          ? prev
          : { key, content, anchor },
      );
    },
    [],
  );
  const hide = useCallback(() => {
    current.current = null;
    setTip(null);
  }, []);

  const bind = useCallback(
    (key: string, content: TipContent): TipBinding => ({
      "data-tip-key": key,
      onPointerDown: (e) => {
        pointerType.current = e.pointerType;
      },
      onPointerEnter: (e) => {
        if (e.pointerType === "mouse") show(e.currentTarget, key, content);
      },
      onPointerLeave: (e) => {
        if (e.pointerType === "mouse" && current.current === key) hide();
      },
      onClick: (e) => {
        // A mouse already showed it on hover; a tap toggles.
        if (pointerType.current === "mouse") return;
        if (current.current === key) hide();
        else show(e.currentTarget, key, content);
      },
      onFocus: (e) => show(e.currentTarget, key, content),
      onBlur: () => {
        if (current.current === key) hide();
      },
    }),
    [show, hide],
  );

  const api = useMemo(() => ({ show, hide, bind }), [show, hide, bind]);

  // Close on a tap or click elsewhere, on Escape, and when the page moves.
  useEffect(() => {
    if (!tip) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target;
      if (
        t instanceof Element &&
        t.closest("[data-tip-key],[data-tip-chart],[data-tip-box]")
      ) {
        return;
      }
      hide();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") hide();
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    window.addEventListener("scroll", hide, true);
    window.addEventListener("resize", hide);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", hide, true);
      window.removeEventListener("resize", hide);
    };
  }, [tip, hide]);

  // Mark what the tooltip is about.
  useEffect(() => {
    const el = tip?.anchor;
    if (!(el instanceof HTMLElement || el instanceof SVGElement)) return;
    el.setAttribute("data-tip-active", "true");
    return () => el.removeAttribute("data-tip-active");
  }, [tip]);

  // Sit above the anchor, kept inside the viewport; below it when there is no room.
  useLayoutEffect(() => {
    const el = box.current;
    if (!tip || !el) return;
    const a = tip.anchor.getBoundingClientRect();
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const vw = document.documentElement.clientWidth;
    const left = Math.max(
      MARGIN,
      Math.min(a.left + a.width / 2 - w / 2, vw - w - MARGIN),
    );
    const above = a.top - h - GAP;
    el.style.left = `${left}px`;
    el.style.top = `${above >= MARGIN ? above : a.bottom + GAP}px`;
    el.style.visibility = "visible";
  }, [tip]);

  return (
    <TipContext.Provider value={api}>
      {children}
      {tip ? (
        <div
          ref={box}
          role="tooltip"
          data-tip-box=""
          style={{ visibility: "hidden" }}
          className="pointer-events-none fixed top-0 left-0 z-50 max-w-[16rem] rounded-[var(--radius)] border border-[hsl(var(--border))] bg-[hsl(var(--card))] px-3 py-2 text-xs text-[hsl(var(--card-foreground))] shadow-lg"
        >
          <p className="font-semibold">{tip.content.title}</p>
          {tip.content.rows?.length ? (
            <dl className="mt-1 space-y-0.5">
              {tip.content.rows.map((r) => (
                <div
                  key={r.label}
                  className="flex items-center justify-between gap-4"
                >
                  <dt className="flex items-center gap-1.5 text-[hsl(var(--muted-foreground))]">
                    {r.colour ? (
                      <span
                        aria-hidden="true"
                        className="inline-block h-2 w-2 shrink-0 rounded-full"
                        style={{ backgroundColor: r.colour }}
                      />
                    ) : null}
                    {r.label}
                  </dt>
                  <dd className="font-medium tabular-nums">{r.value}</dd>
                </div>
              ))}
            </dl>
          ) : null}
          {tip.content.note ? (
            <p className="mt-1 text-[hsl(var(--muted-foreground))]">
              {tip.content.note}
            </p>
          ) : null}
        </div>
      ) : null}
    </TipContext.Provider>
  );
}
