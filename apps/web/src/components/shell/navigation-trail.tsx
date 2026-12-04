"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { useEffect } from "react";
import { notePath } from "@/lib/play-source";

/**
 * Notes every app path (with its query) for play sessions' "where was this
 * started from" (lib/play-source.ts). Watch → watch keeps the path and changes
 * the query, hence the search params.
 */
export function NavigationTrail() {
  const pathname = usePathname();
  const search = useSearchParams().toString();
  useEffect(() => {
    notePath(search ? `${pathname}?${search}` : pathname);
  }, [pathname, search]);
  return null;
}
