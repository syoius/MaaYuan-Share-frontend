import type { IconName } from "@blueprintjs/core";
import { Button, Card, Classes, HTMLSelect, Icon, InputGroup, Menu, MenuItem } from "@blueprintjs/core";
import { Popover2 } from "@blueprintjs/popover2";
import {
  DndContext,
  DragEndEvent,
  MouseSensor,
  TouchSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import type { DraggableAttributes } from "@dnd-kit/core";
import { SortableContext, arrayMove } from "@dnd-kit/sortable";

import clsx from "clsx";
import { useAtomValue } from "jotai";
import isEqual from "lodash-es/isEqual";
import { FC, type SyntheticEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";

import { AppToaster } from "../../Toaster";
import { Droppable, Sortable } from "../../dnd";
import { NumericInput2 } from "../../editor/NumericInput2";
import { editorAtoms, useEdit } from "../editor-state";
import { FloatingActionRecorder } from "./FloatingActionRecorder";
import {
  MappingOptions,
  RoundActionsInput,
  editorActionsToRoundActions,
  roundActionsToEditorActions,
} from "./roundMapping";
import {
  hydrateRoundActionsWithRecorderMeta,
  parseRecorderMeta,
  syncRecorderMetaFromRoundActions,
  type RecorderMetaPatch,
} from "./recorderMeta";
import {
  isRecorderAttackToken,
  isRecorderExplicitTargetMetadata,
  isRecorderTargetSwitchToken,
} from "./recordingUtils";
import type { BasicActionSymbol, ChipVariant } from "./tokenUtils";
import {
  SLOT_KEYS,
  groupTokensBySlotWithExtraAttribution,
  parseBasicActionToken,
  parseSlotRestartToken,
  resolveChipVariant,
} from "./tokenUtils";

interface ActionEditorProps {
  className?: string;
}

interface InsertionPoint {
  roundKey: string;
  index: number;
  token: string;
  position: "before" | "after";
}

interface RoundFormState {
  slot: string;
  basicAction: BasicActionSymbol;
  extraType: "wait" | "lvbu" | "auto" | "sp" | "interaction";
  extraSlot: string;
  extraAction: BasicActionSymbol;
  waitMs: string;
  restartType:
    | "full"
    | "manual"
    | "orange"
    | "purple"
    | "blue"
    | "down"
    | "retreat"
    | "dragon"
    | "bird";
  restartSlot: string;
}

const SLOT_OPTIONS = [...SLOT_KEYS];
const ROUND_ACTION_BUTTON_CLASS =
  "!inline-grid h-6 w-7 shrink-0 !place-items-center !p-0 !text-center [&_.bp4-button-text]:!m-0 [&_.bp4-button-text]:!leading-none";
const TABLE_ACTION_CHIP_CLASS =
  "text-xs sm:text-sm max-md:shrink-0 max-md:!rounded-lg max-md:![--chip-padding-x:0.375rem] max-md:![--chip-padding-y:0.125rem]";
const BASIC_ACTION_OPTIONS = [
  { value: "普", label: "A", menuLabel: "普攻 A" },
  { value: "大", label: "↑", menuLabel: "大招 ↑" },
  { value: "下", label: "↓", menuLabel: "下拉 ↓" },
  { value: "sp", label: "圈", menuLabel: "圈" },
] as const;
const BASIC_ACTION_LABEL_MAP: Record<RoundFormState["basicAction"], string> = {
  普: "A",
  大: "↑",
  下: "↓",
  sp: "圈",
};

function getActionSortableIds(roundKey: string, actions: string[][]): string[] {
  const counts = new Map<string, number>();
  return actions.map(([token]) => {
    const count = (counts.get(token) ?? 0) + 1;
    counts.set(token, count);
    return `${roundKey}-action-${token}-${count}`;
  });
}
const EXTRA_TYPES = [
  { value: "wait", label: "等待" },
  { value: "auto", label: "开启自动战斗" },
  { value: "interaction", label: "关卡内互动" },
] as const;
const RESTART_TYPES = [
  { value: "full", label: "全灭重开" },
  { value: "manual", label: "左上角重开" },
  { value: "orange", label: "无橙星重开" },
  { value: "purple", label: "无紫星重开" },
  { value: "blue", label: "无蓝星重开" },
  { value: "down", label: "阵亡检测重开" },
  { value: "retreat", label: "退场检测重开" },
  { value: "dragon", label: "不足2龙气重开" },
  { value: "bird", label: "未被复制重开" },
] as const;
const SLOT_RESTART_TYPES: ReadonlySet<RoundFormState["restartType"]> = new Set([
  "down",
  "retreat",
  "dragon",
  "bird",
]);
const DEFAULT_WAIT_MS = 1000;
const FULL_RESTART_TOKEN = "重开:全灭";

const hasFullRestart = (entries: string[][]) =>
  entries.some(([token]) => token === FULL_RESTART_TOKEN);

const ROUND_LIMIT = 50;

const clampNumber = (value: number, min: number, max: number) => {
  if (Number.isNaN(value)) {
    return min;
  }
  return Math.min(Math.max(value, min), max);
};

type ActionViewMode = "round" | "round2";

type SyntheticListenerMap = Record<string, Function>;

const VIEW_MODE_META: Record<
  ActionViewMode,
  { label: string; icon: IconName; description: string }
> = {
  round: {
    label: "动作链视图",
    icon: "timeline-events",
    description: "",
  },
  round2: {
    label: "类表格视图",
    icon: "layout-grid",
    description: "按密探分组展示动作，调整布局不影响导出的 JSON 内容。",
  },
};

interface ActionEditorHeaderProps {
  viewMode: ActionViewMode;
  onViewModeChange: (mode: ActionViewMode) => void;
  loopStart: number;
  loopEnd: number;
  minRound: number;
  maxRound: number;
  hasRounds: boolean;
  hasFullRestartActions: boolean;
  globalWaitEnabled: boolean;
  onLoopRangeChange: (field: "start" | "end", value: number) => void;
  onAddRound: () => void;
  onToggleGlobalWait: () => void;
  onAddFullRestartToAllRounds: () => void;
  onRemoveFullRestartFromAllRounds: () => void;
  onGenerateLoop: () => void;
}

const ActionEditorHeader: FC<ActionEditorHeaderProps> = ({
  viewMode,
  onViewModeChange,
  loopStart,
  loopEnd,
  minRound,
  maxRound,
  hasRounds,
  hasFullRestartActions,
  globalWaitEnabled,
  onLoopRangeChange,
  onAddRound,
  onToggleGlobalWait,
  onAddFullRestartToAllRounds,
  onRemoveFullRestartFromAllRounds,
  onGenerateLoop,
}) => {
  const viewMeta = VIEW_MODE_META[viewMode];
  const viewLabel = viewMeta.label;
  const viewDescription = viewMeta.description;

  return (
    <div className="sticky top-0 z-20 -mx-4 px-4 pt-4 pb-3 bg-white/95 dark:bg-[#383e47] shadow-sm border-b border-slate-200/70 dark:border-slate-700/70">
      <div className="flex flex-wrap gap-4 items-center justify-between">
        <div>
          <h3 className="text-lg font-bold">动作序列（{viewLabel}）</h3>
          <p className="text-sm text-gray-500 dark:text-gray-400">{viewDescription}</p>
        </div>
        <div className="flex w-full min-w-0 flex-col items-end gap-2 sm:w-auto">
          <div className="editor-view-controls flex flex-wrap items-center gap-1.5 max-md:self-start md:justify-end md:gap-3">
            <div className="flex flex-wrap items-center gap-1.5 md:gap-2">
              {Object.entries(VIEW_MODE_META).map(([key, meta]) => {
                const mode = key as ActionViewMode;
                const active = viewMode === mode;
                return (
                  <button
                    key={mode}
                    type="button"
                    className="editor-round-pill text-sm"
                    data-state={active ? "active" : undefined}
                    data-variant="neutral"
                    aria-pressed={active}
                    onClick={() => onViewModeChange(mode)}
                  >
                    <Icon icon={meta.icon} />
                    <span>{meta.label}</span>
                  </button>
                );
              })}
            </div>
            <div className="flex flex-none items-center gap-1.5 md:gap-2">
              <Popover2
                minimal
                placement="bottom-end"
                content={
                  <Menu>
                    <MenuItem
                      text="全局等待"
                      title="开启后，各回合的「额外操作 → 等待」时长大小同步，已添加的等待动作保留原时长。"
                      role="menuitemcheckbox"
                      aria-checked={globalWaitEnabled}
                      labelElement={globalWaitEnabled ? <Icon icon="tick" aria-hidden /> : undefined}
                      onClick={onToggleGlobalWait}
                    />
                    <MenuItem
                      text="全局全灭重开"
                      title={
                        hasRounds
                          ? "在每个回合末尾添加「全灭重开」，已有的回合会跳过。"
                          : "新增回合后，可在每个回合末尾添加「全灭重开」。"
                      }
                      disabled={!hasRounds}
                      aria-disabled={!hasRounds}
                      onClick={onAddFullRestartToAllRounds}
                    />
                    <MenuItem
                      text="取消全局全灭重开"
                      title={
                        hasFullRestartActions
                          ? "移除所有回合中的「全灭重开」。"
                          : "当前没有可移除的「全灭重开」动作。"
                      }
                      disabled={!hasFullRestartActions}
                      aria-disabled={!hasFullRestartActions}
                      onClick={onRemoveFullRestartFromAllRounds}
                    />
                  </Menu>
                }
              >
                <button
                  type="button"
                  className="editor-round-pill text-sm flex-shrink-0"
                  data-variant="violet"
                >
                  <Icon icon="chevron-down" aria-hidden />
                  <span>全局操作</span>
                </button>
              </Popover2>
              <button
                type="button"
                className="editor-round-pill text-sm flex-shrink-0"
                data-variant="warm"
                onClick={onAddRound}
              >
                <Icon icon="add" />
                <span>新增回合</span>
              </button>
            </div>
          </div>
          <div className="editor-loop-controls flex w-full flex-nowrap items-center gap-1.5 overflow-x-auto py-1 text-sm text-gray-600 dark:text-gray-300 sm:w-auto sm:justify-end sm:gap-4 sm:overflow-visible sm:py-0">
            <span className="flex-none whitespace-nowrap text-xs font-medium text-gray-700 dark:text-gray-200 sm:text-sm">
              生成循环
            </span>
            <div className="flex flex-none items-center gap-1 whitespace-nowrap sm:gap-3">
              <span className="text-xs text-gray-500 dark:text-gray-400 flex-shrink-0">起始</span>
              <NumericInput2
                containerClassName={`editor-loop-range-input w-10 flex-none max-sm:!px-1 sm:w-24${hasRounds ? "" : " is-disabled"}`}
                aria-label="起始回合"
                inputClassName="!text-center"
                intOnly
                min={minRound}
                max={maxRound}
                value={loopStart}
                disabled={!hasRounds}
                onValueChange={(value) => onLoopRangeChange("start", value)}
              />
            </div>
            <div className="flex flex-none items-center gap-1 whitespace-nowrap sm:gap-3">
              <span className="text-xs text-gray-500 dark:text-gray-400 flex-shrink-0">结束</span>
              <NumericInput2
                containerClassName={`editor-loop-range-input w-10 flex-none max-sm:!px-1 sm:w-24${hasRounds ? "" : " is-disabled"}`}
                aria-label="结束回合"
                inputClassName="!text-center"
                intOnly
                min={minRound}
                max={maxRound}
                value={loopEnd}
                disabled={!hasRounds}
                onValueChange={(value) => onLoopRangeChange("end", value)}
              />
            </div>
            <button
              type="button"
              className={`editor-round-pill flex-none whitespace-nowrap max-sm:!gap-1 max-sm:!px-2 max-sm:!text-xs max-sm:[&_svg]:!h-3.5 max-sm:[&_svg]:!w-3.5${hasRounds ? "" : " is-disabled"}`}
              data-variant="teal"
              onClick={onGenerateLoop}
              disabled={!hasRounds}
            >
              <Icon icon="repeat" />
              <span>生成循环</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

interface RoundChipProps {
  label: string;
  token?: string;
  variant: ChipVariant;
  onReplaceToken?: (token: string) => void;
  onStartInsertion?: () => void;
  isInsertionAnchor?: boolean;
  onRemove?: () => void;
  draggableAttributes?: DraggableAttributes;
  draggableListeners?: SyntheticListenerMap;
  className?: string;
  isDraggable?: boolean;
}

function stopDragFromPopover(event: SyntheticEvent<HTMLSpanElement>) {
  // Portaled content still bubbles through this chip in React.
  if (event.target instanceof Node && !event.currentTarget.contains(event.target)) {
    event.stopPropagation();
  }
}

const RoundChip: FC<RoundChipProps> = ({
  label,
  token,
  variant,
  onReplaceToken,
  onStartInsertion,
  isInsertionAnchor,
  onRemove,
  draggableAttributes,
  draggableListeners,
  className,
  isDraggable,
}) => {
  const basicAction = token ? parseBasicActionToken(token) : null;
  const canEdit = basicAction !== null && onReplaceToken !== undefined;
  const waitMs = token?.match(/^额外:等待:(\d+)$/)?.[1];
  const canEditWait = waitMs !== undefined && onReplaceToken !== undefined;
  const slotRestart = token ? parseSlotRestartToken(token) : null;
  const canEditRestart = slotRestart !== null && onReplaceToken !== undefined;
  const [waitEditorOpen, setWaitEditorOpen] = useState(false);
  const [waitDraft, setWaitDraft] = useState("");
  const waitInputRef = useRef<HTMLInputElement>(null);
  const validWait = /^\d+$/.test(waitDraft) && Number.isSafeInteger(Number(waitDraft));
  const isTargetSwitch = onStartInsertion !== undefined && isRecorderTargetSwitchToken(token ?? "");
  const hasQuickControls = canEdit || isTargetSwitch;
  const cursorClass = isDraggable
    ? "cursor-grab active:cursor-grabbing"
    : onRemove
      ? "cursor-pointer"
      : "cursor-default";

  return (
    <div
      className={clsx(
        "editor-round-chip text-xs sm:text-sm font-medium select-none whitespace-nowrap",
        cursorClass,
        onRemove && "pr-1.5",
        hasQuickControls && "md:!gap-0.5 md:!pr-1.5",
        isTargetSwitch && "max-md:!p-0",
        isInsertionAnchor && "ring-2 ring-blue-500 ring-offset-1",
        className,
      )}
      data-variant={variant}
      data-editable={canEdit || undefined}
      {...(draggableAttributes ?? {})}
      {...(draggableListeners ?? {})}
    >
      {(hasQuickControls || canEditWait || canEditRestart) && (
        <span
          className={isTargetSwitch ? "inline-flex md:hidden" : "inline-flex"}
          onClick={(event) => event.stopPropagation()}
          onMouseDown={stopDragFromPopover}
          onTouchStart={stopDragFromPopover}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === " ") {
              event.stopPropagation();
            }
          }}
        >
          <Popover2
            minimal
            usePortal
            placement="bottom-start"
            targetProps={{ className: "!inline-flex" }}
            isOpen={canEditWait ? waitEditorOpen : undefined}
            autoFocus={canEditWait ? false : undefined}
            onOpened={canEditWait ? () => {
              if (window.matchMedia?.("(min-width: 768px)")?.matches) {
                waitInputRef.current?.focus({ preventScroll: true });
                waitInputRef.current?.select();
              }
            } : undefined}
            onInteraction={
              canEditWait
                ? (open) => {
                    if (open) {
                      setWaitDraft(waitMs);
                    }
                    setWaitEditorOpen(open);
                  }
                : undefined
            }
            content={canEditWait ? (
              <form
                noValidate
                aria-label="编辑等待时间"
                className="flex items-center gap-2 p-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (validWait) {
                    onReplaceToken(`额外:等待:${Number(waitDraft)}`);
                    setWaitEditorOpen(false);
                  }
                }}
              >
                <InputGroup
                  inputRef={waitInputRef}
                  type="number"
                  inputMode="numeric"
                  min={0}
                  step={1000}
                  className="w-24 max-md:[&_.bp4-input]:!text-base"
                  aria-label="等待时间（毫秒）"
                  value={waitDraft}
                  onChange={(event) => setWaitDraft(event.currentTarget.value)}
                />
                <span className="text-xs">毫秒</span>
                <Button type="submit" small className="!font-normal" disabled={!validWait}>
                  保存
                </Button>
              </form>
            ) : canEditRestart ? (
              <div role="group" aria-label="切换重开号位" className="flex items-center gap-0.5 p-1 text-sm">
                {SLOT_KEYS.map((slot) => (
                  <button
                    key={slot}
                    type="button"
                    aria-label={`${slot} 号位`}
                    aria-pressed={slot === slotRestart.slot}
                    className={clsx(
                      Classes.POPOVER_DISMISS,
                      "min-h-7 min-w-7 rounded px-1.5",
                      slot === slotRestart.slot
                        ? "bg-[color-mix(in_srgb,var(--maayuan-accent,#8b5cf6)_18%,transparent)]"
                        : "hover:bg-black/5 dark:hover:bg-white/10",
                    )}
                    onClick={() => onReplaceToken(`重开:检测${slot}号位${slotRestart.condition}`)}
                  >
                    {slot}
                  </button>
                ))}
              </div>
            ) : (
              <div
                role="group"
                aria-label={canEdit ? "选择动作类型" : "目标切换操作"}
                className="flex items-center gap-0.5 p-1 text-sm [&>button]:min-h-7 [&>button]:min-w-7 [&>button]:rounded [&>button]:px-1.5"
              >
                {canEdit && BASIC_ACTION_OPTIONS.map(({ value, label, menuLabel }) => (
                  <button
                    key={value}
                    type="button"
                    aria-label={menuLabel}
                    aria-pressed={value === basicAction.symbol}
                    className={clsx(
                      Classes.POPOVER_DISMISS,
                      value === basicAction.symbol
                        ? "bg-[color-mix(in_srgb,var(--maayuan-accent,#8b5cf6)_18%,transparent)]"
                        : "hover:bg-black/5 dark:hover:bg-white/10",
                    )}
                    onClick={() => onReplaceToken(`${basicAction.slot}${value}`)}
                  >
                    {label}
                  </button>
                ))}
                {onStartInsertion && (
                  <button
                    type="button"
                    className={clsx(
                      Classes.POPOVER_DISMISS,
                      "font-bold hover:bg-black/5 dark:hover:bg-white/10 md:hidden",
                    )}
                    aria-label="在此动作后插入"
                    title="在此动作后插入"
                    onClick={onStartInsertion}
                  >
                    ＋
                  </button>
                )}
                {onRemove && (
                  <button
                    type="button"
                    aria-label="移除此动作"
                    className={clsx(
                      Classes.POPOVER_DISMISS,
                      "hover:bg-red-500/10 hover:text-red-600 md:hidden",
                    )}
                    onClick={onRemove}
                  >
                    删
                  </button>
                )}
              </div>
            )}
          >
            <button
              type="button"
              className={clsx(
                "text-inherit hover:underline focus-visible:ring-2 focus-visible:ring-blue-300",
                hasQuickControls && "editor-round-chip-edit-trigger md:!pr-0.5",
              )}
              aria-label={
                canEditWait
                  ? `编辑等待：${label}`
                  : canEditRestart
                    ? `编辑重开号位：${label}`
                    : canEdit
                      ? `编辑动作：${label}`
                      : `目标切换操作：${label}`
              }
            >
              {label}
            </button>
          </Popover2>
        </span>
      )}
      {!canEdit && !canEditWait && !canEditRestart && (
        <span className={clsx("truncate", isTargetSwitch && "hidden md:inline")}>{label}</span>
      )}
      {(onRemove || (hasQuickControls && onStartInsertion)) && (
        <span
          className={clsx(
            "items-center gap-0.5",
            hasQuickControls ? "hidden md:inline-flex" : "ml-2 inline-flex",
          )}
          onClick={(event) => event.stopPropagation()}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === " ") {
              event.stopPropagation();
            }
          }}
        >
          {hasQuickControls && onStartInsertion && (
            <button
              type="button"
              className="inline-flex h-5 w-5 flex-none items-center justify-center rounded-full bg-white/60 font-bold hover:bg-white focus-visible:ring-2 focus-visible:ring-blue-300 dark:bg-slate-700/70"
              aria-label={`在此动作后插入：${label}`}
              title="在此动作后插入"
              onClick={onStartInsertion}
            >
              ＋
            </button>
          )}
          {onRemove && (
            <button
              type="button"
              className="inline-flex h-5 w-5 flex-none items-center justify-center rounded-full bg-white/60 text-slate-500 transition hover:bg-white hover:text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-300 dark:bg-slate-700/70 dark:hover:bg-slate-600/80 dark:text-slate-200"
              onClick={onRemove}
              aria-label="移除此动作"
            >
              <Icon icon="small-cross" iconSize={12} />
            </button>
          )}
        </span>
      )}
    </div>
  );
};

