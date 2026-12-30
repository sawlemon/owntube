// @vitest-environment jsdom
import React from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WatchChaptersSection } from "@/components/watch/watch-chapters-section";
import { useScrubFramePreview } from "@/hooks/use-scrub-frame-preview";
import { PLAYER_SEEK_EVENT } from "@/lib/player-seek-event";

vi.hoisted(() => {
  (
    globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
});

const VIDEO_ID = "SyntheticA1";
function streamFor(caseName: string): string {
  return `/media/v/${VIDEO_ID}/master.m3u8?exp=1&sig=s&maxHeight=360&family=avc&audit=${caseName}`;
}
const STORYBOARD = {
  templateUrl:
    "https://i.ytimg.com/sb/SyntheticA1/storyboard3_L2/M$M.jpg?sig=s",
  thumbWidth: 160,
  thumbHeight: 90,
  count: 3,
  intervalMs: 5000,
  columns: 5,
  rows: 5,
  storyboardCount: 1,
};

let host: HTMLDivElement | null = null;
let root: Root | null = null;
let createdMedia: HTMLElement[] = [];
let drawCount = 0;
let primeScrubFrames: (() => void) | undefined;

function TimelineScrubHarness({
  videoId,
  streamSrc,
  durationSeconds,
}: {
  videoId: string;
  streamSrc: string;
  durationSeconds: number;
}) {
  const { primeFrames } = useScrubFramePreview({
    videoId,
    durationSeconds,
    scrubPreviewStreamSrc: streamSrc,
  });
  React.useEffect(() => {
    primeScrubFrames = primeFrames;
    return () => {
      primeScrubFrames = undefined;
    };
  }, [primeFrames]);
  return null;
}

async function mount(node: React.ReactNode): Promise<HTMLDivElement> {
  const container = document.createElement("div");
  document.body.appendChild(container);
  host = container;
  root = createRoot(container);
  await React.act(async () => {
    root?.render(node);
  });
  return container;
}

async function flush(ms = 0) {
  await React.act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
}

beforeEach(() => {
  createdMedia = [];
  drawCount = 0;
  primeScrubFrames = undefined;
  window.history.replaceState(null, "", "/");

  const originalCreateElement = document.createElement.bind(document);
  vi.spyOn(document, "createElement").mockImplementation(((
    tagName: string,
    options?: ElementCreationOptions,
  ) => {
    const element = originalCreateElement(tagName, options);
    const tag = String(tagName).toLowerCase();
    if (tag === "video" || tag === "audio") {
      createdMedia.push(element as HTMLElement);
    }
    return element;
  }) as typeof document.createElement);
  vi.spyOn(window.HTMLMediaElement.prototype, "load").mockImplementation(
    () => {},
  );
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
    () =>
      ({
        drawImage: () => {
          drawCount += 1;
        },
      }) as unknown as CanvasRenderingContext2D,
  );
  vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockImplementation(
    () => `data:image/jpeg;base64,FRAME-${drawCount}`,
  );
});

afterEach(async () => {
  for (const media of createdMedia) {
    media.dispatchEvent(new Event("error"));
  }
  await Promise.resolve();
  if (root) {
    await React.act(async () => root?.unmount());
  }
  root = null;
  host?.remove();
  host = null;
  vi.restoreAllMocks();
});

