/**
 * Lightweight in-process counters for the gateway's YouTube traffic. These
 * back `GET /statusz` (diagnostics only): no tokens, visitor data or session
 * details are kept here.
 */
export type RequestPriority = "interactive" | "background";

const state = {
  playerCalls: { total: 0, interactive: 0, background: 0 },
  validationDraws: 0,
  refusals: { total: 0, botChecks: 0 },
  wallUntil: 0,
  serverCooldownUntil: 0,
  gatewayRefusalCooldownUntil: 0,
  poTokenFailures: 0,
  generateItAsks: 0,
  lastSuccessfulPlayAt: null as number | null,
};

export interface StatusSnapshot {
  playerCalls: { total: number; interactive: number; background: number };
  validationDraws: number;
  refusals: { total: number; botChecks: number };
  wall: { active: boolean; until: number | null };
  serverCooldown: { active: boolean; until: number | null };
  gatewayRefusalCooldown: { active: boolean; until: number | null };
  poTokenFailures: number;
  generateItAsks: number;
  lastSuccessfulPlayAt: number | null;
}

function windowOf(
  until: number,
  now: number,
): { active: boolean; until: number | null } {
  return {
    active: until > 0 && now < until,
    until: until > 0 ? until : null,
  };
}

export function recordPlayerCall(
  priority: RequestPriority = "background",
  validation = false,
): void {
  state.playerCalls.total++;
  state.playerCalls[priority]++;
  if (validation) state.validationDraws++;
}

export function recordRefusal(
  unplayable: { kind: string; reason: string } | null,
): void {
  if (!unplayable) return;
  state.refusals.total++;
  if (unplayable.kind === "bot-check") state.refusals.botChecks++;
}

export function recordPlayed(at: number): void {
  state.lastSuccessfulPlayAt = at;
}

export function recordWall(until: number): void {
  state.wallUntil = until;
}

export function recordServerCooldown(until: number): void {
  state.serverCooldownUntil = Math.max(state.serverCooldownUntil, until);
}

export function recordGatewayRefusalCooldown(until: number): void {
  state.gatewayRefusalCooldownUntil = Math.max(
    state.gatewayRefusalCooldownUntil,
    until,
  );
}

export function recordPoTokenFailure(): void {
  state.poTokenFailures++;
}

export function recordGenerateItAsk(): void {
  state.generateItAsks++;
}

export function metricsSnapshot(now = Date.now()): StatusSnapshot {
  return {
    playerCalls: { ...state.playerCalls },
    validationDraws: state.validationDraws,
    refusals: { ...state.refusals },
    wall: windowOf(state.wallUntil, now),
    serverCooldown: windowOf(state.serverCooldownUntil, now),
    gatewayRefusalCooldown: windowOf(state.gatewayRefusalCooldownUntil, now),
    poTokenFailures: state.poTokenFailures,
    generateItAsks: state.generateItAsks,
    lastSuccessfulPlayAt: state.lastSuccessfulPlayAt,
  };
}

/** Clears every counter (tests only). */
export function resetMetrics(): void {
  state.playerCalls = { total: 0, interactive: 0, background: 0 };
  state.validationDraws = 0;
  state.refusals = { total: 0, botChecks: 0 };
  state.wallUntil = 0;
  state.serverCooldownUntil = 0;
  state.gatewayRefusalCooldownUntil = 0;
  state.poTokenFailures = 0;
  state.generateItAsks = 0;
  state.lastSuccessfulPlayAt = null;
}
