import { z } from "zod";
import {
  DEFAULT_SPONSORBLOCK_CATEGORIES,
  isSponsorBlockInfoCategory,
  normalizeSponsorBlockCategories,
  SPONSORBLOCK_ALL_CATEGORIES,
  type SponsorBlockCategory,
  type SponsorBlockMode,
  type SponsorBlockModes,
  sponsorBlockCategorySchema,
  sponsorBlockModesSchema,
} from "@/lib/sponsorblock";

export const sponsorBlockPrefsSchema = z.object({
  enabled: z.boolean().default(true),
  autoSkip: z.boolean().default(true),
  categories: z
    .array(sponsorBlockCategorySchema)
    .default(DEFAULT_SPONSORBLOCK_CATEGORIES),
  modes: sponsorBlockModesSchema.optional(),
});

export type SponsorBlockPrefs = z.infer<typeof sponsorBlockPrefsSchema>;

const STORAGE_KEY = "owntube:sponsorBlockPrefs";

const defaultPrefs: SponsorBlockPrefs = sponsorBlockPrefsSchema.parse({});

export function readSponsorBlockPrefs(): SponsorBlockPrefs {
  if (typeof window === "undefined") return defaultPrefs;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaultPrefs;
    const json = JSON.parse(raw) as unknown;
    const parsed = sponsorBlockPrefsSchema.safeParse(json);
    if (!parsed.success) return defaultPrefs;
    return {
      ...parsed.data,
      categories: normalizeSponsorBlockCategories(parsed.data.categories),
    };
  } catch {
    return defaultPrefs;
  }
}

export function writeSponsorBlockPrefs(prefs: SponsorBlockPrefs): void {
  if (typeof window === "undefined") return;
  try {
    const safe = sponsorBlockPrefsSchema.parse({
      enabled: prefs.enabled,
      autoSkip: prefs.autoSkip,
      modes: prefs.modes,
      categories: normalizeSponsorBlockCategories(prefs.categories),
    });
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(safe));
  } catch {
    /* quota / private mode */
  }
}

export function sponsorBlockPrefsFromAppSettings(settings: {
  sponsorBlockEnabled?: boolean;
  sponsorBlockAutoSkip?: boolean;
  sponsorBlockCategories?: SponsorBlockCategory[];
  sponsorBlockModes?: SponsorBlockModes;
}): SponsorBlockPrefs {
  return sponsorBlockPrefsSchema.parse({
    enabled: settings.sponsorBlockEnabled ?? true,
    autoSkip: settings.sponsorBlockAutoSkip ?? true,
    modes: settings.sponsorBlockModes,
    categories: normalizeSponsorBlockCategories(
      settings.sponsorBlockCategories,
    ),
  });
}

export function sponsorBlockModeFor(
  prefs: SponsorBlockPrefs,
  category: SponsorBlockCategory,
): SponsorBlockMode {
  const mode =
    prefs.modes?.[category] ??
    (prefs.categories.includes(category)
      ? prefs.autoSkip
        ? "auto"
        : "mark"
      : "off");
  return mode !== "off" && isSponsorBlockInfoCategory(category) ? "mark" : mode;
}

export function enabledSponsorBlockCategories(
  prefs: SponsorBlockPrefs,
): SponsorBlockCategory[] {
  return SPONSORBLOCK_ALL_CATEGORIES.filter(
    (category) => sponsorBlockModeFor(prefs, category) !== "off",
  );
}