describe("WatchChaptersSection", () => {
  it.each([
    ["no chapters", []],
    ["one chapter", [{ startSeconds: 0, title: "Only chapter" }]],
  ])("renders nothing and starts no media with %s", async (label, chapters) => {
    const container = await mount(
      React.createElement(WatchChaptersSection, {
        videoId: VIDEO_ID,
        chapters,
        durationSeconds: 120,
        scrubPreviewStreamSrc: streamFor(label),
      }),
    );
    expect(container.innerHTML).toBe("");
    expect(createdMedia).toHaveLength(0);
  });

  it("keeps the default-open chapter list and timestamp links without starting a preview stream", async () => {
    const chapters = [
      { startSeconds: 0, title: "Intro" },
      { startSeconds: 30, title: "Middle" },
      { startSeconds: 90, title: "End" },
    ];
    const container = await mount(
      React.createElement(WatchChaptersSection, {
        videoId: VIDEO_ID,
        chapters,
        durationSeconds: 120,
        scrubPreviewStreamSrc: streamFor("default-open"),
      }),
    );

    expect(createdMedia).toHaveLength(0);
    const details = container.querySelector("details");
    expect(details?.open).toBe(true);
    const links = [...container.querySelectorAll("a")];
    expect(links.map((link) => link.getAttribute("href"))).toEqual([
      `/watch?v=${VIDEO_ID}&t=0`,
      `/watch?v=${VIDEO_ID}&t=30`,
      `/watch?v=${VIDEO_ID}&t=90`,
    ]);
    expect(container.textContent).toContain("0:00");
    expect(container.textContent).toContain("0:30");
    expect(container.textContent).toContain("1:30");

    const thumbnails = [...container.querySelectorAll("img")];
    expect(thumbnails.map((img) => img.getAttribute("src"))).toEqual([
      `/media/img/yti/vi/${VIDEO_ID}/0.jpg`,
      `/media/img/yti/vi/${VIDEO_ID}/1.jpg`,
      `/media/img/yti/vi/${VIDEO_ID}/2.jpg`,
    ]);

    let seekDetail: unknown;
    const onSeek = (event: Event) => {
      const custom = event as CustomEvent;
      seekDetail = custom.detail;
      custom.preventDefault();
    };
    window.addEventListener(PLAYER_SEEK_EVENT, onSeek);
    try {
      links[1]?.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 }),
      );
    } finally {
      window.removeEventListener(PLAYER_SEEK_EVENT, onSeek);
    }
    expect(seekDetail).toEqual({ videoId: VIDEO_ID, seconds: 30 });
    expect(window.location.search).toBe("?t=30");
  });

  it("uses storyboard images for chapter thumbnails when supplied, with no preview stream", async () => {
    const container = await mount(
      React.createElement(WatchChaptersSection, {
        videoId: VIDEO_ID,
        chapters: [
          { startSeconds: 0, title: "Start" },
          { startSeconds: 5, title: "Next" },
        ],
        durationSeconds: 12,
        storyboard: STORYBOARD,
        scrubPreviewStreamSrc: streamFor("storyboard"),
      }),
    );

    expect(createdMedia).toHaveLength(0);
    const links = [...container.querySelectorAll("a")];
    const firstThumb = links[0]?.querySelector("div[aria-hidden]");
    const secondThumb = links[1]?.querySelector("div[aria-hidden]");
    expect(firstThumb?.getAttribute("style")).toContain(
      "/media/img/yti/sb/SyntheticA1/storyboard3_L2/M0.jpg?sig=s",
    );
    expect(firstThumb?.getAttribute("style")).toContain(
      "background-size: 800px 450px",
    );
    expect(secondThumb?.getAttribute("style")).toContain(
      "background-position: -160px 0px",
    );
    expect(container.querySelectorAll("img")).toHaveLength(0);
  });

  it("shows cached frames from deliberate timeline scrubbing, without starting another capture", async () => {
    const videoId = "SyntheticA2";
    const stream = "/media/v/SyntheticA2/master.m3u8?exp=1&sig=s&case=scrub";
    const chapters = [
      { startSeconds: 0, title: "First" },
      { startSeconds: 5, title: "Second" },
      { startSeconds: 10, title: "Third" },
    ];
    const container = await mount(
      React.createElement(
        React.Fragment,
        null,
        React.createElement(TimelineScrubHarness, {
          videoId,
          streamSrc: stream,
          durationSeconds: 12,
        }),
        React.createElement(WatchChaptersSection, {
          videoId,
          chapters,
          durationSeconds: 12,
          scrubPreviewStreamSrc: stream,
        }),
      ),
    );

    const initialThumbs = [...container.querySelectorAll("img")];
    expect(initialThumbs[0]?.getAttribute("src")).toBe(
      `/media/img/yti/vi/${videoId}/0.jpg`,
    );
    expect(createdMedia).toHaveLength(0);

    await React.act(async () => {
      primeScrubFrames?.();
    });
    expect(createdMedia).toHaveLength(1);
    const captureVideo = createdMedia[0] as HTMLVideoElement;
    Object.defineProperty(captureVideo, "videoWidth", {
      value: 640,
      configurable: true,
    });
    Object.defineProperty(captureVideo, "videoHeight", {
      value: 360,
      configurable: true,
    });
    let seekTime = 0;
    Object.defineProperty(captureVideo, "currentTime", {
      configurable: true,
      get: () => seekTime,
      set: (value: number) => {
        seekTime = value;
        queueMicrotask(() => captureVideo.dispatchEvent(new Event("seeked")));
      },
    });
    await React.act(async () => {
      captureVideo.dispatchEvent(new Event("loadedmetadata"));
    });
    await flush(10);

    expect(createdMedia).toHaveLength(1);
    const thumbs = [...container.querySelectorAll("img")];
    expect(thumbs.map((img) => img.getAttribute("src"))).toEqual([
      "data:image/jpeg;base64,FRAME-1",
      "data:image/jpeg;base64,FRAME-2",
      "data:image/jpeg;base64,FRAME-3",
    ]);
  });
});
