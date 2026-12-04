"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { Suspense, useCallback, useState } from "react";
import { PlayerHost } from "@/components/player/player-host";
import { NavigationTrail } from "@/components/shell/navigation-trail";
import { ShellBottomNav } from "@/components/shell/shell-bottom-nav";
import {
  ShellDrawer,
  ShellRail,
  ShellSidebar,
} from "@/components/shell/shell-sidebar";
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

/** Where the guide sits inline (YouTube's breakpoint); narrower uses the drawer. */
const INLINE_GUIDE_QUERY = "(min-width: 1313px)";

/** Remembers the inline guide's open/close for the next request's first paint. */
function saveSidebarState(open: boolean): void {
  // biome-ignore lint/suspicious/noDocumentCookie: a plain cookie the server layout reads on the next request.
  document.cookie = `${SIDEBAR_COOKIE}=${open ? "open" : "closed"}; path=/; max-age=31536000; samesite=lax`;
}

/**
 * The OwnTube chrome, laid out as YouTube's at each width:
 *
 *   ≥1313px    topbar over guide (228px) | content; menu folds it to the rail
 *   792–1312   topbar over rail (72px) | content; menu opens the drawer
 *   640–791    topbar over content; menu opens the drawer
 *   <640       topbar, content, bottom tab bar (phones)
 *
 * The watch page has neither guide nor rail at any width; its menu button
 * opens the drawer, as on YouTube. Which of these shows is decided by CSS, so
 * the server render is already right and a resize or rotation never leaves a
 * stale state behind.
 */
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
  const isWatchRoute = pathname === "/watch";
  // Kids and Music draw their own chrome (components/kids, components/music-app).
  const bare =
    nativeApp || standalone || isKidsPath(pathname) || isMusicPath(pathname);
  // The saved state (open when none), so the SSR HTML paints at the final
  // content width.
  const [sidebarOpen, setSidebarOpen] = useState(initialSidebarOpen);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const closeDrawer = useCallback(() => setDrawerOpen(false), []);
  const onMenu = useCallback(() => {
    if (isWatchRoute || !window.matchMedia(INLINE_GUIDE_QUERY).matches) {
      setDrawerOpen((open) => !open);
      return;
    }
    setSidebarOpen((open) => {
      saveSidebarState(!open);
      return !open;
    });
  }, [isWatchRoute]);

  return (
    <div className="ot-app-shell flex h-[100dvh] w-full flex-col overflow-hidden bg-[hsl(var(--background))] text-[hsl(var(--foreground))]">
      <Suspense fallback={null}>
        <NavigationTrail />
      </Suspense>
      {bare ? null : (
        <ShellTopbar
          onOpenMenu={onMenu}
          topbarRight={topbarRight}
          hiddenOnMobile={isShortsRoute}
        />
      )}
      <div className="flex min-h-0 flex-1">
        {bare ? null : (
          <ShellSidebar
            open={sidebarOpen}
            enabled={!isWatchRoute}
            isLoggedIn={isLoggedIn}
          />
        )}
        {bare || isWatchRoute ? null : <ShellRail sidebarOpen={sidebarOpen} />}
        {/* Stable, relatively-positioned scroll container. PlayerHost lives
            inside it so the full-size player is position:absolute in content
            space — the browser scrolls it natively (no per-frame JS). */}
        <div
          className={cn(
            "relative min-h-0 min-w-0 flex-1",
            isShortsRoute
              ? "overflow-hidden"
              : "ot-app-scroll overflow-y-auto overflow-x-hidden",
          )}
        >
          {children}
          <PlayerHost />
        </div>
      </div>
      {/* Shorts is a full-bleed, chrome-free experience on phones (the topbar
          is hidden too) — drop the bottom tab bar so the feed uses the whole
          height; the in-feed exit cross navigates back. */}
      {isShortsRoute || bare ? null : (
        <ShellBottomNav account={bottomNavAccount} />
      )}
      {bare ? null : (
        <ShellDrawer
          open={drawerOpen}
          onClose={closeDrawer}
          isLoggedIn={isLoggedIn}
        />
      )}
    </div>
  );
}
