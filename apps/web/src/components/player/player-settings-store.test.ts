import { beforeEach, describe, expect, it } from "vitest";
import {
  useLoopMode,
  useSleepTimer,
} from "@/components/player/player-settings-store";

describe("Loop and sleep timer interaction", () => {
  beforeEach(() => {
    useLoopMode.getState().reset();
    useSleepTimer.getState().setOff();
  });

  it("turns Loop off when End of video is armed", () => {
    useLoopMode.getState().setOn(true);
    useSleepTimer.getState().setEndOfVideo();
    expect(useLoopMode.getState().on).toBe(false);
    expect(useSleepTimer.getState().timer).toEqual({ kind: "end" });
  });

  it("clears the End of video timer when Loop is enabled", () => {
    useSleepTimer.getState().setEndOfVideo();
    useLoopMode.getState().toggle();
    expect(useLoopMode.getState().on).toBe(true);
    expect(useSleepTimer.getState().timer).toEqual({ kind: "off" });
  });

  it("leaves a minutes sleep timer intact when Loop is enabled", () => {
    useSleepTimer.getState().setMinutes(30);
    useLoopMode.getState().setOn(true);
    expect(useLoopMode.getState().on).toBe(true);
    expect(useSleepTimer.getState().timer.kind).toBe("minutes");
  });
});