function defaultFormState(): RoundFormState {
  return {
    slot: "1",
    basicAction: "普",
    extraType: "wait",
    extraSlot: "1",
    extraAction: "普",
    waitMs: String(DEFAULT_WAIT_MS),
    restartType: "full",
    restartSlot: "1",
  };
}

function cloneRoundActions(source: RoundActionsInput): RoundActionsInput {
  const result: RoundActionsInput = {};
  for (const [round, actions] of Object.entries(source)) {
    result[round] = actions.map((entry) => [...entry]);
  }
  return result;
}

// 根据现有回合顺序，重新从 1 开始连续编号
function reindexRoundActions(input: RoundActionsInput): RoundActionsInput {
  const sorted = Object.entries(input)
    .sort(([a], [b]) => Number(a) - Number(b))
    .map(([, actions]) => actions);

  const result: RoundActionsInput = {};
  for (let i = 0; i < sorted.length; i += 1) {
    // 保持不可变：复制每个 entry
    result[String(i + 1)] = (sorted[i] ?? []).map((entry) => [...entry]);
  }
  return result;
}

function normalizeRoundActions(input: RoundActionsInput): RoundActionsInput {
  const cleaned: RoundActionsInput = {};
  Object.entries(input)
    .sort(([a], [b]) => Number(a) - Number(b))
    .forEach(([round, actions]) => {
      const filtered = actions
        .map((entry) => entry.filter((token) => token.trim()) as string[])
        .filter((entry) => entry.length > 0);
      cleaned[round] = filtered.length > 0 ? filtered : [];
    });
  return cleaned;
}

