import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ProgressBar } from "@/components/player/player-controls";
import { normalizeSponsorBlockSegments } from "@/lib/sponsorblock";
import { sponsorBlockPrefsFromAppSettings } from "@/lib/sponsorblock-prefs";

describe("SponsorBlock timeline", () => {
  it("renders category colors at their playback positions and emphasizes auto-skip", () => {
    const sponsorSegments = normalizeSponsorBlockSegments(
      [
        {
          UUID: "test-non-music",
          category: "music_offtopic",
          segment: [0, 20],
        },
        {
          UUID: "test-interaction",
          category: "interaction",
          segment: [40, 50],
        },
      ],
      { categories: ["music_offtopic", "interaction"] },
    );
    const markup = renderToStaticMarkup(
      createElement(ProgressBar, {
        current: 8,
        duration: 100,
        buffered: 50,
        chapters: [],
        sponsorSegments,
        sponsorBlockPrefs: sponsorBlockPrefsFromAppSettings({
          sponsorBlockModes: { music_offtopic: "auto", interaction: "mark" },
        }),
        onScrub: () => {},
        onScrubEnd: () => {},
      }),
    );
    expect(markup).toMatch(
      /z-\[1\] h-2[^>]+left:0%;width:20%;background-color:#ff9900/,
    );
    expect(markup).toMatch(
      /opacity-70[^>]+left:40%;width:10%;background-color:#d65cff/,
    );
  });
});
