"use client";

import { usePathname, useRouter } from "next/navigation";
import type { ReactNode } from "react";
import { useEffect, useState } from "react";
import { flushSync } from "react-dom";
import { HomeModeSwitch } from "@/components/home/home-mode-switch";
import { BrandLogo } from "@/components/shell/brand-logo";
import { MenuIcon } from "@/components/shell/shell-sidebar";
import { TopbarBackButton } from "@/components/shell/topbar-back-button";
import { TopbarSearch } from "@/components/shell/topbar-search";
import { cn } from "@/lib/utils";

/** The pages the Home mode shapes: Home and Recommended. */
export function isHomeFeedPath(pathname: string): boolean {
  return pathname === "/" || pathname === "/recommended";
}

type ShellTopbarProps = {
  onOpenMenu: () => void;
  onLogoClick?: () => void;
  topbarRight: ReactNode;
  hiddenOnMobile?: boolean;
};

const iconButton =
  "inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-[hsl(var(--foreground))] hover:bg-[hsl(var(--accent))] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--ring))]";

/**
 * The topbar spans the window, as on YouTube: menu button and logo, search,
 * account. On phones (below 640px) search is an icon that turns the bar into
 * a full-width search field, and the results page keeps that field open.
 */
export function ShellTopbar({
  onOpenMenu,
  onLogoClick,
  topbarRight,
  hiddenOnMobile = false,
}: ShellTopbarProps) {
  const pathname = usePathname();
  const router = useRouter();
  const [searchOpen, setSearchOpen] = useState(false);
  const onSearchPage = pathname === "/search";
  const onHomeFeed = isHomeFeedPath(pathname);
  const phoneSearch = searchOpen || onSearchPage;

  // biome-ignore lint/correctness/useExhaustiveDependencies: closes on navigation only.
  useEffect(() => {
    setSearchOpen(false);
  }, [pathname]);

  const openSearch = () => {
    // Show the field and focus it within the tap, or iOS won't raise the keyboard.
    flushSync(() => setSearchOpen(true));
    document.getElementById("ot-topbar-search")?.focus();
  };

  const closeSearch = () => {
    if (onSearchPage) router.back();
    else setSearchOpen(false);
  };

  return (
    <header
      className={cn(
        "ot-shell-topbar sticky top-0 z-30 flex shrink-0 items-center gap-2 bg-[hsl(var(--background)_/_0.88)] px-3 pb-2 pt-[calc(0.5rem_+_env(safe-area-inset-top))] backdrop-blur-xl backdrop-saturate-150 md:gap-3 md:px-4 dark:bg-[hsl(var(--background)_/_0.78)]",
        hiddenOnMobile && "hidden sm:flex",
      )}
    >
      {phoneSearch ? (
        <button
          type="button"
          className={cn(iconButton, "sm:hidden")}
          aria-label="Close search"
          onClick={closeSearch}
        >
          <svg
            width="22"
            height="22"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden
          >
            <title>Back</title>
            <path d="M19 12H5M12 19l-7-7 7-7" />
          </svg>
        </button>
      ) : null}

      <div
        className={cn(
          "flex shrink-0 items-center gap-2",
          phoneSearch && "max-sm:hidden",
        )}
      >
        <TopbarBackButton />
        <button
          type="button"
          className="hidden h-9 w-9 shrink-0 items-center justify-center rounded-[var(--radius-shell)] text-[hsl(var(--muted-foreground))] hover:bg-[hsl(var(--accent))] hover:text-[hsl(var(--foreground))] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--ring))] sm:inline-flex"
          aria-label="Toggle menu"
          onClick={onOpenMenu}
        >
          <MenuIcon />
        </button>
        <div className="block">
          <BrandLogo compact tile onNavigate={onLogoClick} />
        </div>
      </div>

      <div
        className={cn(
          "min-w-0 flex-1 justify-center sm:px-1 md:px-3",
          phoneSearch ? "flex" : "hidden sm:flex",
        )}
      >
        <TopbarSearch />
      </div>

      {/* Beside the search bar on the feeds it shapes; narrower screens get
          it at the top of the page instead (HomeModeBar). */}
      {onHomeFeed ? <HomeModeSwitch className="hidden md:inline-flex" /> : null}

      {phoneSearch ? null : (
        <div className="flex flex-1 justify-end sm:hidden">
          <button
            type="button"
            className={iconButton}
            aria-label="Search"
            onClick={openSearch}
          >
            <svg
              width="22"
              height="22"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              aria-hidden
            >
              <title>Search</title>
              <circle cx="11" cy="11" r="8" />
              <line x1="21" y1="21" x2="16.65" y2="16.65" />
            </svg>
          </button>
        </div>
      )}

      <div className="hidden shrink-0 items-center justify-end gap-1 sm:flex">
        {topbarRight}
      </div>
    </header>
  );
}
