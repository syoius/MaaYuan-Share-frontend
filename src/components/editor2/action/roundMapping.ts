import { CopilotDocV1 } from "../../../models/copilot.schema";
import { createAction } from "../factories";
import { EditorAction } from "../types";
import {
  getRecorderDeadTargetFallbacks,
  getRecorderSpawnedTargetIndices,
  getRecorderDeadTargetIndices,
  isRecorderAutomaticTargetSwitchMetadata,
  isRecorderExplicitTargetMetadata,
  parseRecorderDeadTargetFallbackMetadata,
  parseRecorderSpawnedTargetMetadata,
  parseRecorderDeadTargetMetadata,
  parseRecorderTargetMetadata,
  serializeRecorderDeadTargetFallbackMetadata,
  serializeRecorderTargetMetadata,
} from "./recordingUtils";
import type { RecorderDeadTargetFallback } from "./recordingUtils";

export type RoundActionsInput = Record<string, string[][]>;

export interface ParsedRoundAction {
  round: number;
  order: number;
  token: string;
  raw: string[];
  kind: ParsedTokenKind;
  slot?: number;
  payload?: number | string;
  targetIndex?: number;
  targetExplicit?: boolean;
  deadTargetIndices?: number[];
  deadTargetFallbacks?: RecorderDeadTargetFallback[];
  spawnedTargetIndices?: number[];
  automaticTargetSwitch?: boolean;
}

type ParsedTokenKind =
  | "normal"
  | "ultimate"
  | "defense"
  | "sp"
  | "again"
  | "wait"
  | "switchLeft"
  | "switchRight"
  | "restartFull"
  | "restartManual"
  | "restartOrange"
  | "restartPurple"
  | "restartBlue"
  | "restartDown"
  | "restartRetreat"
  | "restartDragon"
  | "restartBird"
  | "extraLvbu"
  | "extraAuto"
  | "extraSp"
  | "extraInteraction"
  | "unknown";

interface SlotConfig {
  name: string;
  location: [number, number];
}

export interface MappingOptions {
  defaultPostDelay?: number;
  slotAssignments?: Partial<Record<number, Partial<SlotConfig>>>;
}

const DEFAULT_POST_DELAY = 1000;

const DEFAULT_SLOT_CONFIG: Record<number, SlotConfig> = {
  1: { name: "槽位1干员", location: [120, 520] },
  2: { name: "槽位2干员", location: [240, 520] },
  3: { name: "槽位3干员", location: [360, 520] },
  4: { name: "槽位4干员", location: [480, 520] },
  5: { name: "槽位5干员", location: [600, 520] },
};

const CAMERA_SHIFT = 1;
const LVBU_POST_DELAY = 3000;
const SP_POST_DELAY = 5000;
const EMPTY_ROUND_DOC = /^第(\d+)回合·空回合$/;

/**
 * 将回合动作 JSON 解析为标准化结构。
 */
export function parseRoundActions(input: RoundActionsInput): ParsedRoundAction[] {
  return Object.entries(input)
    .sort(([a], [b]) => Number(a) - Number(b))
    .flatMap(([roundKey, actions]) => {
      const round = Number.parseInt(roundKey, 10) || 0;
      const actionList = Array.isArray(actions) ? actions : [];
      return actionList.map((entry, index) => {
        const raw = Array.isArray(entry) ? entry : [String(entry)];
        const token = String(raw[0] ?? "").trim();
        const parsedToken = parseToken(token);
        const metadata = raw.slice(1);
        const deadTargetIndices = getRecorderDeadTargetIndices(metadata);
        const deadTargetFallbacks = Array.from(
          getRecorderDeadTargetFallbacks(metadata).entries(),
        ).map(([deadTargetIndex, fallbackTargetIndex]) => ({
          deadTargetIndex,
          fallbackTargetIndex,
        }));
        const spawnedTargetIndices =
          getRecorderSpawnedTargetIndices(metadata);
        return {
          round,
          order: index,
          token,
          raw,
          targetIndex: metadata
            .map((value) => parseRecorderTargetMetadata(value))
            .find((value) => value !== undefined),
          targetExplicit: metadata.some(isRecorderExplicitTargetMetadata),
          deadTargetIndices,
          deadTargetFallbacks,
          spawnedTargetIndices,
          automaticTargetSwitch: metadata.some((value) =>
            isRecorderAutomaticTargetSwitchMetadata(value),
          ),
          ...parsedToken,
        };
      });
    });
}

