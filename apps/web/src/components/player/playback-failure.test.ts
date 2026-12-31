import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import {
  PlaybackFailure,
  ShortsPlaybackFailure,
} from "@/components/player/playback-failure";

const VIDEO_ID = "SyntheticA1";

describe("PlaybackFailure", () => {
  it("keeps the generic failure copy and hides the official link unless allowed", () => {
    const markup = renderToStaticMarkup(
      createElement(PlaybackFailure, {
        videoId: VIDEO_ID,
        at: 42,
        offerYouTubeLink: false,
      }),
    );

    expect(markup).toContain("OwnTube couldn&#x27;t load this stream.");
    expect(markup).toContain('href="/kids/watch?v=SyntheticA1&amp;t=42"');
    expect(markup).not.toContain("youtube.com");
    expect(markup).not.toContain("rate-limiting");
    expect(markup).not.toContain("refusing");
  });

  it("distinguishes refusal and rate limit, with a direct official link where allowed", () => {
    const blocked = renderToStaticMarkup(
      createElement(PlaybackFailure, {
        videoId: VIDEO_ID,
        at: 42,
        denial: "blocked",
        offerYouTubeLink: true,
      }),
    );
    expect(blocked).toContain(
      "YouTube is refusing OwnTube right now. Try again in a while.",
    );
    expect(blocked).toContain('href="/watch?v=SyntheticA1&amp;t=42"');
    expect(blocked).toContain(
      'href="https://www.youtube.com/watch?v=SyntheticA1&amp;t=42"',
    );
    expect(blocked).toContain("Watch on YouTube");

    const rateLimited = renderToStaticMarkup(
      createElement(PlaybackFailure, {
        videoId: VIDEO_ID,
        denial: "rate-limited",
        offerYouTubeLink: true,
      }),
    );
    expect(rateLimited).toContain(
      "YouTube is rate-limiting OwnTube right now. Try again in a while.",
    );
    expect(rateLimited).toContain(
      'href="https://www.youtube.com/watch?v=SyntheticA1"',
    );
    expect(rateLimited).not.toBe(blocked);

    const generic = renderToStaticMarkup(
      createElement(PlaybackFailure, {
        videoId: VIDEO_ID,
        denial: "unplayable",
        offerYouTubeLink: true,
      }),
    );
    expect(generic).toContain(
      "YouTube isn&#x27;t playing this video right now. Try again in a while.",
    );
    expect(generic).not.toContain("refusing");
    expect(generic).not.toContain("rate-limiting");
    expect(generic).toContain(
      'href="https://www.youtube.com/watch?v=SyntheticA1"',
    );
  });
});

describe("ShortsPlaybackFailure", () => {
  const onRetry = vi.fn();

  it("offers watch-page recovery and local retry, never the Kids player", () => {
    const markup = renderToStaticMarkup(
      createElement(ShortsPlaybackFailure, {
        videoId: VIDEO_ID,
        denial: "rate-limited",
        onRetry,
      }),
    );

    expect(markup).toContain("rate-limiting OwnTube");
    expect(markup).toContain("Try again");
    expect(markup).toContain("Open in watch page");
    expect(markup).toContain('href="/watch?v=SyntheticA1"');
    expect(markup).not.toContain("/kids/watch");
    expect(markup).not.toContain("youtube.com");
  });

  it("keeps the generic copy for unknown failures", () => {
    const markup = renderToStaticMarkup(
      createElement(ShortsPlaybackFailure, {
        videoId: VIDEO_ID,
        onRetry,
      }),
    );

    expect(markup).toContain("OwnTube couldn&#x27;t load this stream.");
    expect(markup).not.toContain("rate-limiting");
    expect(markup).not.toContain("refusing");
  });
});
