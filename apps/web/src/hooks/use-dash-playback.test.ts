// @vitest-environment jsdom
import React from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useDashPlayback } from "@/hooks/use-dash-playback";
import type { PlaybackDenial } from "@/lib/playback-denial";

vi.hoisted(() => {
  (
    globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
});

const SRC =
  "http://localhost/media/v/SyntheticA1/manifest.mpd?exp=1&sig=synthetic";

type FakeResponse = {
  status: number;
  statusText: string;
  body: string;
  contentType?: string;
};

function stubNetwork(spec: FakeResponse) {
  const requests: string[] = [];
  class FakeXHR {
    method = "";
    url = "";
    readyState = 0;
    status = 0;
    statusText = "";
    response: unknown = "";
    responseText = "";
    responseType = "";
    responseURL = "";
    withCredentials = false;
    timeout = 0;
    onload: (() => void) | null = null;
    onloadend: (() => void) | null = null;
    onerror: (() => void) | null = null;
    onabort: (() => void) | null = null;
    ontimeout: (() => void) | null = null;
    onprogress: (() => void) | null = null;
    open(method: string, url: string) {
      this.method = method;
      this.url = url;
      requests.push(url);
    }
    setRequestHeader() {}
    getAllResponseHeaders() {
      return `content-type: ${spec.contentType ?? "application/json"}\r\n`;
    }
    send() {
      setTimeout(() => {
        this.readyState = 4;
        this.status = spec.status;
        this.statusText = spec.statusText;
        this.response = spec.body;
        this.responseText = spec.body;
        this.responseURL = this.url;
        this.onload?.();
        this.onloadend?.();
      }, 0);
    }
    abort() {}
  }
  vi.stubGlobal("XMLHttpRequest", FakeXHR);
  return requests;
}

function Harness({
  src,
  onError,
}: {
  src: string;
  onError: (denial?: PlaybackDenial) => void;
}) {
  const videoRef = React.useRef<HTMLVideoElement | null>(null);
  useDashPlayback(videoRef, src, src, undefined, false, onError);
  return React.createElement("video", { ref: videoRef });
}

let host: HTMLDivElement | null = null;
let root: Root | null = null;

async function waitFor(predicate: () => boolean, timeoutMs = 3000) {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) {
      throw new Error("timed out waiting for condition");
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

async function mount(errors: Array<PlaybackDenial | undefined>, src = SRC) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await React.act(async () => {
    root?.render(
      React.createElement(Harness, {
        src,
        onError: (denial) => errors.push(denial),
      }),
    );
  });
}

beforeEach(() => {
  vi.stubGlobal("MediaSource", class MediaSource {});
  vi.spyOn(window.HTMLMediaElement.prototype, "load").mockImplementation(
    () => {},
  );
});

afterEach(async () => {
  if (root) {
    await React.act(async () => root?.unmount());
  }
  root = null;
  host?.remove();
  host = null;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("useDashPlayback manifest refusal handling", () => {
  it("makes one DASH manifest request on a bot-check refusal and reports blocked", async () => {
    const warnings: string[] = [];
    vi.spyOn(console, "warn").mockImplementation((...args) => {
      warnings.push(args.map(String).join(" "));
    });
    const requests = stubNetwork({
      status: 403,
      statusText: "Forbidden",
      body: JSON.stringify({ error: "bot-check", reason: "not a bot" }),
    });
    const errors: Array<PlaybackDenial | undefined> = [];

    await mount(errors);
    await waitFor(() => errors.length > 0);

    expect(errors).toEqual(["blocked"]);
    expect(requests).toHaveLength(1);
    // Wait past dash.js's default 500 ms MPD retry interval to prove no retry
    // was scheduled behind the refusal.
    await new Promise((resolve) => setTimeout(resolve, 650));
    expect(requests).toHaveLength(1);
    expect(errors).toEqual(["blocked"]);

    const ownWarnings = warnings.filter((line) => line.startsWith("[owntube]"));
    expect(ownWarnings.some((line) => line.includes("refused (blocked)"))).toBe(
      true,
    );
    expect(ownWarnings.join(" ")).not.toContain("sig=synthetic");
    expect(ownWarnings.join(" ")).not.toContain("manifest.mpd");
  });

  it("classifies a manifest 429 as rate-limited without retrying", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const requests = stubNetwork({
      status: 429,
      statusText: "Too Many Requests",
      body: "slow down",
      contentType: "text/plain",
    });
    const errors: Array<PlaybackDenial | undefined> = [];

    await mount(errors);
    await waitFor(() => errors.length > 0);

    expect(errors).toEqual(["rate-limited"]);
    expect(requests).toHaveLength(1);
  });

  it("keeps a transient manifest failure generic so the HLS fallback still runs", async () => {
    const warnings: string[] = [];
    vi.spyOn(console, "warn").mockImplementation((...args) => {
      warnings.push(args.map(String).join(" "));
    });
    const requests = stubNetwork({
      status: 503,
      statusText: "Service Unavailable",
      body: "temporarily unavailable",
      contentType: "text/plain",
    });
    const errors: Array<PlaybackDenial | undefined> = [];

    await mount(errors);
    await waitFor(() => errors.length > 0);

    expect(errors).toEqual([undefined]);
    expect(requests).toHaveLength(1);
    const ownWarnings = warnings.filter((line) => line.startsWith("[owntube]"));
    expect(
      ownWarnings.some((line) => line.includes("falling back to HLS")),
    ).toBe(true);
    expect(ownWarnings.join(" ")).not.toContain("sig=synthetic");
  });

  it("does not treat a plain bad-signature 403 as a refusal", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const requests = stubNetwork({
      status: 403,
      statusText: "Forbidden",
      body: "bad signature",
      contentType: "text/plain",
    });
    const errors: Array<PlaybackDenial | undefined> = [];

    await mount(errors);
    await waitFor(() => errors.length > 0);

    expect(errors).toEqual([undefined]);
    expect(requests).toHaveLength(1);
  });
});