/**
 * 将回合动作转换为 EditorAction，使用默认补全以保持 Copilot 导出可用。
 */
export function roundActionsToEditorActions(
  input: RoundActionsInput,
  options?: MappingOptions,
): EditorAction[] {
  return Object.entries(input)
    .sort(([a], [b]) => Number(a) - Number(b))
    .flatMap(([round, entries]) => {
      if (Array.isArray(entries) && entries.length === 0) {
        // Preserve the round in the editor's flat action list without exporting a battle action.
        return [createAction({ type: CopilotDocV1.Type.Output, doc: `第${round}回合·空回合` })];
      }
      return parseRoundActions({ [round]: entries }).map((item) =>
        appendRecorderMetadataToAction(mapParsedAction(item, options), item),
      );
    });
}

function appendRecorderMetadataToAction(
  action: EditorAction,
  parsed: ParsedRoundAction,
): EditorAction {
  if (
    parsed.targetIndex === undefined &&
    !parsed.automaticTargetSwitch &&
    !parsed.deadTargetIndices?.length &&
    !parsed.deadTargetFallbacks?.length &&
    !parsed.spawnedTargetIndices?.length
  ) {
    return action;
  }

  return {
    ...action,
    ...(parsed.targetIndex === undefined
      ? {}
      : {
          recorderTargetIndex: parsed.targetIndex,
          ...(parsed.targetExplicit ? { recorderTargetExplicit: true } : {}),
        }),
    ...(parsed.automaticTargetSwitch
      ? { recorderAutomaticTargetSwitch: true }
      : {}),
    ...(parsed.deadTargetIndices?.length
      ? { recorderDeadTargetIndices: parsed.deadTargetIndices }
      : {}),
    ...(parsed.deadTargetFallbacks?.length
      ? { recorderDeadTargetFallbacks: parsed.deadTargetFallbacks }
      : {}),
    ...(parsed.spawnedTargetIndices?.length
      ? { recorderSpawnedTargetIndices: parsed.spawnedTargetIndices }
      : {}),
  };
}

/**
 * 直接生成 Copilot 协议结构，便于后续联调。
 */
function parseToken(token: string): {
  kind: ParsedTokenKind;
  slot?: number;
  payload?: number | string;
} {
  const mainMatch = token.match(/^(\d)([普大下]|sp)$/);
  if (mainMatch) {
    const slot = Number(mainMatch[1]);
    const symbol = mainMatch[2];
    if (symbol === "普") {
      return { kind: "normal", slot };
    }
    if (symbol === "大") {
      return { kind: "ultimate", slot };
    }
    if (symbol === "下") {
      return { kind: "defense", slot };
    }
    if (symbol === "sp") {
      return { kind: "sp", slot };
    }
  }

  if (token.startsWith("额外:")) {
    const parts = token.split(":");
    const modifier = parts[1];
    if (modifier === "等待") {
      const ms = Number(parts[2]);
      return { kind: "wait", payload: Number.isFinite(ms) ? ms : undefined };
    }

    if (modifier === "左侧目标") {
      return { kind: "switchLeft" };
    }

    if (modifier === "右侧目标") {
      return { kind: "switchRight" };
    }

    if (modifier === "吕布") {
      return { kind: "extraLvbu" };
    }

    if (modifier === "开自动") {
      return { kind: "extraAuto" };
    }

    if (modifier === "史子眇sp") {
      return { kind: "extraSp" };
    }

    if (modifier === "关卡内互动") {
      return { kind: "extraInteraction" };
    }

    const againMatch = modifier?.match(/^(\d)([普大下]|sp)$/);
    if (againMatch) {
      const slot = Number(againMatch[1]);
      const symbol = againMatch[2];
      const payload = symbol === "普" ? "normal" : symbol === "大" ? "ultimate" : symbol === "下" ? "defense" : "sp";
      return { kind: "again", slot, payload };
    }
  }

  if (token.startsWith("重开:")) {
    const type = token.split(":")[1];
    if (type === "全灭") {
      return { kind: "restartFull" };
    }
    if (type === "左上角") {
      return { kind: "restartManual" };
    }
    if (type === "无橙星") {
      return { kind: "restartOrange" };
    }
    if (type === "无紫星") {
      return { kind: "restartPurple" };
    }
    if (type === "无蓝星") {
      return { kind: "restartBlue" };
    }
    const detectionMatch = token.match(/^重开:检测([1-5])号位(阵亡|退场|鹦鹉|龙气)$/);
    if (detectionMatch) {
      const slot = Number(detectionMatch[1]);
      switch (detectionMatch[2]) {
        case "退场":
          return { kind: "restartRetreat", slot };
        case "鹦鹉":
          return { kind: "restartBird", slot };
        case "龙气":
          return { kind: "restartDragon", slot };
        default:
          return { kind: "restartDown", slot };
      }
    }
  }
  return { kind: "unknown" };
}

