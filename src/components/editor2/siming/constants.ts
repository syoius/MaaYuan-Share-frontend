import { SLOT_KEYS, type SlotKey } from "../action/tokenUtils";
import type { CopilotDocV1 } from "../../../models/copilot.schema";

export const DEFAULT_SIMING_ATTACK_DELAY = 3000;
export const DEFAULT_SIMING_ULTIMATE_DELAY = 5000;
export const DEFAULT_SIMING_DEFENSE_DELAY = 3000;
export const DEFAULT_SIMING_ROUND_START_DELAY = 4000;
export const MAX_SIMING_ROUND_START_DELAY = 60000;
const LEGACY_SIMING_ROUND_START_DELAY = 2000;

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

export const SIMING_SLOT_DELAY_ACTIONS = ["attack", "ultimate", "defense"] as const;
export type SimingSlotDelayAction = (typeof SIMING_SLOT_DELAY_ACTIONS)[number];
type SimingSlotDelays = Partial<Record<SimingSlotDelayAction, number>> & {
  rounds?: string;
};
export type SimingSlotExtraDelays = Partial<Record<SlotKey, SimingSlotDelays>>;
export const MAX_SIMING_SLOT_EXTRA_DELAY = 60000;
export const SIMING_CUSTOM_DELAY_NODE = "抄作业自定义延时";

export function parseSimingDelayRounds(value: string): Array<[number, number]> | undefined {
  const ranges: Array<[number, number]> = [];
  const text = value.trim();
  if (!text) {
    return ranges;
  }
  for (const part of text.split(/[,，、]/)) {
    const match = part.trim().match(/^(\d+)(?:\s*[-–—－]\s*(\d+))?$/);
    if (!match) {
      return undefined;
    }
    const start = Number(match[1]);
    const end = Number(match[2] ?? match[1]);
    if (start < 1 || !Number.isSafeInteger(start) || !Number.isSafeInteger(end) || end < start) {
      return undefined;
    }
    ranges.push([start, end]);
  }
  return ranges;
}

export function normalizeSimingSlotExtraDelays(value: unknown): SimingSlotExtraDelays {
  const delays: SimingSlotExtraDelays = {};
  if (!value || typeof value !== "object") {
    return delays;
  }
  const record = value as Record<string, unknown>;
  for (const slot of SLOT_KEYS) {
    const source = record[slot];
    if (!source || typeof source !== "object") {
      continue;
    }
    const rawSlot = source as Record<string, unknown>;
    const slotDelays: SimingSlotDelays = {};
    if (typeof rawSlot.rounds === "string") {
      const ranges = parseSimingDelayRounds(rawSlot.rounds);
      if (!ranges) {
        continue;
      }
      if (ranges.length > 0) {
        slotDelays.rounds = ranges
          .map(([start, end]) => start === end ? String(start) : `${start}-${end}`)
          .join(",");
      }
    }
    for (const action of SIMING_SLOT_DELAY_ACTIONS) {
      const value = rawSlot[action];
      if (typeof value !== "number" || !Number.isFinite(value)) {
        continue;
      }
      const delay = Math.round(value);
      if (delay > 0) {
        slotDelays[action] = Math.min(MAX_SIMING_SLOT_EXTRA_DELAY, delay);
      }
    }
    if (Object.keys(slotDelays).length > 0) {
      delays[slot] = slotDelays;
    }
  }
  return delays;
}

export function simingDetectionRound(key: string): string | undefined {
  return key.match(/^检测回合(\d+)$/)?.[1];
}

export function readSimingDelaySettings(actions: CopilotDocV1.SimingActionMap | undefined) {
  const defaults = DEFAULT_SIMING_ACTION_DELAYS;
  const record = actions?.[SIMING_CUSTOM_DELAY_NODE] ?? {};
  const savedRoundDelays = Object.entries(actions ?? {}).flatMap(([key, node]) => {
    const round = simingDetectionRound(key);
    const value = node.postDelay ?? node.post_delay;
    const delay = typeof value === "number" || (typeof value === "string" && value.trim())
      ? Number(value)
      : NaN;
    return round && Number.isSafeInteger(delay) && delay >= 0 ? [[round, delay] as const] : [];
  });
  const firstDelay = savedRoundDelays[0]?.[1];
  const uniformDelay = savedRoundDelays.every(([, delay]) => delay === firstDelay) ? firstDelay : undefined;
  const fallback = actions && Object.keys(actions).length > 0
    ? uniformDelay ?? LEGACY_SIMING_ROUND_START_DELAY
    : defaults.roundStart;
  const roundStart = normalizeSimingRoundStartDelay(record.round_start_delay ?? record.roundStartDelay ?? fallback);

  const normalize = (value: unknown, fallback: number) => {
    const numberLike = Number(value);
    const normalized =
      Number.isFinite(numberLike) && numberLike >= 0 ? Math.round(numberLike) : fallback;
    return normalized;
  };

  const read = (keys: string[], fallback: number) => {
    for (const key of keys) {
      if (key in record) {
        return normalize(record[key], fallback);
      }
    }
    return fallback;
  };

  const delays: Required<SimingActionDelays> = {
    attack: read(["attack_delay", "attackDelay"], defaults.attack),
    ultimate: read(["ult_delay", "ultimate_delay", "ultDelay"], defaults.ultimate),
    defense: read(["defense_delay", "defence_delay", "defenseDelay"], defaults.defense),
    roundStart,
  };
  const roundStartOverrides: Record<string, number> = Object.fromEntries(
    savedRoundDelays.filter(([, delay]) => delay !== roundStart),
  );
  return { delays, roundStartOverrides };
}
