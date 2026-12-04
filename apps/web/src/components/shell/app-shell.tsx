"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { useCallback, useEffect, useState } from "react";
import { PlayerHost } from "@/components/player/player-host";
import { ShellBottomNav } from "@/components/shell/shell-bottom-nav";
import { ShellSidebar } from "@/components/shell/shell-sidebar";
import { ShellTopbar } from "@/components/shell/shell-topbar";
import { isKidsPath } from "@/lib/kids-routes";
import { isMusicPath } from "@/lib/music-routes";
import { SIDEBAR_COOKIE } from "@/lib/sidebar-state";
import { cn } from "@/lib/utils";

type AppShellProps = {
  children: ReactNode;
  topbarRight: ReactNode;
  bottomNavAccount: ReactNode;
  isLoggedIn: boolean;
  /**
   * Inside the iOS app, which draws the tab bar, navigation bar and menus
   * natively: leave out the web's own (sidebar, top bar, bottom tab bar).
   */
  nativeApp?: boolean;
  /** Inside the Kids or Music app: no OwnTube chrome on any page. */
  standalone?: boolean;
  /** The desktop sidebar's saved state (SIDEBAR_COOKIE), read by the layout. */
  initialSidebarOpen?: boolean;
};

function isDesktop(): boolean {
  if (typeof window === "undefined") return false;
  return window.matchMedia("(min-width: 901px)").matches;
}

/** Remembers a desktop open/close; the sidebar is hidden below 901px anyway. */
function saveSidebarState(open: boolean): void {
  if (!isDesktop()) return;
  // biome-ignore lint/suspicious/noDocumentCookie: a plain cookie the server layout reads on the next request.
  document.cookie = `${SIDEBAR_COOKIE}=${open ? "open" : "closed"}; path=/; max-age=31536000; samesite=lax`;
}

export function AppShell({
  children,
  topbarRight,
  bottomNavAccount,
  isLoggedIn,
  nativeApp = false,
  standalone = false,
  initialSidebarOpen = true,
}: AppShellProps) {
  const pathname = usePathname();
  const isShortsRoute =
    pathname === "/shorts" || pathname.startsWith("/shorts?");
  // Kids and Music draw their own chrome (components/kids, components/music-app).
  const bare =
    nativeApp || standalone || isKidsPath(pathname) || isMusicPath(pathname);
  // Start from the saved desktop state (open when none) so the SSR HTML paints
  // at the final content width; opening or closing it after hydration would
  // snap the content column (and the watch player inside it) by ~228px. The
  // sidebar is display:none below 901px, so the effect closes it there.
  const [sidebarOpen, setSidebarOpen] = useState(initialSidebarOpen);
  const close = useCallback(() => {
    setSidebarOpen(false);
    saveSidebarState(false);
  }, []);
  const toggleSidebar = useCallback(() => {
    setSidebarOpen((open) => {
      saveSidebarState(!open);
      return !open;
    });
  }, []);

  useEffect(() => {
    if (!isDesktop()) setSidebarOpen(false);
  }, []);

  return (
    <div className="ot-app-shell flex h-[100dvh] w-full overflow-hidden bg-[hsl(var(--background))] text-[hsl(var(--foreground))]">
      {bare ? null : (
        <ShellSidebar
          open={sidebarOpen}
          onClose={close}
          isLoggedIn={isLoggedIn}
        />
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        {bare ? null : (
          <ShellTopbar
            sidebarOpen={sidebarOpen}
            onOpenMenu={toggleSidebar}
            topbarRight={topbarRight}
            hiddenOnMobile={isShortsRoute}
          />
        )}
        {/* Stable, relatively-positioned scroll container. PlayerHost lives
            inside it so the full-size player is position:absolute in content
            space — the browser scrolls it natively (no per-frame JS). */}
        <div
          className={cn(
            "relative min-h-0 flex-1",
            isShortsRoute
              ? "overflow-hidden"
              : "ot-app-scroll overflow-y-auto overflow-x-hidden",
          )}
        >
          {children}
          <PlayerHost />
        </div>
        {/* Shorts is a full-bleed, chrome-free experience on phones (the topbar
            is hidden too) — drop the bottom tab bar so the feed uses the whole
            height; the in-feed exit cross navigates back. */}
        {isShortsRoute || bare ? null : (
          <ShellBottomNav account={bottomNavAccount} />
        )}
      </div>
    </div>
  );
}