function mapParsedAction(action: ParsedRoundAction, options?: MappingOptions): EditorAction {
  const slot = action.slot ?? 1;
  const slotConfig = resolveSlotConfig(slot, options);
  const postDelay = options?.defaultPostDelay ?? DEFAULT_POST_DELAY;
  const docPrefix = `第${action.round}回合·动作${action.order + 1}`;

  switch (action.kind) {
    case "normal":
    case "ultimate":
    case "defense":
    case "sp":
    case "again": {
      const descriptor = describeAttack(action, slotConfig.name);
      return createAction({
        type: CopilotDocV1.Type.Skill,
        name: slotConfig.name,
        location: slotConfig.location,
        doc: formatDoc(docPrefix, descriptor, action.token),
        intermediatePostDelay: postDelay,
      });
    }
    case "wait": {
      const waitMs = typeof action.payload === "number" ? action.payload : postDelay;
      return createAction({
        type: CopilotDocV1.Type.Output,
        doc: formatDoc(docPrefix, `等待${waitMs}毫秒`, `额外:等待:${waitMs}`),
        intermediatePostDelay: waitMs,
      });
    }
    case "switchLeft": {
      return createAction({
        type: CopilotDocV1.Type.MoveCamera,
        doc: formatDoc(docPrefix, "切换至左侧目标", "额外:左侧目标"),
        distance: [-CAMERA_SHIFT, 0],
        intermediatePostDelay: postDelay,
      });
    }
    case "switchRight": {
      return createAction({
        type: CopilotDocV1.Type.MoveCamera,
        doc: formatDoc(docPrefix, "切换至右侧目标", "额外:右侧目标"),
        distance: [CAMERA_SHIFT, 0],
        intermediatePostDelay: postDelay,
      });
    }
    case "restartFull": {
      return createAction({
        type: CopilotDocV1.Type.SkillDaemon,
        doc: formatDoc(docPrefix, "触发全灭重开", "重开:全灭"),
        intermediatePostDelay: postDelay,
      });
    }
    case "restartManual": {
      return createAction({
        type: CopilotDocV1.Type.SkillDaemon,
        doc: formatDoc(docPrefix, "触发左上角重开", "重开:左上角"),
        intermediatePostDelay: postDelay,
      });
    }
    case "restartOrange": {
      return createAction({
        type: CopilotDocV1.Type.SkillDaemon,
        doc: formatDoc(docPrefix, "触发无橙星检测", "重开:无橙星"),
        intermediatePostDelay: postDelay,
      });
    }
    case "restartPurple": {
      return createAction({
        type: CopilotDocV1.Type.SkillDaemon,
        doc: formatDoc(docPrefix, "触发无紫星检测", "重开:无紫星"),
        intermediatePostDelay: postDelay,
      });
    }
    case "restartBlue": {
      return createAction({
        type: CopilotDocV1.Type.SkillDaemon,
        doc: formatDoc(docPrefix, "触发无蓝星检测", "重开:无蓝星"),
        intermediatePostDelay: postDelay,
      });
    }
    case "restartDown": {
      const position = action.slot ?? slot;
      return createAction({
        type: CopilotDocV1.Type.Output,
        doc: formatDoc(docPrefix, `检测槽位${position}阵亡`, `重开:检测${position}号位阵亡`),
        intermediatePostDelay: postDelay,
      });
    }
    case "restartRetreat": {
      const position = action.slot ?? slot;
      return createAction({
        type: CopilotDocV1.Type.Output,
        doc: formatDoc(docPrefix, `检测槽位${position}退场`, `重开:检测${position}号位退场`),
        intermediatePostDelay: postDelay,
      });
    }
    case "restartDragon": {
      const position = action.slot ?? slot;
      return createAction({
        type: CopilotDocV1.Type.Output,
        doc: formatDoc(
          docPrefix,
          `检测槽位${position}龙气`,
          `重开:检测${position}号位龙气`,
        ),
        intermediatePostDelay: postDelay,
      });
    }
    case "restartBird": {
      const position = action.slot ?? slot;
      return createAction({
        type: CopilotDocV1.Type.Output,
        doc: formatDoc(
          docPrefix,
          `检测槽位${position}鹦鹉`,
          `重开:检测${position}号位鹦鹉`,
        ),
        intermediatePostDelay: postDelay,
      });
    }
    case "extraLvbu": {
      return createAction({
        type: CopilotDocV1.Type.Output,
        doc: formatDoc(docPrefix, "吕布切换形态", "额外:吕布"),
        intermediatePostDelay: LVBU_POST_DELAY,
      });
    }
    case "extraAuto": {
      return createAction({
        type: CopilotDocV1.Type.Output,
        doc: formatDoc(docPrefix, "开启自动战斗", "额外:开自动"),
        intermediatePostDelay: postDelay,
      });
    }
    case "extraSp": {
      return createAction({
        type: CopilotDocV1.Type.Output,
        doc: formatDoc(docPrefix, "点击史子眇sp", "额外:史子眇sp"),
        intermediatePostDelay: SP_POST_DELAY,
      });
    }
    case "extraInteraction": {
      return createAction({
        type: CopilotDocV1.Type.Output,
        doc: formatDoc(docPrefix, "关卡内互动", "额外:关卡内互动"),
        intermediatePostDelay: postDelay,
      });
    }
    default: {
      const rawText = action.token || action.raw.join(" ");
      return createAction({
        type: CopilotDocV1.Type.Output,
        doc: formatDoc(docPrefix, `未识别动作（${rawText}）`, rawText || "未知"),
        intermediatePostDelay: postDelay,
      });
    }
  }
}