export const ActionEditor: FC<ActionEditorProps> = ({ className }) => {
  const actions = useAtomValue(editorAtoms.actions);
  const operation = useAtomValue(editorAtoms.operation);
  const operationBase = useAtomValue(editorAtoms.operationBase);
  const edit = useEdit();

  const slotAssignments: MappingOptions["slotAssignments"] = useMemo(() => {
    const result: MappingOptions["slotAssignments"] = {};
    const candidates = operation.opers ?? [];
    for (let i = 0; i < Math.min(5, candidates.length); i += 1) {
      const oper = candidates[i];
      if (oper?.name) {
        result[i + 1] = { name: oper.name };
      }
    }
    return result;
  }, [operation.opers]);

  const recorderMeta = useMemo(
    () => parseRecorderMeta(operationBase.recorderMeta),
    [operationBase.recorderMeta],
  );
  const [roundActions, setRoundActions] = useState<RoundActionsInput>(() =>
    hydrateRoundActionsWithRecorderMeta(
      editorActionsToRoundActions(actions),
      recorderMeta,
    ),
  );
  const roundKeys = useMemo(
    () => Object.keys(roundActions).sort((a, b) => Number(a) - Number(b)),
    [roundActions],
  );
  const numericRoundKeys = useMemo(
    () => roundKeys.map((key) => Number(key)).sort((a, b) => a - b),
    [roundKeys],
  );
  const [loopRange, setLoopRange] = useState(() => ({ start: 1, end: 1 }));
  const hasRounds = numericRoundKeys.length > 0;
  const minRound = hasRounds ? numericRoundKeys[0] : 1;
  const maxRound = hasRounds ? numericRoundKeys[numericRoundKeys.length - 1] : 1;
  const loopStart = loopRange.start;
  const loopEnd = loopRange.end;
  const [roundForms, setRoundForms] = useState<Record<string, RoundFormState>>(() => {
    const initial: Record<string, RoundFormState> = {};
    roundKeys.forEach((key) => {
      initial[key] = defaultFormState();
    });
    return initial;
  });
  const [viewMode, setViewMode] = useState<ActionViewMode>("round");
  const [restartExpanded, setRestartExpanded] = useState(false);
  const [globalWaitMs, setGlobalWaitMs] = useState<string | null>(null);
  const [insertionPoint, setInsertionPoint] = useState<InsertionPoint | null>(null);
  const activeInsertion =
    insertionPoint &&
    roundActions[insertionPoint.roundKey]?.[insertionPoint.index]?.[0] === insertionPoint.token
      ? insertionPoint
      : null;

  useEffect(() => {
    if (insertionPoint && !activeInsertion) {
      setInsertionPoint(null);
    }
  }, [activeInsertion, insertionPoint]);

  const sensors = useSensors(
    useSensor(MouseSensor, {
      activationConstraint: { distance: 5 },
    }),
    useSensor(TouchSensor, {
      activationConstraint: { delay: 200, tolerance: 5 },
    }),
  );

  useEffect(() => {
    // 从 EditorAction 同步到回合视图时，先清洗与重算，确保回合序号始终为 1..N 连续编号
    const original = hydrateRoundActionsWithRecorderMeta(
      editorActionsToRoundActions(actions),
      recorderMeta,
    );
    const normalized = normalizeRoundActions(original);
    const reindexed = reindexRoundActions(normalized);

    setRoundActions((prev) => isEqual(prev, reindexed) ? prev : reindexed);

    // 若检测到存在跳号/重复号导致的重算，则回写到全局 actions，保证“首次打开/导入”后立即修正
    if (!isEqual(normalized, reindexed)) {
      edit((get, set) => {
        const base = get(editorAtoms.operationBase);
        set(editorAtoms.operationBase, {
          ...base,
          recorderMeta: syncRecorderMetaFromRoundActions(
            parseRecorderMeta(base.recorderMeta),
            reindexed,
          ),
        });
        set(editorAtoms.actions, roundActionsToEditorActions(reindexed, { slotAssignments }));
        return {
          action: "round-actions-reindex",
          desc: "重算回合序号（导入/打开）",
        };
      });
    }
  }, [actions, edit, recorderMeta, slotAssignments]);

  useEffect(() => {
    setRoundForms((prev) => {
      const next: Record<string, RoundFormState> = {};
      roundKeys.forEach((key) => {
        next[key] = { ...defaultFormState(), ...(prev[key] ?? {}) };
      });
      return next;
    });
  }, [roundKeys]);

  useEffect(() => {
    if (!hasRounds) {
      setLoopRange((prev) => {
        if (prev.start === 1 && prev.end === 1) {
          return prev;
        }
        return { start: 1, end: 1 };
      });
      return;
    }
    setLoopRange((prev) => {
      const nextStart = clampNumber(prev.start, minRound, maxRound);
      const nextEnd = clampNumber(Math.max(nextStart, prev.end), minRound, maxRound);
      if (nextStart === prev.start && nextEnd === prev.end) {
        return prev;
      }
      return { start: nextStart, end: nextEnd };
    });
  }, [hasRounds, maxRound, minRound]);

  const applyRoundActions = useCallback(
    (
      updater: (current: RoundActionsInput) => RoundActionsInput,
      metaPatch?: RecorderMetaPatch,
    ) => {
      setRoundActions((prev) => {
        const cloned = cloneRoundActions(prev);
        const normalized = normalizeRoundActions(updater(cloned));
        const reindexed = reindexRoundActions(normalized);
        const actionsChanged = !isEqual(prev, reindexed);

        if (!actionsChanged && metaPatch === undefined) {
          return prev;
        }
        edit((get, set) => {
          const base = get(editorAtoms.operationBase);
          const currentRecorderMeta = parseRecorderMeta(base.recorderMeta);
          const nextRecorderMeta = syncRecorderMetaFromRoundActions(
            currentRecorderMeta,
            reindexed,
            metaPatch,
          );

          if (!actionsChanged && isEqual(currentRecorderMeta, nextRecorderMeta)) {
            return {
              action: "skip",
              desc: "Skip checkpoint",
            };
          }

          set(editorAtoms.operationBase, {
            ...base,
            recorderMeta: nextRecorderMeta,
          });
          if (actionsChanged) {
            set(
              editorAtoms.actions,
              roundActionsToEditorActions(reindexed, {
                slotAssignments,
              }),
            );
          }
          return {
            action: "round-actions-update",
            desc: "更新回合动作（含自动重算序号）",
          };
        });
        return actionsChanged ? reindexed : prev;
      });
    },
    [edit, slotAssignments],
  );

  const updateForm = useCallback((roundKey: string, patch: Partial<RoundFormState>) => {
    setRoundForms((prev) => ({
      ...prev,
      [roundKey]: {
        ...prev[roundKey],
        ...patch,
      },
    }));
  }, []);

  const handleToggleGlobalWait = () => {
    if (globalWaitMs === null) {
      const firstRoundForm = roundForms[roundKeys[0]];
      setGlobalWaitMs(firstRoundForm?.waitMs ?? String(DEFAULT_WAIT_MS));
      return;
    }

    setRoundForms((prev) =>
      Object.fromEntries(
        roundKeys.map((key) => [
          key,
          { ...(prev[key] ?? defaultFormState()), waitMs: globalWaitMs },
        ]),
      ),
    );
    setGlobalWaitMs(null);
  };

  const handleLoopRangeChange = useCallback(
    (field: "start" | "end", nextValue: number) => {
      if (!hasRounds) {
        return;
      }
      if (!Number.isFinite(nextValue)) {
        return;
      }
      setLoopRange((prev) => {
        if (field === "start") {
          const nextStart = clampNumber(nextValue, minRound, maxRound);
          const nextEnd = clampNumber(Math.max(nextStart, prev.end), nextStart, maxRound);
          if (nextStart === prev.start && nextEnd === prev.end) {
            return prev;
          }
          return { start: nextStart, end: nextEnd };
        }
        const nextEnd = clampNumber(nextValue, minRound, maxRound);
        const baseStart = clampNumber(prev.start, minRound, maxRound);
        const nextStart = clampNumber(baseStart, minRound, nextEnd);
        if (nextStart === prev.start && nextEnd === prev.end) {
          return prev;
        }
        return { start: nextStart, end: nextEnd };
      });
    },
    [hasRounds, maxRound, minRound],
  );

  const handleGenerateLoop = useCallback(() => {
    if (!hasRounds) {
      AppToaster.show({ message: "请先添加至少一个回合", intent: "danger" });
      return;
    }
    const start = loopStart;
    const end = loopEnd;
    if (start > end) {
      AppToaster.show({ message: "起始回合不能大于结束回合", intent: "danger" });
      return;
    }
    const missingRounds: number[] = [];
    for (let round = start; round <= end; round += 1) {
      if (!Object.prototype.hasOwnProperty.call(roundActions, String(round))) {
        missingRounds.push(round);
      }
    }
    if (missingRounds.length > 0) {
      AppToaster.show({
        message: `回合 ${missingRounds.join(", ")} 未设置，无法生成循环`,
        intent: "danger",
      });
      return;
    }
    const templateLength = end - start + 1;
    const currentMax = maxRound;
    const targetEnd = currentMax + templateLength;
    if (targetEnd > ROUND_LIMIT) {
      AppToaster.show({
        message: `复制后将超过 ${ROUND_LIMIT} 回合限制`,
        intent: "danger",
      });
      return;
    }
    applyRoundActions((current) => {
      const next = cloneRoundActions(current);
      for (let offset = 0; offset < templateLength; offset += 1) {
        const sourceKey = String(start + offset);
        const targetKey = String(currentMax + offset + 1);
        const sourceEntries = next[sourceKey] ?? [];
        next[targetKey] = sourceEntries.map((entry) => [...entry]);
      }
      return next;
    });
    AppToaster.show({
      message: `已复制第${start}~${end}回合至第${currentMax + 1}~${targetEnd}回合`,
      intent: "success",
    });
  }, [applyRoundActions, hasRounds, loopEnd, loopStart, maxRound, roundActions]);

  const handleAddRound = useCallback(() => {
    applyRoundActions((current) => {
      const next = cloneRoundActions(current);
      const numbers = Object.keys(next).map((key) => Number(key));
      const nextRound = numbers.length ? Math.max(...numbers) + 1 : 1;
      next[String(nextRound)] = [];
      return next;
    });
  }, [applyRoundActions]);

  const handleAddFullRestartToAllRounds = useCallback(() => {
    const rounds = Object.values(roundActions);
    if (rounds.length === 0) {
      return;
    }
    const skipped = rounds.filter(hasFullRestart).length;
    const added = rounds.length - skipped;

    if (added === 0) {
      AppToaster.show({ message: "所有回合都已有全灭重开" });
      return;
    }

    applyRoundActions((current) => {
      for (const entries of Object.values(current)) {
        if (!hasFullRestart(entries)) {
          entries.push([FULL_RESTART_TOKEN]);
        }
      }
      return current;
    });
    AppToaster.show({
      message: `已为 ${added} 个回合添加全灭重开${skipped ? `，跳过 ${skipped} 个已有回合` : ""}`,
      intent: "success",
    });
  }, [applyRoundActions, roundActions]);

  const handleRemoveFullRestartFromAllRounds = useCallback(() => {
    const affectedRounds = Object.values(roundActions).filter(hasFullRestart).length;
    if (affectedRounds === 0) {
      return;
    }

    setInsertionPoint(null);
    applyRoundActions((current) =>
      Object.fromEntries(
        Object.entries(current).map(([round, entries]) => [
          round,
          entries.filter(([token]) => token !== FULL_RESTART_TOKEN),
        ]),
      ),
    );
    AppToaster.show({
      message: `已移除 ${affectedRounds} 个回合的全灭重开`,
      intent: "success",
    });
  }, [applyRoundActions, roundActions]);

  const handleRemoveRound = useCallback(
    (roundKey: string) => {
      setInsertionPoint(null);
      applyRoundActions((current) => {
        const next = cloneRoundActions(current);
        delete next[roundKey];
        // 删除后重新编号，确保后续回合序号依次递减 1
        return reindexRoundActions(next);
      });
    },
    [applyRoundActions],
  );

  const startInsertion = (roundKey: string, index: number, token: string) => {
    setInsertionPoint({ roundKey, index, token, position: "after" });
    document.getElementById(`round-action-controls-${roundKey}`)?.scrollIntoView?.({
      behavior: "smooth",
      block: "center",
    });
  };

  const handleAddToken = useCallback(
    (roundKey: string, token: string) => {
      const insertion = activeInsertion?.roundKey === roundKey ? activeInsertion : null;
      const insertOffset = insertion?.position === "before" ? 0 : 1;
      const insertIndex = insertion ? insertion.index + insertOffset : (roundActions[roundKey]?.length ?? 0);
      const followingEntries = isRecorderTargetSwitchToken(token)
        ? roundKeys.flatMap((key) =>
            Number(key) < Number(roundKey) ? [] : roundActions[key].slice(key === roundKey ? insertIndex : 0),
          )
        : [];
      applyRoundActions((current) => {
        const round = current[roundKey] ?? [];
        if (insertion && round[insertion.index]?.[0] !== insertion.token) {
          return current;
        }
        const index = insertion ? insertIndex : round.length;
        const nextRound = [...round];
        nextRound.splice(index, 0, [token]);
        return { ...current, [roundKey]: nextRound };
      });
      if (
        followingEntries.some(([action, ...metadata]) =>
          isRecorderAttackToken(action) &&
          metadata.some(isRecorderExplicitTargetMetadata),
        )
      ) {
        AppToaster.show(
          {
            intent: "warning",
            message: "后续动作已有指定目标，请查看「快速编辑」页面，确认敌方目标。",
          },
          "manual-target-switch",
        );
      }
      if (insertion) {
        setInsertionPoint(
          insertion.position === "before"
            ? { ...insertion, index: insertIndex + 1 }
            : { ...insertion, index: insertIndex, token },
        );
      }
    },
    [activeInsertion, applyRoundActions, roundActions, roundKeys],
  );

  const handleReplaceToken = useCallback(
    (roundKey: string, index: number, token: string, replacement: string) => {
      if (token === replacement) {
        return;
      }
      applyRoundActions((current) => {
        const entry = current[roundKey]?.[index];
        if (!entry || entry[0] !== token) {
          return current;
        }
        const round = [...current[roundKey]];
        round[index] = [replacement, ...entry.slice(1)];
        return { ...current, [roundKey]: round };
      });
      setInsertionPoint((point) =>
        point?.roundKey === roundKey && point.index === index && point.token === token
          ? { ...point, token: replacement }
          : point,
      );
    },
    [applyRoundActions],
  );

  const handleRemoveToken = useCallback(
    (roundKey: string, index: number) => {
      setInsertionPoint((point) =>
        point?.roundKey === roundKey && index <= point.index ? null : point,
      );
      applyRoundActions((current) => {
        const next = cloneRoundActions(current);
        const list = next[roundKey] ?? [];
        next[roundKey] = list.filter((_, i) => i !== index);
        if (next[roundKey].length === 0) {
          delete next[roundKey];
        }
        return next;
      });
    },
    [applyRoundActions],
  );

  const handleRecorderChange = useCallback(
    (next: RoundActionsInput, metaPatch?: RecorderMetaPatch) => {
      setInsertionPoint(null);
      applyRoundActions(() => next, metaPatch);
    },
    [applyRoundActions],
  );

  const handleAddBasicAction = useCallback(
    (roundKey: string, action?: RoundFormState["basicAction"]) => {
      const form = roundForms[roundKey] ?? defaultFormState();
      const actionSymbol = action ?? form.basicAction;
      if (actionSymbol !== form.basicAction) {
        updateForm(roundKey, { basicAction: actionSymbol });
      }
      const token = `${form.slot}${actionSymbol}`;
      handleAddToken(roundKey, token);
    },
    [handleAddToken, roundForms, updateForm],
  );

  const handleAddExtraAction = useCallback(
    (roundKey: string) => {
      const form = roundForms[roundKey] ?? defaultFormState();
      switch (form.extraType) {
        case "wait": {
          const duration = Number.parseInt(globalWaitMs ?? form.waitMs, 10);
          const waitMs = Number.isFinite(duration) ? Math.max(0, duration) : DEFAULT_WAIT_MS;
          handleAddToken(roundKey, "额外:等待:" + waitMs);
          break;
        }
        case "lvbu":
          handleAddToken(roundKey, "额外:吕布");
          break;
        case "auto":
          handleAddToken(roundKey, "额外:开自动");
          break;
        case "sp":
          handleAddToken(roundKey, "额外:史子眇sp");
          break;
        case "interaction":
          handleAddToken(roundKey, "额外:关卡内互动");
          break;
        default:
          break;
      }
    },
    [globalWaitMs, handleAddToken, roundForms],
  );

  const handleAddRestartAction = useCallback(
    (roundKey: string, restartType?: RoundFormState["restartType"]) => {
      const form = roundForms[roundKey] ?? defaultFormState();
      const slot = form.restartSlot || "1";
      let token: string;
      switch (restartType ?? form.restartType) {
        case "manual":
          token = "重开:左上角";
          break;
        case "orange":
          token = "重开:无橙星";
          break;
        case "purple":
          token = "重开:无紫星";
          break;
        case "blue":
          token = "重开:无蓝星";
          break;
        case "down":
          token = "重开:检测" + slot + "号位阵亡";
          break;
        case "retreat":
          token = "重开:检测" + slot + "号位退场";
          break;
        case "dragon":
          token = "重开:检测" + slot + "号位龙气";
          break;
        case "bird":
          token = "重开:检测" + slot + "号位鹦鹉";
          break;
        default:
          token = FULL_RESTART_TOKEN;
          break;
      }
      handleAddToken(roundKey, token);
    },
    [handleAddToken, roundForms],
  );

  const handleSelectSpy = useCallback(
    (roundKey: string, slot: string) => {
      updateForm(roundKey, { slot, extraSlot: slot, restartSlot: slot });
    },
    [updateForm],
  );

  const formatTokenLabel = useCallback(
    (rawToken: string) => {
      const token = rawToken.trim();
      if (!token) {
        return "未设定动作";
      }

      const buildSlotLabel = (slot: number, actionLabel?: string) => {
        const name = slotAssignments?.[slot]?.name?.trim();
        const prefix = name ? `${slot}号位·${name}` : `${slot}号位`;
        return actionLabel ? `${prefix}（${actionLabel}）` : prefix;
      };

      const baseMatch = token.match(/^(\d)([普大下]|sp)$/);
      if (baseMatch) {
        const slot = Number(baseMatch[1]);
        const actionSymbol = baseMatch[2] as RoundFormState["basicAction"];
        const actionLabel = BASIC_ACTION_LABEL_MAP[actionSymbol];
        return buildSlotLabel(slot, actionLabel);
      }

      if (token.startsWith("额外:")) {
        const extraPayload = token.slice("额外:".length);
        const againMatch = extraPayload.match(/^([1-5])([普大下]|sp)$/);
        if (againMatch) {
          const actionSymbol = againMatch[2] as RoundFormState["basicAction"];
          return "再动·" + BASIC_ACTION_LABEL_MAP[actionSymbol];
        }

        if (extraPayload.startsWith("等待:")) {
          const wait = extraPayload.split(":")[1] ?? "";
          return "等待 " + wait + "ms";
        }

        if (extraPayload === "左侧目标") {
          return "切换左侧目标";
        }
        if (extraPayload === "右侧目标") {
          return "切换右侧目标";
        }
        if (extraPayload === "吕布") {
          return "吕布切换";
        }
        if (extraPayload === "开自动") {
          return "开启自动";
        }
        if (extraPayload === "史子眇sp") {
          return "史子眇sp";
        }
        if (extraPayload === "关卡内互动") {
          return "关卡内互动";
        }

        return extraPayload;
      }

      if (token.startsWith("重开:")) {
        if (token === "重开:无橙星") {
          return "无橙星重开";
        }
        if (token === "重开:无紫星") {
          return "无紫星重开";
        }
        if (token === "重开:无蓝星") {
          return "无蓝星重开";
        }
        if (token.startsWith("重开:检测")) {
          return token.replace("重开:", "");
        }
        const type = token.split(":")[1];
        return type === "左上角" ? "左上角重开" : "全灭重开";
      }

      return token;
    },
    [slotAssignments],
  );

  const formatTokenSummary = useCallback((rawToken: string) => {
    const token = rawToken.trim();
    if (!token) {
      return "未设定";
    }

    const baseMatch = token.match(/^(\d)([普大下]|sp)$/);
    if (baseMatch) {
      const actionSymbol = baseMatch[2] as RoundFormState["basicAction"];
      return BASIC_ACTION_LABEL_MAP[actionSymbol];
    }

    if (token.startsWith("额外:")) {
      const extraPayload = token.slice("额外:".length);
      const againMatch = extraPayload.match(/^(\d)([普大下]|sp)$/);
      if (againMatch) {
        const actionSymbol = againMatch[2] as RoundFormState["basicAction"];
        return `额外·${BASIC_ACTION_LABEL_MAP[actionSymbol]}`;
      }

      if (extraPayload.startsWith("等待:")) {
        const wait = extraPayload.split(":")[1] ?? "";
        return `等待 ${wait}ms`;
      }

      if (extraPayload === "左侧目标") {
        return "切换左侧目标";
      }
      if (extraPayload === "右侧目标") {
        return "切换右侧目标";
      }
      if (extraPayload === "吕布") {
        return "吕布切换";
      }
      if (extraPayload === "开自动") {
        return "开启自动";
      }
      if (extraPayload === "史子眇sp") {
        return "史子眇sp";
      }
      if (extraPayload === "关卡内互动") {
        return "关卡内互动";
      }

      return extraPayload;
    }

    if (token === "重开:无橙星") {
      return "无橙星";
    }
    if (token === "重开:无紫星") {
      return "无紫星";
    }
    if (token === "重开:无蓝星") {
      return "无蓝星";
    }
    if (token === "重开:左上角") {
      return "左上角重开";
    }
    if (token === FULL_RESTART_TOKEN) {
      return "全灭重开";
    }
    if (token.startsWith("重开:检测")) {
      return token.replace("重开:", "");
    }

    return token;
  }, []);

  const handleDragEnd = useCallback(
    (event: DragEndEvent) => {
      const { active, over } = event;
      if (!over || active.id === over.id) {
        return;
      }
      const activeType = active.data.current?.type as string | undefined;

      if (activeType === "round") {
        const activeKey = active.data.current?.roundKey as string | undefined;
        const overKey =
          (over.data.current?.roundKey as string | undefined) ||
          (typeof over.id === "string" ? over.id : undefined);
        if (!activeKey || !overKey) {
          return;
        }
        const fromIndex = roundKeys.indexOf(activeKey);
        const toIndex = roundKeys.indexOf(overKey);
        if (fromIndex === -1 || toIndex === -1 || fromIndex === toIndex) {
          return;
        }
        const reorderedKeys = arrayMove(roundKeys, fromIndex, toIndex);
        const mappings = reorderedKeys.map((oldKey, idx) => ({
          oldKey,
          newKey: String(idx + 1),
        }));

        setInsertionPoint(null);
        setRoundForms((prev) => {
          const next: Record<string, RoundFormState> = {};
          mappings.forEach(({ oldKey, newKey }) => {
            next[newKey] = prev[oldKey] ?? defaultFormState();
          });
          return next;
        });

        applyRoundActions((current) => {
          const next: RoundActionsInput = {};
          mappings.forEach(({ oldKey, newKey }) => {
            next[newKey] = current[oldKey] ?? [];
          });
          return next;
        });
        return;
      }

      if (activeType === "action") {
        const activeRound = active.data.current?.roundKey as string | undefined;
        const activeIndex = active.data.current?.index as number | undefined;
        const overData = over.data.current as
          | { type?: string; roundKey?: string; index?: number }
          | undefined;
        const overRound = overData?.roundKey;
        if (!activeRound || activeIndex === undefined || !overRound || activeRound !== overRound) {
          return;
        }
        const list = roundActions[activeRound] ?? [];
        if (list.length <= 1) {
          return;
        }
        let overIndex = overData?.index;
        if (overData?.type === "round-action-container") {
          overIndex = list.length - 1;
        }
        if (overIndex === undefined) {
          return;
        }
        const targetIndex = Math.max(0, Math.min(overIndex, list.length - 1));
        if (targetIndex === activeIndex) {
          return;
        }
        setInsertionPoint((point) => (point?.roundKey === activeRound ? null : point));
        applyRoundActions((current) => {
          const source = current[activeRound] ?? [];
          if (
            activeIndex < 0 ||
            activeIndex >= source.length ||
            targetIndex < 0 ||
            targetIndex >= source.length
          ) {
            return current;
          }
          const reordered = arrayMove(source, activeIndex, targetIndex);
          return {
            ...current,
            [activeRound]: reordered,
          };
        });
      }
    },
    [applyRoundActions, roundActions, roundKeys, setRoundForms],
  );

  const renderRestartSlot = (roundKey: string, slot: string) => (
    <HTMLSelect
      aria-label="重开检测号位"
      value={slot}
      onChange={(e) => updateForm(roundKey, { restartSlot: e.currentTarget.value })}
    >
      {SLOT_OPTIONS.map((value) => (
        <option key={value} value={value}>
          {value} 号位
        </option>
      ))}
    </HTMLSelect>
  );

  const renderActionControls = (roundKey: string, form: RoundFormState, compact = false) => (
    <div
      id={`round-action-controls-${roundKey}`}
      className={clsx("flex flex-wrap items-stretch gap-x-4", compact ? "gap-y-2 md:gap-y-4" : "gap-y-4")}
    >
      {activeInsertion?.roundKey === roundKey && (
        <div className="flex basis-full items-center gap-2">
          <span role="status" className="inline-flex shrink-0 items-center gap-0.5 whitespace-nowrap text-sm font-normal leading-none">
            <span>在第 {activeInsertion.index + 1} 个动作</span>
            <button
              type="button"
              className="inline-grid h-6 w-6 shrink-0 place-items-center rounded border border-zinc-300/60 bg-zinc-100/50 p-0 text-center text-sm font-normal leading-none text-zinc-700 hover:bg-zinc-200/60 dark:border-zinc-600/60 dark:bg-zinc-800/50 dark:text-zinc-200 dark:hover:bg-zinc-700/60"
              aria-label={activeInsertion.position === "after" ? "切换为在动作前插入" : "切换为在动作后插入"}
              onClick={() => setInsertionPoint((point) => point && {
                ...point,
                position: point.position === "after" ? "before" : "after",
              })}
            >
              {activeInsertion.position === "after" ? "后" : "前"}
            </button>
            <span>插入</span>
          </span>
          <Button
            type="button"
            small
            minimal
            className="shrink-0 whitespace-nowrap !font-bold"
            onClick={() => setInsertionPoint(null)}
          >
            结束插入
          </Button>
        </div>
      )}
      <div className="flex max-w-full min-w-0 items-stretch gap-6 overflow-x-auto sm:gap-5">
        <div className="flex flex-none flex-col gap-2">
          <div className="text-sm font-medium">目标切换</div>
          <div className="flex grow items-center">
            <div className="flex gap-1.5 sm:gap-2" role="group" aria-label="切换目标">
              <Button
                type="button"
                small
                outlined
                className={ROUND_ACTION_BUTTON_CLASS}
                aria-label="切换至左侧目标"
                title="切换至左侧目标"
                onClick={() => handleAddToken(roundKey, "额外:左侧目标")}
              >
                ←
              </Button>
              <Button
                type="button"
                small
                outlined
                className={ROUND_ACTION_BUTTON_CLASS}
                aria-label="切换至右侧目标"
                title="切换至右侧目标"
                onClick={() => handleAddToken(roundKey, "额外:右侧目标")}
              >
                →
              </Button>
            </div>
          </div>
        </div>
        <div className="flex flex-none flex-col gap-2">
          <div className="text-sm font-medium">基础动作</div>
          <div className="flex grow items-center gap-1.5 sm:gap-2">
            <HTMLSelect
              aria-label="基础动作号位"
              value={form.slot}
              onChange={(e) => updateForm(roundKey, { slot: e.currentTarget.value })}
            >
              {SLOT_OPTIONS.map((value) => (
                <option key={value} value={value}>
                  {value}号位
                </option>
              ))}
            </HTMLSelect>
            <div className="flex gap-1.5 sm:gap-2">
              {BASIC_ACTION_OPTIONS.map((option) => {
                const isActive = form.basicAction === option.value;
                return (
                  <Button
                    key={option.value}
                    small
                    outlined={!isActive}
                    intent={isActive ? "primary" : undefined}
                    className={ROUND_ACTION_BUTTON_CLASS}
                    onClick={() => handleAddBasicAction(roundKey, option.value)}
                  >
                    {option.label}
                  </Button>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      <div className="flex max-w-full min-w-0 flex-col gap-2 max-md:basis-full">
        <div className="text-sm font-medium">额外操作</div>
        <div className="flex grow flex-wrap content-center items-center gap-1.5 sm:gap-2">
          <HTMLSelect
            className={
              form.extraType === "wait" ? "max-sm:w-24 max-sm:[&_select]:w-full" : undefined
            }
            value={form.extraType}
            onChange={(e) =>
              updateForm(roundKey, {
                extraType: e.currentTarget.value as RoundFormState["extraType"],
              })
            }
          >
            {EXTRA_TYPES.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </HTMLSelect>
          {form.extraType === "wait" && (
            <InputGroup
              className="w-20 flex-none max-sm:[&_.bp4-input]:!px-2 sm:w-[120px]"
              value={globalWaitMs ?? form.waitMs}
              onChange={(e) => {
                const waitMs = e.currentTarget.value;
                if (globalWaitMs === null) {
                  updateForm(roundKey, { waitMs });
                } else {
                  setGlobalWaitMs(waitMs);
                }
              }}
              type="number"
              min={0}
              step={1000}
              placeholder="毫秒"
            />
          )}
          <Button
            type="button"
            small
            className="whitespace-nowrap !min-h-8 !px-2 sm:!px-3"
            onClick={() => handleAddExtraAction(roundKey)}
          >
            ＋额外
          </Button>
        </div>
      </div>

      <div className={clsx("flex min-w-0 flex-col gap-2", restartExpanded && "basis-full")}>
        <div className="flex items-center gap-2">
          <div className="text-sm font-medium">重开设置</div>
          <button
            type="button"
            className="inline-flex items-center gap-1 text-xs text-slate-600 hover:underline dark:text-slate-300"
            aria-expanded={restartExpanded}
            aria-controls={`restart-controls-${roundKey}`}
            onClick={() => setRestartExpanded((expanded) => !expanded)}
          >
            <Icon icon={restartExpanded ? "chevron-up" : "chevron-down"} size={12} />
            {restartExpanded ? "收起" : "展开"}
          </button>
        </div>
        <div
          id={`restart-controls-${roundKey}`}
          className={clsx(
            "flex grow gap-2",
            restartExpanded ? "flex-col" : "flex-wrap content-center items-center",
          )}
        >
          {restartExpanded ? (
            [
              { label: "无需指定号位", requiresSlot: false },
              { label: "按号位检测", requiresSlot: true },
            ].map(({ label, requiresSlot }) => (
              <div
                key={label}
                className="flex flex-wrap items-center gap-2"
                role="group"
                aria-label={label}
              >
                {requiresSlot && renderRestartSlot(roundKey, form.restartSlot)}
                {RESTART_TYPES.filter(
                  ({ value }) => SLOT_RESTART_TYPES.has(value) === requiresSlot,
                ).map(({ value, label }) => (
                  <Button
                    key={value}
                    type="button"
                    small
                    outlined
                    className="!font-normal"
                    onClick={() => handleAddRestartAction(roundKey, value)}
                  >
                    {label}
                  </Button>
                ))}
              </div>
            ))
          ) : (
            <>
              <HTMLSelect
                aria-label="重开类型"
                value={form.restartType}
                onChange={(e) =>
                  updateForm(roundKey, {
                    restartType: e.currentTarget.value as RoundFormState["restartType"],
                  })
                }
              >
                {RESTART_TYPES.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </HTMLSelect>
              {SLOT_RESTART_TYPES.has(form.restartType) &&
                renderRestartSlot(roundKey, form.restartSlot)}
              <Button
                type="button"
                small
                className="whitespace-nowrap !min-h-8 !px-3"
                onClick={() => handleAddRestartAction(roundKey)}
              >
                ＋重开
              </Button>
            </>
          )}
        </div>
      </div>
    </div>
  );

  return (
    <div className={clsx("px-4 pb-24 space-y-6 relative", className)}>
      <ActionEditorHeader
        viewMode={viewMode}
        onViewModeChange={(mode) => setViewMode(mode)}
        loopStart={loopStart}
        loopEnd={loopEnd}
        minRound={minRound}
        maxRound={maxRound}
        hasRounds={hasRounds}
        hasFullRestartActions={Object.values(roundActions).some(hasFullRestart)}
        globalWaitEnabled={globalWaitMs !== null}
        onLoopRangeChange={handleLoopRangeChange}
        onAddRound={handleAddRound}
        onToggleGlobalWait={handleToggleGlobalWait}
        onAddFullRestartToAllRounds={handleAddFullRestartToAllRounds}
        onRemoveFullRestartFromAllRounds={handleRemoveFullRestartFromAllRounds}
        onGenerateLoop={handleGenerateLoop}
      />

      {roundKeys.length === 0 ? (
        <Card className="card-shadow-subtle text-sm text-gray-600 dark:text-gray-400">
          当前没有任何回合动作，可点击“新增回合”开始编辑。
        </Card>
      ) : (
        <DndContext sensors={sensors} onDragEnd={handleDragEnd}>
          <SortableContext items={roundKeys}>
            <ul className="space-y-4">
              {roundKeys.map((roundKey, roundIndex) => {
                const actions = roundActions[roundKey] ?? [];
                const form = roundForms[roundKey] ?? defaultFormState();
                const actionItems = getActionSortableIds(roundKey, actions);

                if (viewMode === "round") {
                  return (
                    <Sortable
                      key={roundKey}
                      id={roundKey}
                      data={{ type: "round", roundKey, index: roundIndex }}
                      className="list-none"
                    >
                      {({ attributes, listeners }) => (
                        <Card className="card-shadow-subtle space-y-4 !p-4">
                          <div className="flex items-center justify-between">
                            <div
                              className="flex items-center gap-2 cursor-move select-none text-sm"
                              {...attributes}
                              {...listeners}
                            >
                              <Icon icon="drag-handle-vertical" />
                              <div>
                                <h4 className="text-base font-semibold">
                                  第 {Number(roundKey)} 回合
                                </h4>
                                <p className="text-xs text-gray-500 dark:text-gray-400">
                                  共 {actions.length} 个动作
                                </p>
                              </div>
                            </div>
                            <Button
                              icon="trash"
                              minimal
                              intent="danger"
                              onClick={() => handleRemoveRound(roundKey)}
                            >
                              删除回合
                            </Button>
                          </div>

                          <Droppable
                            id={`${roundKey}-actions`}
                            data={{ type: "round-action-container", roundKey }}
                            className="block"
                          >
                            <SortableContext items={actionItems}>
                              <ul className="flex flex-wrap gap-2 p-0 m-0 list-none">
                                {actions.map((entry, index) => (
                                  <Sortable
                                    key={actionItems[index]}
                                    id={actionItems[index]}
                                    data={{ type: "action", roundKey, index }}
                                    className="list-none"
                                  >
                                    {({
                                      attributes: actionAttributes,
                                      listeners: actionListeners,
                                    }) => (
                                      <RoundChip
                                        label={formatTokenLabel(entry[0] ?? "")}
                                        token={entry[0]}
                                        variant={resolveChipVariant(entry[0] ?? "")}
                                        onReplaceToken={(token) =>
                                          handleReplaceToken(roundKey, index, entry[0], token)
                                        }
                                        onStartInsertion={() =>
                                          startInsertion(roundKey, index, entry[0])
                                        }
                                        isInsertionAnchor={
                                          activeInsertion?.roundKey === roundKey &&
                                          activeInsertion.index === index
                                        }
                                        onRemove={() => handleRemoveToken(roundKey, index)}
                                        draggableAttributes={actionAttributes}
                                        draggableListeners={actionListeners}
                                        isDraggable
                                      />
                                    )}
                                  </Sortable>
                                ))}
                              </ul>
                            </SortableContext>
                            {actions.length === 0 && (
                              <span className="text-xs text-gray-500 dark:text-gray-400">
                                暂无动作，使用下方控件添加。
                              </span>
                            )}
                          </Droppable>

                          {renderActionControls(roundKey, form)}
                        </Card>
                      )}
                    </Sortable>
                  );
                }

                const { slotMap, others, errors } = groupTokensBySlotWithExtraAttribution(actions, {
                  slotAssignments: slotAssignments as any,
                });
                const assignedSlots = SLOT_OPTIONS.filter((slot) =>
                  Boolean(slotAssignments?.[Number(slot)]?.name),
                );
                const slotsWithTokens = SLOT_OPTIONS.filter(
                  (slot) => (slotMap[slot]?.length ?? 0) > 0,
                );
                const slotsToRender =
                  assignedSlots.length > 0
                    ? SLOT_OPTIONS.filter(
                        (slot) => assignedSlots.includes(slot) || slotsWithTokens.includes(slot),
                      )
                    : slotsWithTokens.length > 0
                      ? slotsWithTokens
                      : SLOT_OPTIONS;

                return (
                  <Sortable
                    key={roundKey}
                    id={roundKey}
                    data={{ type: "round", roundKey, index: roundIndex }}
                    className="list-none"
                  >
                    {({ attributes, listeners }) => (
                      <Card className="card-shadow-subtle space-y-3 !p-3 md:space-y-4 md:!p-4">
                        <div className="flex items-center justify-between">
                          <div
                            className="flex items-center gap-2 cursor-move select-none text-sm"
                            {...attributes}
                            {...listeners}
                          >
                            <Icon icon="drag-handle-vertical" />
                            <div>
                              <h4 className="text-base font-semibold">
                                第 {Number(roundKey)} 回合
                              </h4>
                              <p className="text-xs text-gray-500 dark:text-gray-400">
                                共 {actions.length} 个动作
                              </p>
                            </div>
                          </div>
                          <Button
                            icon="trash"
                            minimal
                            intent="danger"
                            onClick={() => handleRemoveRound(roundKey)}
                          >
                            删除回合
                          </Button>
                        </div>

                        <div className="space-y-3 md:space-y-4">
                          <div className="overflow-x-auto">
                            <div className="flex min-w-max gap-2 md:gap-4">
                              {slotsToRender.map((slot) => {
                                const slotNumber = Number(slot);
                                const spy = slotAssignments?.[slotNumber];
                                const tokensForSlot = slotMap[slot] ?? [];
                                const isActive = form.slot === slot;
                                const slotName = spy?.name ?? `密探 ${slot}`;
                                return (
                                  <div
                                    key={slot}
                                    role="button"
                                    aria-pressed={isActive}
                                    tabIndex={0}
                                    onClick={() => handleSelectSpy(roundKey, slot)}
                                    onKeyDown={(e) => {
                                      if (e.key === "Enter" || e.key === " ") {
                                        e.preventDefault();
                                        handleSelectSpy(roundKey, slot);
                                      }
                                    }}
                                    className={clsx(
                                      "rounded-md border p-2 cursor-pointer select-none transition-colors max-md:w-max max-md:shrink-0 md:min-w-[180px] md:p-3",
                                      isActive
                                        ? "border-blue-500 bg-blue-50 dark:border-blue-400 dark:bg-blue-500/10"
                                        : "border-gray-200 dark:border-gray-600 hover:border-blue-400 hover:bg-blue-50/40 dark:hover:border-blue-400/30",
                                    )}
                                  >
                                    <div className="min-w-0 text-sm font-semibold max-md:truncate" title={slotName}>
                                      {slotName}
                                    </div>
                                    <div className="mt-0.5 whitespace-nowrap text-xs text-gray-500 dark:text-gray-400">
                                      {slot} 号位
                                    </div>
                                    <div className="mt-1.5 flex gap-1 md:mt-2 md:flex-wrap md:gap-2">
                                      {tokensForSlot.length > 0 ? (
                                        tokensForSlot.map((entry) => {
                                          const summaryLabel = `${entry.index + 1}${formatTokenSummary(entry.token)}`;
                                          return (
                                            <RoundChip
                                              key={`${roundKey}-${slot}-${entry.index}-${entry.token}`}
                                              label={summaryLabel}
                                              token={entry.token}
                                              variant={resolveChipVariant(entry.token)}
                                              onReplaceToken={(token) =>
                                                handleReplaceToken(roundKey, entry.index, entry.token, token)
                                              }
                                              onStartInsertion={() =>
                                                startInsertion(roundKey, entry.index, entry.token)
                                              }
                                              isInsertionAnchor={
                                                activeInsertion?.roundKey === roundKey &&
                                                activeInsertion.index === entry.index
                                              }
                                              onRemove={() =>
                                                handleRemoveToken(roundKey, entry.index)
                                              }
                                              className={TABLE_ACTION_CHIP_CLASS}
                                            />
                                          );
                                        })
                                      ) : (
                                        <span className="text-xs text-gray-500 dark:text-gray-400">
                                          暂无动作
                                        </span>
                                      )}
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          </div>

                          {(others.length > 0 || (errors?.length ?? 0) > 0) && (
                            <div className="rounded-md border border-dashed border-gray-200 dark:border-gray-600 p-2 md:p-3">
                              {errors && errors.length > 0 && (
                                <div className="mb-2 text-xs font-medium text-red-600 dark:text-red-400">
                                  非法额外动作：
                                  {errors
                                    .map((e) =>
                                      e.index >= 0
                                        ? `第 ${e.index + 1} 条（${e.reason}）`
                                        : e.reason,
                                    )
                                    .join("，")}
                                </div>
                              )}
                              <div className="text-xs font-medium text-gray-600 dark:text-gray-300">
                                其他动作
                              </div>
                              <div className="mt-1.5 flex flex-wrap gap-1 md:mt-2 md:gap-2">
                                {others.map((entry) => {
                                  const summaryLabel = `${entry.index + 1}${formatTokenSummary(entry.token)}`;
                                  return (
                                    <RoundChip
                                      key={`${roundKey}-other-${entry.index}-${entry.token}`}
                                      label={summaryLabel}
                                      token={entry.token}
                                      variant={resolveChipVariant(entry.token)}
                                      onReplaceToken={(token) =>
                                        handleReplaceToken(roundKey, entry.index, entry.token, token)
                                      }
                                      onRemove={() => handleRemoveToken(roundKey, entry.index)}
                                      onStartInsertion={() =>
                                        startInsertion(roundKey, entry.index, entry.token)
                                      }
                                      isInsertionAnchor={
                                        activeInsertion?.roundKey === roundKey &&
                                        activeInsertion.index === entry.index
                                      }
                                      className={TABLE_ACTION_CHIP_CLASS}
                                    />
                                  );
                                })}
                              </div>
                            </div>
                          )}

                          {renderActionControls(roundKey, form, true)}
                        </div>
                      </Card>
                    )}
                  </Sortable>
                );
              })}
            </ul>
          </SortableContext>
        </DndContext>
      )}
      <FloatingActionRecorder
        roundActions={roundActions}
        slotAssignments={slotAssignments}
        onChange={handleRecorderChange}
        recorderMeta={recorderMeta}
      />
    </div>
  );
};

ActionEditor.displayName = "ActionEditor";
