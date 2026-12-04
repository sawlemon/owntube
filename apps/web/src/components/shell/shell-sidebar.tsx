"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { useSettingsPatch } from "@/components/settings/use-settings-patch";
import { BrandLogo } from "@/components/shell/brand-logo";
import { activeForPath, navItemByKey } from "@/components/shell/nav-config";
import { usePrimaryNavItems } from "@/components/shell/shell-bottom-nav";
import { SidebarFollowing } from "@/components/shell/sidebar-subscriptions";
import { useScrollFade } from "@/hooks/use-scroll-fade";
import {
  DEFAULT_SIDEBAR_NAV,
  resolveSidebarEntries,
  sidebarSlots,
} from "@/lib/sidebar-nav";
import { cn } from "@/lib/utils";

const SHELL_SIDEBAR_WIDTH_PX = 228;

/** The menu icon: the topbar's toggle and the drawer's close button. */
export function MenuIcon() {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      aria-hidden
    >
      <title>Menu</title>
      <line x1="3" y1="6" x2="21" y2="6" />
      <line x1="3" y1="12" x2="21" y2="12" />
      <line x1="3" y1="18" x2="21" y2="18" />
    </svg>
  );
}

/** The guide's links: the inline sidebar and the drawer show the same list. */
function SidebarNavList({ isLoggedIn }: { isLoggedIn: boolean }) {
  const pathname = usePathname();
  const scrollRef = useRef<HTMLDivElement>(null);
  useScrollFade(scrollRef);
  const { settings, save } = useSettingsPatch({ enabled: isLoggedIn });
  const sidebarNav = settings?.sidebarNav ?? DEFAULT_SIDEBAR_NAV;
  const slots = sidebarSlots(resolveSidebarEntries(sidebarNav.items), {
    signedIn: isLoggedIn,
  });

  return (
    <div
      ref={scrollRef}
      className="ot-scroll-fade ot-hide-scrollbar flex min-h-0 flex-1 flex-col overflow-y-auto overflow-x-hidden px-2.5 pb-4 pt-3"
    >
      <nav className="flex flex-col gap-0.5" aria-label="Main">
        {slots.map((slot, i) => {
          if (slot.kind === "divider") {
            return (
              <div
                // biome-ignore lint/suspicious/noArrayIndexKey: separators have no identity; their position is the key.
                key={`divider-${i}`}
                className="mx-2.5 my-3 h-px shrink-0 bg-[hsl(var(--border))]"
              />
            );
          }
          if (slot.kind === "following") {
            return (
              <SidebarFollowing
                key="following"
                collapsed={sidebarNav.followingCollapsed}
                onToggle={() =>
                  void save({
                    sidebarNav: {
                      ...sidebarNav,
                      followingCollapsed: !sidebarNav.followingCollapsed,
                    },
                  })
                }
              />
            );
          }
          const n = navItemByKey(slot.key);
          if (!n) return null;
          const active = activeForPath(pathname, n.href, n.key);
          return (
            <Link
              key={n.key}
              href={n.href}
              aria-current={active ? "page" : undefined}
              className={cn(
                "ot-shell-nav-link",
                active && "ot-shell-nav-link--active",
              )}
            >
              <span className="inline-flex h-5 w-5 shrink-0 [&_svg]:h-full [&_svg]:w-full">
                {active ? (n.iconActive ?? n.icon) : n.icon}
              </span>
              <span className="ot-shell-nav-label">{n.label}</span>
            </Link>
          );
        })}
      </nav>
    </div>
  );
}

type ShellSidebarProps = {
  open: boolean;
  /** Off on pages that, like YouTube's watch page, only use the drawer. */
  enabled: boolean;
  isLoggedIn: boolean;
};

/**
 * The full guide, inline beside the content under the topbar, as on YouTube:
 * only from 1313px (YouTube's breakpoint) — narrower screens get the rail and
 * the drawer. Its open state is the remembered desktop choice.
 */