function resolveSlotConfig(slot: number, options?: MappingOptions): SlotConfig {
  const base = DEFAULT_SLOT_CONFIG[slot] ?? DEFAULT_SLOT_CONFIG[1];
  const override = options?.slotAssignments?.[slot];
  if (!override) {
    return base;
  }
  return {
    name: override.name ?? base.name,
    location: override.location ?? base.location,
  };
}

function describeAttack(action: ParsedRoundAction, slotName: string): string {
  switch (action.kind) {
    case "ultimate":
      return `${slotName} ↑`;
    case "defense":
      return `${slotName} ↓`;
    case "sp":
      return `${slotName} SP`;
    case "again":
      return `${slotName} 再次行动${describeAgainVariant(action.payload)}`;
    default:
      return `${slotName} A`;
  }
}

function describeAgainVariant(payload?: number | string) {
  if (payload === "ultimate") {
    return "（↑）";
  }
  if (payload === "defense") {
    return "（↓）";
  }
  if (payload === "sp") {
    return "（SP）";
  }
  return "（A）";
}

function formatDoc(prefix: string, body: string, token: string) {
  const safeToken = token?.trim() || "未知";
  return `${prefix}：${body} [${safeToken}]`;
}

export function editorActionsToRoundActions(actions: EditorAction[]): RoundActionsInput {
  const result: RoundActionsInput = {};
  let fallbackRound = 1;

  actions.forEach((action) => {
    const emptyRound = action.type === CopilotDocV1.Type.Output
      ? action.doc?.match(EMPTY_ROUND_DOC)?.[1]
      : undefined;
    if (emptyRound) {
      result[emptyRound] ??= [];
      fallbackRound = Number(emptyRound);
      return;
    }
    const legacyMeta = extractMetadataFromDoc(action.doc);
    const meta = {
      ...legacyMeta,
      targetIndex: action.recorderTargetIndex ?? legacyMeta.targetIndex,
      targetExplicit: action.recorderTargetExplicit ?? legacyMeta.targetExplicit,
      deadTargetIndices:
        action.recorderDeadTargetIndices ?? legacyMeta.deadTargetIndices ?? [],
      deadTargetFallbacks:
        action.recorderDeadTargetFallbacks ??
        legacyMeta.deadTargetFallbacks ??
        [],
      spawnedTargetIndices:
        action.recorderSpawnedTargetIndices ??
        legacyMeta.spawnedTargetIndices ??
        [],
      automaticTargetSwitch:
        action.recorderAutomaticTargetSwitch ??
        legacyMeta.automaticTargetSwitch,
    };
    const round = meta.round ?? fallbackRound;
    const token = meta.token ?? guessTokenFromAction(action);
    const roundKey = String(round);
    if (!result[roundKey]) {
      result[roundKey] = [];
    }
    const entry = [token];
    const target = serializeRecorderTargetMetadata(meta.targetIndex, meta.targetExplicit);
    if (target !== undefined) {
      entry.push(target);
    }
    if (meta.automaticTargetSwitch) {
      entry.push("自动切换");
    }
    for (const targetIndex of meta.deadTargetIndices) {
      entry.push(`敌人死亡:${targetIndex}`);
    }
    for (const fallback of meta.deadTargetFallbacks) {
      entry.push(
        serializeRecorderDeadTargetFallbackMetadata(
          fallback.deadTargetIndex,
          fallback.fallbackTargetIndex,
        ),
      );
    }
    for (const targetIndex of meta.spawnedTargetIndices) {
      entry.push(`敌人出现:${targetIndex}`);
    }
    result[roundKey].push(entry);
    fallbackRound = round;
  });

  return Object.fromEntries(
    Object.entries(result)
      .sort(([a], [b]) => Number(a) - Number(b))
      .map(([roundKey, entries]) => [
        roundKey,
        entries
          .filter((entry) => entry && entry[0]?.trim())
          .map((entry) =>
            entry.map((value, index) =>
              index === 0 ? value.trim() : value.trim(),
            ),
          ),
      ]),
  );
}

