export const DEFAULT_SIMING_ATTACK_DELAY = 3000;
export const DEFAULT_SIMING_ULTIMATE_DELAY = 5000;
export const DEFAULT_SIMING_DEFENSE_DELAY = 3000;
export const DEFAULT_SIMING_ROUND_START_DELAY = 4000;
export const MAX_SIMING_ROUND_START_DELAY = 60000;

export interface SimingActionDelays {
  attack: number;
  ultimate: number;
  defense: number;
  // Optional for drafts saved before the round-start setting was added.
  roundStart?: number;
}

export const DEFAULT_SIMING_ACTION_DELAYS: Required<SimingActionDelays> = {
  attack: DEFAULT_SIMING_ATTACK_DELAY,
  ultimate: DEFAULT_SIMING_ULTIMATE_DELAY,
  defense: DEFAULT_SIMING_DEFENSE_DELAY,
  roundStart: DEFAULT_SIMING_ROUND_START_DELAY,
};

export function normalizeSimingRoundStartDelay(value: unknown): number {
  const delay =
    typeof value === "number" || (typeof value === "string" && value.trim())
      ? Number(value)
      : NaN;
  return Number.isInteger(delay) && delay >= 0 && delay <= MAX_SIMING_ROUND_START_DELAY
    ? delay
    : DEFAULT_SIMING_ROUND_START_DELAY;
}