export function ShellSidebar({ open, enabled, isLoggedIn }: ShellSidebarProps) {
  const shown = open && enabled;
  return (
    <aside
      aria-hidden={!shown}
      style={{ width: shown ? SHELL_SIDEBAR_WIDTH_PX : 0 }}
      className={cn(
        "ot-shell-sidebar hidden h-full shrink-0 flex-col overflow-hidden bg-[hsl(var(--sidebar))] transition-[width] duration-200 ease-out",
        enabled && "min-[1313px]:flex",
      )}
    >
      <div
        className="flex h-full min-h-0 flex-col"
        style={{ width: SHELL_SIDEBAR_WIDTH_PX }}
      >
        <SidebarNavList isLoggedIn={isLoggedIn} />
      </div>
    </aside>
  );
}

type ShellRailProps = {
  /** The inline guide's state: an open guide replaces the rail from 1313px. */
  sidebarOpen: boolean;
};

/**
 * YouTube's mini guide: a 72px rail of the primary destinations, icon over
 * label, from 792px. From 1313px it stands in for the guide when that is
 * closed. Not on the watch page (the shell leaves it out there).
 */
export function ShellRail({ sidebarOpen }: ShellRailProps) {
  const pathname = usePathname();
  const items = usePrimaryNavItems();
  return (
    <nav
      aria-label="Primary"
      className={cn(
        "ot-shell-rail ot-hide-scrollbar hidden h-full w-[72px] shrink-0 flex-col items-stretch gap-0.5 overflow-y-auto px-0.5 pt-1 min-[792px]:flex",
        sidebarOpen && "min-[1313px]:hidden",
      )}
    >
      {items.map((n) => {
        const active = activeForPath(pathname, n.href, n.key);
        return (
          <Link
            key={n.key}
            href={n.href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "ot-shell-rail-link flex flex-col items-center justify-center gap-1.5 rounded-[var(--radius-shell)] pb-3.5 pt-4 hover:bg-[hsl(var(--accent))] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--ring))]",
              active
                ? "font-semibold text-[hsl(var(--foreground))]"
                : "text-[hsl(var(--foreground))]",
            )}
          >
            <span className="inline-flex h-6 w-6 shrink-0 [&_svg]:h-full [&_svg]:w-full">
              {active ? (n.iconActive ?? n.icon) : n.icon}
            </span>
            <span className="w-full truncate text-center text-[10px] leading-tight tracking-[-0.02em]">
              {n.label}
            </span>
          </Link>
        );
      })}
    </nav>
  );
}

type ShellDrawerProps = {
  open: boolean;
  onClose: () => void;
  isLoggedIn: boolean;
};

/**
 * The guide as an overlay with a scrim, as YouTube opens it from the menu
 * button below 1313px and on the watch page. Closes on a link, the scrim or
 * Escape; its header repeats the topbar's menu button and logo in place.
 */
export function ShellDrawer({ open, onClose, isLoggedIn }: ShellDrawerProps) {
  const pathname = usePathname();
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  // A followed link has done its job: close on the next page.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs on navigation only.
  useEffect(() => {
    closeRef.current();
  }, [pathname]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <div
      className={cn(
        "ot-shell-drawer fixed inset-0 z-50 hidden sm:block",
        open ? "visible" : "pointer-events-none invisible",
      )}
      aria-hidden={!open}
    >
      <button
        type="button"
        tabIndex={-1}
        aria-label="Close menu"
        className={cn(
          "absolute inset-0 h-full w-full cursor-default bg-black/50 transition-opacity duration-200",
          open ? "opacity-100" : "opacity-0",
        )}
        onClick={onClose}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Menu"
        style={{ width: SHELL_SIDEBAR_WIDTH_PX }}
        className={cn(
          "ot-shell-sidebar absolute inset-y-0 left-0 flex flex-col bg-[hsl(var(--sidebar))] shadow-2xl transition-transform duration-200 ease-out",
          open ? "translate-x-0" : "-translate-x-full",
        )}
      >
        <div className="ot-shell-sidebar-header flex min-w-0 shrink-0 items-center gap-2 px-3 pb-2 pt-[calc(0.5rem_+_env(safe-area-inset-top))] md:px-4">
          <button
            type="button"
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[var(--radius-shell)] text-[hsl(var(--muted-foreground))] hover:bg-[hsl(var(--accent))] hover:text-[hsl(var(--foreground))] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--ring))]"
            aria-label="Close menu"
            onClick={onClose}
          >
            <MenuIcon />
          </button>
          <BrandLogo compact tile className="min-w-0 shrink" />
        </div>
        {open ? <SidebarNavList isLoggedIn={isLoggedIn} /> : null}
      </div>
    </div>
  );
}