function extractMetadataFromDoc(doc?: string) {
  if (!doc) {
    return {};
  }
  const roundMatch = doc.match(/第(\d+)回合·动作(\d+)/);
  const bracketMatches = doc.match(/\[([^\]]+)\]/g) ?? [];
  const bracketValues = bracketMatches.map((match) => match.slice(1, -1).trim());
  const token = bracketValues.find(
    (value) =>
      parseRecorderTargetMetadata(value) === undefined &&
      parseRecorderDeadTargetMetadata(value) === undefined &&
      parseRecorderDeadTargetFallbackMetadata(value) === undefined &&
      parseRecorderSpawnedTargetMetadata(value) === undefined &&
      !isRecorderAutomaticTargetSwitchMetadata(value),
  );
  return {
    round: roundMatch ? Number(roundMatch[1]) : undefined,
    token,
    targetIndex: bracketValues
      .map((value) => parseRecorderTargetMetadata(value))
      .find((value) => value !== undefined),
    targetExplicit: bracketValues.some(isRecorderExplicitTargetMetadata),
    deadTargetIndices: bracketValues
      .map((value) => parseRecorderDeadTargetMetadata(value))
      .filter((value): value is number => value !== undefined),
    deadTargetFallbacks: bracketValues
      .map((value) => parseRecorderDeadTargetFallbackMetadata(value))
      .filter(
        (value): value is RecorderDeadTargetFallback => value !== undefined,
      ),
    spawnedTargetIndices: bracketValues
      .map((value) => parseRecorderSpawnedTargetMetadata(value))
      .filter((value): value is number => value !== undefined),
    automaticTargetSwitch: bracketValues.some((value) =>
      isRecorderAutomaticTargetSwitchMetadata(value),
    ),
  };
}

