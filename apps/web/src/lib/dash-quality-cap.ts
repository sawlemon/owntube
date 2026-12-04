import { qualityLabelHeight } from "@/lib/quality-label";

type Rendition = {
  width: number;
  height: number;
  bitrateInKbit: number;
};

/** Use the best eligible rung, even in a small player. ABR still decides what the link can sustain. */
export function dashQualityCapKbps(
  renditions: readonly Rendition[],
  heightCap: number | null,
): number {
  if (heightCap === null) return -1;
  let cap = 0;
  let lowest = Number.POSITIVE_INFINITY;
  for (const rendition of renditions) {
    const { width, height, bitrateInKbit } = rendition;
    if (!(height > 0 && bitrateInKbit > 0)) continue;
    lowest = Math.min(lowest, bitrateInKbit);
    if (qualityLabelHeight(width, height) <= heightCap) {
      cap = Math.max(cap, bitrateInKbit);
    }
  }
  return cap || (Number.isFinite(lowest) ? lowest : -1);
}