function guessTokenFromAction(action: EditorAction): string {
  const slot = extractSlotFromDoc(action.doc) ?? 1;
  switch (action.type) {
    case CopilotDocV1.Type.MoveCamera:
      if (action.doc?.includes("左侧")) {
        return "额外:左侧目标";
      }
      if (action.doc?.includes("右侧")) {
        return "额外:右侧目标";
      }
      return "额外:左侧目标";
    case CopilotDocV1.Type.SkillDaemon:
      if (action.doc?.includes("无橙星")) {
        return "重开:无橙星";
      }
      if (action.doc?.includes("无紫星")) {
        return "重开:无紫星";
      }
      if (action.doc?.includes("无蓝星")) {
        return "重开:无蓝星";
      }
      if (action.doc?.includes("左上角")) {
        return "重开:左上角";
      }
      return "重开:全灭";
    case CopilotDocV1.Type.Output:
      if (action.doc?.includes("检测槽位")) {
        const detectionMatch = action.doc.match(/检测槽位([1-5])(阵亡|退场|鹦鹉|龙气)/);
        if (detectionMatch) {
          return `重开:检测${detectionMatch[1]}号位${detectionMatch[2]}`;
        }
      }
      if (action.doc?.includes("吕布")) {
        return "额外:吕布";
      }
      if (action.doc?.includes("开自动") || action.doc?.includes("自动战斗")) {
        return "额外:开自动";
      }
      if (action.doc?.includes("史子眇sp")) {
        return "额外:史子眇sp";
      }
      if (action.doc?.includes("关卡内互动")) {
        return "额外:关卡内互动";
      }
      if (action.doc?.includes("等待")) {
        const waitMatch = action.doc.match(/等待(\d+)毫秒/);
        const waitMs = waitMatch
          ? Number(waitMatch[1])
          : (getActionPostDelay(action) ?? DEFAULT_POST_DELAY);
        return "额外:等待:" + waitMs;
      }
      if (action.doc?.includes("未识别动作")) {
        const unknownMatch = action.doc.match(/未识别动作（(.+?)）/);
        if (unknownMatch) {
          return unknownMatch[1];
        }
      }
      return "额外:等待:" + (getActionPostDelay(action) ?? DEFAULT_POST_DELAY);
    case CopilotDocV1.Type.Skill:
      if (action.doc && (action.doc.includes("大招") || action.doc.includes("↑"))) {
        return `${slot}大`;
      }
      if (
        action.doc &&
        (action.doc.includes("下拉") || action.doc.includes("防御") || action.doc.includes("↓"))
      ) {
        return `${slot}下`;
      }
      if (action.doc?.includes("SP")) {
        return `${slot}sp`;
      }
      if (action.doc?.includes("再次行动")) {
        const variant = action.doc.match(/再次行动（(.+?)）/);
        const symbol = mapVariantToSymbol(variant ? variant[1] : undefined);
        return `额外:${slot}${symbol}`;
      }
      return `${slot}普`;
    default:
      return `${slot}普`;
  }
}

function extractSlotFromDoc(doc?: string) {
  if (!doc) return undefined;
  const match = doc.match(/槽位(\d)/);
  return match ? Number(match[1]) : undefined;
}

function getActionPostDelay(action: EditorAction) {
  return (action as { postDelay?: number }).postDelay;
}

function mapVariantToSymbol(label?: string) {
  if (!label) {
    return "普";
  }
  const normalized = label.replace(/\s+/g, "");
  if (normalized.includes("↑") || normalized.includes("大")) {
    return "大";
  }
  if (normalized.includes("↓") || normalized.includes("下") || normalized.includes("防")) {
    return "下";
  }
  if (normalized.toUpperCase().includes("SP")) {
    return "sp";
  }
  if (normalized.toUpperCase().includes("A") || normalized.includes("普")) {
    return "普";
  }
  return "普";
}
