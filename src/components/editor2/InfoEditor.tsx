import {
  Callout,
  FormGroup,
  HTMLSelect,
  InputGroup,
  Radio,
  RadioGroup,
  Switch,
  Tag,
  TextArea,
} from "@blueprintjs/core";

import clsx from "clsx";
import { useAtom, useAtomValue } from "jotai";
import { useImmerAtom } from "jotai-immer";
import isEqual from "lodash-es/isEqual";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Paths } from "type-fest";

import { i18n, useTranslation } from "../../i18n/i18n";
import { Level, OpDifficulty, Operation } from "../../models/operation";
import { removeCJK } from "../../services/operationMetadata";
import { OperatorAvatar } from "../OperatorAvatar";
import { TagsFilter } from "../TagsFilter";
import { NumericInput2 } from "../editor/NumericInput2";
import { LevelSelect } from "./LevelSelect";
import { SLOT_KEYS, type SlotKey } from "./action/tokenUtils";
import { editorAtoms, useEdit } from "./editor-state";
import { OperatorSidebarInInfo } from "./operator/OperatorSidebarInInfo";
import {
  DEFAULT_SIMING_ACTION_DELAYS,
  MAX_SIMING_ROUND_START_DELAY,
  MAX_SIMING_SLOT_EXTRA_DELAY,
  SIMING_SLOT_DELAY_ACTIONS,
  normalizeSimingSlotExtraDelays,
  parseSimingDelayRounds,
  type SimingSlotDelayAction,
  type SimingSlotExtraDelays,
} from "./siming/constants";
import { EditorSourceType } from "./types";
import { CopilotOperation, getLabeledPath } from "./validation/schema";

const SIMING_DELAY_FIELDS = ["attack", "ultimate", "defense", "roundStart"] as const;
const SIMING_PRESETS = [
  { id: "fast", delays: { attack: 2000, ultimate: 4000, defense: 2000, roundStart: 2000 } },
  { id: "normal", delays: DEFAULT_SIMING_ACTION_DELAYS },
  { id: "slow", delays: { attack: 6000, ultimate: 10000, defense: 6000, roundStart: 6000 } },
] as const;

interface InfoEditorProps {
  className?: string;
  preLevel?: Operation["preLevel"];
}

function SlotDelayRoundsInput({
  value,
  label,
  placeholder,
  invalidMessage,
  onChange,
}: {
  value: string;
  label: string;
  placeholder: string;
  invalidMessage: string;
  onChange: (value: string) => void;
}) {
  const [draft, setDraft] = useState(value);
  const [invalid, setInvalid] = useState(false);

  return (
    <div className="flex flex-wrap items-center gap-2">
      <label className="flex flex-wrap items-center gap-2">
        {label}
        <InputGroup
          className="w-44"
          value={draft}
          placeholder={placeholder}
          intent={invalid ? "danger" : "none"}
          aria-invalid={invalid}
          onChange={(event) => {
            setDraft(event.currentTarget.value);
            setInvalid(false);
          }}
          onBlur={() => {
            if (!parseSimingDelayRounds(draft)) {
              setInvalid(true);
              return;
            }
            onChange(draft);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.nativeEvent.isComposing) {
              event.preventDefault();
              event.currentTarget.blur();
            }
          }}
        />
      </label>
      {invalid && (
        <span role="alert" className="text-xs text-red-700 dark:text-red-300">
          {invalidMessage}
        </span>
      )}
    </div>
  );
}

export const InfoEditor = memo(({ className, preLevel }: InfoEditorProps) => {
  const [info, setInfo] = useImmerAtom(editorAtoms.operationBase);
  const [metadata, setMetadata] = useImmerAtom(editorAtoms.metadata);
  const edit = useEdit();
  const t = useTranslation();
  const selectedOperators = useAtomValue(editorAtoms.operators);
  const metadataLocked = useAtomValue(editorAtoms.metadataLocked);
  const [operatorsLocked, setOperatorsLocked] = useAtom(editorAtoms.operatorsLocked);
  const globalErrors = useAtomValue(editorAtoms.visibleGlobalErrors);

  useEffect(() => {
    if (info.difficulty === undefined) {
      setInfo((prev) => {
        prev.difficulty = OpDifficulty.UNKNOWN;
      });
    }
  }, [info.difficulty, setInfo]);

  const simingDelays = { ...DEFAULT_SIMING_ACTION_DELAYS, ...info.simingActionDelays };
  const hasRoundStartOverrides = Boolean(Object.keys(info.simingRoundStartOverrides ?? {}).length);
  const activePreset = !hasRoundStartOverrides && SIMING_PRESETS.find(({ delays }) =>
    SIMING_DELAY_FIELDS.every((field) => simingDelays[field] === delays[field]),
  );
  const [delaySlot, setDelaySlot] = useState<SlotKey>("1");
  const slotExtraDelays = info.simingSlotExtraDelays;
  const delayRounds = slotExtraDelays?.[delaySlot]?.rounds ?? "";
  const simingLabels = t.components.editor2.InfoEditor;
  const slotDelayLabels: Record<SimingSlotDelayAction, string> = {
    attack: simingLabels.siming_delay_attack,
    ultimate: simingLabels.siming_delay_ultimate,
    defense: simingLabels.siming_delay_defense,
  };
  const configuredSlotDelays = SLOT_KEYS.flatMap((slot) => {
    const actions = SIMING_SLOT_DELAY_ACTIONS.flatMap((action) => {
      const delay = slotExtraDelays?.[slot]?.[action] ?? 0;
      return delay > 0 ? [{ action, delay }] : [];
    });
    return actions.length > 0 ? [{ slot, actions, rounds: slotExtraDelays?.[slot]?.rounds }] : [];
  });


  const applyPreset = ({ id, delays }: (typeof SIMING_PRESETS)[number]) => {
    edit(() => {
      setInfo((prev) => {
        prev.simingActionDelays = { ...delays };
        prev.simingRoundStartOverrides = undefined;
      });
      return {
        action: "set-siming-preset",
        desc: i18n.actions.editor2.set_siming_preset,
        squashBy: "siming-preset-" + id,
      };
    });
  };

  const fallbackLevel = useMemo<Level | undefined>(() => {
    if (preLevel) {
      return preLevel;
    }
    const meta = info.levelMeta;
    if (!meta) return undefined;
    return {
      stageId: meta.stageId ?? "",
      levelId: meta.levelId ?? "",
      name: meta.name ?? "",
      catOne: meta.catOne ?? "",
      catTwo: meta.catTwo ?? "",
      catThree: meta.catThree ?? "",
      width: meta.width ?? 0,
      height: meta.height ?? 0,
    };
  }, [info.levelMeta, preLevel]);

  const defaultCategory =
    fallbackLevel?.catOne?.trim() ||
    fallbackLevel?.catTwo?.trim() ||
    fallbackLevel?.catThree?.trim() ||
    undefined;

  const updateSimingDelay = (key: keyof typeof DEFAULT_SIMING_ACTION_DELAYS, nextValue: number) => {
    if (!Number.isFinite(nextValue)) {
      return;
    }
    const normalized = Math.max(0, Math.round(nextValue));
    if (simingDelays[key] === normalized) {
      return;
    }
    edit(() => {
      setInfo((prev) => {
        if (!prev.simingActionDelays) {
          prev.simingActionDelays = { ...DEFAULT_SIMING_ACTION_DELAYS };
        }
        prev.simingActionDelays[key] = normalized;
        if (key === "roundStart") {
          prev.simingRoundStartOverrides = undefined;
        }
      });
      return {
        action: "set-siming-delay",
        desc: i18n.actions.editor2.set_siming_delay,
        squashBy: "siming-delay-" + key,
      };
    });
  };

  const updateSlotDelayRule = (
    field: SimingSlotDelayAction | "rounds",
    patch: SimingSlotExtraDelays[SlotKey],
  ) => {
    edit((get, set, skip) => {
      const current = get(editorAtoms.operationBase);
      const previous = current.simingSlotExtraDelays ?? {};
      const delays = normalizeSimingSlotExtraDelays({
        ...previous,
        [delaySlot]: { ...previous[delaySlot], ...patch },
      });
      if (isEqual(previous, delays)) {
        return skip;
      }
      set(editorAtoms.operationBase, {
        ...current,
        simingSlotExtraDelays: Object.keys(delays).length > 0 ? delays : undefined,
      });
      return {
        action: "set-siming-delay",
        desc: i18n.actions.editor2.set_siming_delay,
        squashBy: `siming-slot-delay-${delaySlot}-${field}`,
      };
    });
  };

  const assignLevelMeta = useCallback((level: Level | undefined, fallbackStageId?: string) => {
    if (!level) {
      return fallbackStageId
        ? {
            stageId: fallbackStageId,
            catTwo: fallbackStageId,
          }
        : undefined;
    }
    return {
      stageId: level.stageId || fallbackStageId,
      levelId: level.levelId,
      name: level.name,
      catOne: level.catOne,
      catTwo: level.catTwo,
      catThree: level.catThree,
      width: level.width,
      height: level.height,
    };
  }, []);

  useEffect(() => {
    if (!preLevel) {
      return;
    }
    const nextMeta = assignLevelMeta(preLevel);
    if (!nextMeta?.stageId) {
      return;
    }
    setInfo((prev) => {
      if (prev.levelMeta?.stageId) {
        return;
      }
      prev.levelMeta = nextMeta;
      if (!prev.stageName) {
        prev.stageName = nextMeta.stageId ?? "";
      }
    });
  }, [assignLevelMeta, preLevel, setInfo]);

  useEffect(() => {
    if (info.stageName?.trim()) {
      return;
    }
    if (!fallbackLevel?.stageId?.trim()) {
      return;
    }
    // 用户主动清除了关卡时，不自动恢复
    if (levelClearedByUserRef.current) {
      return;
    }
    edit(() => {
      setInfo((prev) => {
        if (!prev.stageName?.trim()) {
          prev.stageName = fallbackLevel.stageId;
        }
        if (!prev.levelMeta?.stageId) {
          prev.levelMeta = assignLevelMeta(fallbackLevel, fallbackLevel.stageId);
        }
      });
      return {
        action: "hydrate-level-from-meta",
        desc: i18n.actions.editor2.set_level,
      };
    });
  }, [assignLevelMeta, edit, fallbackLevel, info.stageName, setInfo]);

  const currentSourceType = metadata.sourceType ?? "original";
  const isRepost = currentSourceType === "repost";

  // 记录用户是否主动编辑过 catThree，以避免后续被默认值覆盖
  const catThreeEditedRef = useRef(false);

  // 记录用户是否主动清除了关卡选择，以避免 hydration effect 重新恢复
  const levelClearedByUserRef = useRef(false);

  // 当关卡或 catThree 变化时，将 catThree 按关卡 key 持久化到 localStorage
  useEffect(() => {
    const key = `prts-editor-catThree:${info.stageName ?? ""}`;
    const value = info.levelMeta?.catThree ?? "";
    try {
      // 仅当有 stageName 时进行存储
      if ((info.stageName ?? "").trim().length) {
        window.localStorage.setItem(key, value);
      }
    } catch {
      // localStorage may be unavailable in private browsing or embedded environments.
    }
  }, [info.levelMeta?.catThree, info.stageName]);

  // 当切换关卡时，尝试恢复之前编辑过的 catThree
  useEffect(() => {
    const key = `prts-editor-catThree:${info.stageName ?? ""}`;
    try {
      if ((info.stageName ?? "").trim().length) {
        const stored = window.localStorage.getItem(key);
        if (stored !== null) {
          setInfo((prev) => {
            if (!prev.levelMeta) prev.levelMeta = {};
            prev.levelMeta.catThree = stored;
          });
          catThreeEditedRef.current = true;
        }
      }
    } catch {
      // localStorage may be unavailable in private browsing or embedded environments.
    }
  }, [info.stageName, setInfo]);

  return (
    <div
      className={clsx(
        "p-4 md:[&>.bp4-form-group]:flex-row md:[&>.bp4-form-group>.bp4-label]:w-20",
        '[&_[type="text"]]:!border-0 [&_textarea]:!outline-none [&_[type="text"]]:shadow-[inset_0_0_2px_0_rgba(0,0,0,0.4)] [&_textarea:not(:focus)]:!shadow-[inset_0_0_2px_0_rgba(0,0,0,0.4)]',
        className,
      )}
    >
      <h3 className="mb-2 text-lg font-bold">{t.components.editor2.InfoEditor.job_info}</h3>

      <FormGroup
        contentClassName="grow"
        label={t.components.editor2.InfoEditor.stage}
        labelInfo="*"
      >
        <LevelSelect
          difficulty={info.difficulty ?? OpDifficulty.UNKNOWN}
          value={info.stageName}
          activityLevelRecognitionName={info.levelRecognitionName ?? ""}
          recTargetOffset={info.recTargetOffset}
          activityDifficultyOverride={info.activityDifficultyOverride ?? ""}
          fallbackLevel={fallbackLevel}
          defaultCategory={defaultCategory}
          onChange={(stageId, level) => {
            // 追踪用户是否主动清除了关卡
            levelClearedByUserRef.current = !stageId && !level;
            edit(() => {
              setInfo((prev) => {
                const prevMeta = prev.levelMeta;
                const previousCatThree = prev.levelMeta?.catThree;
                prev.stageName = stageId;
                if (level && !prev.doc.title) {
                  // 如果没有标题，则使用关卡名作为标题
                  const normalizedName = level.name?.trim();
                  prev.doc.title = normalizedName?.length ? normalizedName : level.stageId;
                }
                prev.levelMeta = assignLevelMeta(level, stageId);
                // 若选择了具体关卡且用户编辑过 catThree，则保留用户输入
                if (level && catThreeEditedRef.current) {
                  if (!prev.levelMeta) prev.levelMeta = {};
                  prev.levelMeta.catThree = previousCatThree ?? "";
                }
                if (!level) {
                  // 删除关卡名称时，保留已选择的分类，便于后续筛选
                  const prevCatOne = prevMeta?.catOne?.trim() ?? "";
                  const prevCatTwo = prevMeta?.catTwo?.trim() ?? "";
                  const hasPrevCats = prevCatOne.length > 0 || prevCatTwo.length > 0;
                  if (hasPrevCats) {
                    if (!prev.levelMeta) prev.levelMeta = {};
                    if (prevCatOne) prev.levelMeta.catOne = prevCatOne;
                    if (prevCatTwo) prev.levelMeta.catTwo = prevCatTwo;
                    prev.levelMeta.catThree = "";
                  } else {
                    prev.levelMeta = undefined;
                  }
                  catThreeEditedRef.current = false;
                }
              });
              return {
                action: "update-level",
                desc: i18n.actions.editor2.set_level,
              };
            });
          }}
          onDifficultyChange={(val) => {
            edit(() => {
              setInfo((prev) => {
                prev.difficulty = val;
              });
              return {
                action: "set-difficulty",
                desc: i18n.actions.editor2.set_difficulty,
                squashBy: "",
              };
            });
          }}
          onActivityLevelRecognitionNameChange={(nextValue) => {
            edit(() => {
              setInfo((prev) => {
                prev.levelRecognitionName = nextValue;
              });
              return {
                action: "set-activity-recognition",
                desc: i18n.actions.editor2.set_level,
                squashBy: "",
              };
            });
          }}
          onRecTargetOffsetChange={(nextValue) => {
            edit(() => {
              setInfo((prev) => {
                prev.recTargetOffset = [...nextValue];
              });
              return {
                action: "set-rec-target-offset",
                desc: i18n.actions.editor2.set_level,
                squashBy: "rec-target-offset",
              };
            });
          }}
          rightExtra={
            <InputGroup
              large
              fill
              placeholder={t.components.editor2.InfoEditor.cat_three_placeholder}
              value={info.levelMeta?.catThree ?? ""}
              onChange={(e) => {
                const value = e.target.value;
                catThreeEditedRef.current = true;
                edit(() => {
                  setInfo((prev) => {
                    if (!prev.levelMeta) prev.levelMeta = {};
                    prev.levelMeta.catThree = value;
                  });
                  return {
                    action: "update-cat-three",
                    desc: i18n.actions.editor2.set_level,
                    squashBy: "",
                  };
                });
              }}
              onBlur={() => edit()}
            />
          }
          onActivityDifficultyOverrideChange={(nextValue) => {
            edit(() => {
              setInfo((prev) => {
                prev.activityDifficultyOverride = nextValue;
              });
              return {
                action: "set-activity-difficulty",
                desc: i18n.actions.editor2.set_level,
                squashBy: "",
              };
            });
          }}
        />
        {/* 分类回显：catOne / catTwo / catThree */}
        {info.levelMeta && (
          <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-slate-600">
            {info.levelMeta.catOne?.trim() && <Tag minimal>{info.levelMeta.catOne}</Tag>}
            {info.levelMeta.catTwo?.trim() && <Tag minimal>{info.levelMeta.catTwo}</Tag>}
            {info.levelMeta.catThree?.trim() && (
              <Tag minimal intent="primary">
                {info.levelMeta.catThree}
              </Tag>
            )}
          </div>
        )}
        <FieldError path="stage_name" />
        <FieldError path="level_recognition_name" />
      </FormGroup>

      {/* catThree 已并入与关卡类别/名称同一行显示，见 LevelSelect.rightExtra */}

      {/* Tags 编辑（多选 AND） */}
      <FormGroup contentClassName="grow" label={t.components.editor2.InfoEditor.tags} labelInfo="*">
        <TagsFilter
          value={metadata.tags ?? []}
          onChange={(next) => {
            edit(() => {
              setMetadata((prev) => {
                prev.tags = next;
              });
              return {
                action: "set-tags",
                desc: i18n.actions.editor2.set_tags,
                squashBy: "",
              };
            });
          }}
        />
        {globalErrors &&
          globalErrors.filter((e) => e.path.join(".") === "metadata.tags").length > 0 && (
            <Callout intent="danger" icon={null} className="mt-1 p-2 text-xs">
              {globalErrors
                .filter((e) => e.path.join(".") === "metadata.tags")
                .map(({ path, message }) => (
                  <p key={path.join()}>
                    {getLabeledPath(path)}: {message}
                  </p>
                ))}
            </Callout>
          )}
      </FormGroup>
      <FormGroup
        contentClassName="grow"
        label={t.components.editor2.SelectorPanel.operator}
        labelInfo="*"
      >
        <div className="flex items-center gap-3 flex-wrap">
          <div className="flex flex-wrap gap-2">
            {selectedOperators.length === 0 ? (
              <Tag minimal>{t.components.editor2.OperatorEditor.no_operators}</Tag>
            ) : (
              selectedOperators.map((op) => (
                <OperatorAvatar
                  key={op.id}
                  name={op.name}
                  size="verylarge" /* 48px */
                  sourceSize={96}
                />
              ))
            )}
          </div>
          <OperatorSidebarInInfo />
          <Switch
            checked={operatorsLocked}
            onChange={(e) => setOperatorsLocked((e.target as HTMLInputElement).checked)}
            label={"锁定所有密探"}
          />
          {operatorsLocked && (
            <Tag minimal intent="warning" icon="lock">
              已锁定
            </Tag>
          )}
        </div>
        <FieldError path="opers" />
      </FormGroup>
      {/* 隐藏适用难度选择，保留字段以兼容旧数据 */}
      <input
        type="hidden"
        name="difficulty"
        value={info.difficulty ?? OpDifficulty.UNKNOWN}
        readOnly
      />
      <FormGroup
        contentClassName="grow"
        label={t.components.editor2.InfoEditor.title}
        labelInfo="*"
      >
        <InputGroup
          large
          fill
          placeholder={t.components.editor2.InfoEditor.title_placeholder}
          value={info.doc?.title || ""}
          onChange={(e) => {
            edit(() => {
              setInfo((prev) => {
                prev.doc.title = e.target.value;
              });
              return {
                action: "update-title",
                desc: i18n.actions.editor2.set_title,
                squashBy: "",
              };
            });
          }}
          onBlur={() => edit()}
        />
        <FieldError path="doc.title" />
      </FormGroup>
      <FormGroup contentClassName="grow" label={t.components.editor2.InfoEditor.description}>
        <TextArea
          fill
          rows={4}
          large
          placeholder={t.components.editor2.InfoEditor.description_placeholder}
          value={info.doc?.details || ""}
          onChange={(e) => {
            edit(() => {
              setInfo((prev) => {
                prev.doc.details = e.target.value;
              });
              return {
                action: "update-details",
                desc: i18n.actions.editor2.set_description,
                squashBy: "",
              };
            });
          }}
          onBlur={() => edit()}
        />
        <FieldError path="doc.details" />
      </FormGroup>
      <FormGroup
        contentClassName="grow"
        label={t.components.editor2.InfoEditor.source}
        labelInfo="*"
      >
        <RadioGroup
          inline
          selectedValue={currentSourceType}
          onChange={(e) => {
            if (metadataLocked) return;
            const nextSourceType = e.currentTarget.value as EditorSourceType;
            edit(() => {
              setMetadata((prev) => {
                prev.sourceType = nextSourceType;
                if (nextSourceType === "original") {
                  prev.repostAuthor = "";
                  prev.repostPlatform = "";
                }
              });
              return {
                action: "set-source-type",
                desc: i18n.actions.editor2.set_source_type,
                squashBy: "",
              };
            });
          }}
        >
          <Radio className="!mt-0" value="original" disabled={metadataLocked}>
            {t.components.editor2.InfoEditor.source_original}
          </Radio>
          <Radio className="!mt-0" value="repost" disabled={metadataLocked}>
            {t.components.editor2.InfoEditor.source_repost}
          </Radio>
        </RadioGroup>

        <p className="mt-2 text-xs text-slate-500">
          {isRepost
            ? t.components.editor2.InfoEditor.repost_required_hint
            : t.components.editor2.InfoEditor.original_required_hint}
        </p>

        <div className="mt-3 grid gap-3 md:grid-cols-3">
          {isRepost && (
            <>
              <FormGroup
                contentClassName="grow"
                label={t.components.editor2.InfoEditor.repost_author}
                labelInfo="*"
              >
                <InputGroup
                  large
                  fill
                  placeholder={t.components.editor2.InfoEditor.repost_author_placeholder}
                  value={metadata.repostAuthor ?? ""}
                  disabled={metadataLocked}
                  onChange={(e) => {
                    const value = e.target.value;
                    edit(() => {
                      setMetadata((prev) => {
                        prev.repostAuthor = value;
                      });
                      return {
                        action: "set-repost-author",
                        desc: i18n.actions.editor2.set_repost_author,
                        squashBy: "",
                      };
                    });
                  }}
                  onBlur={() => edit()}
                />
              </FormGroup>
              <FormGroup
                contentClassName="grow"
                label={t.components.editor2.InfoEditor.repost_platform}
                labelInfo="*"
              >
                <div className="bp4-html-select bp4-fill bp4-large">
                  <select
                    value={metadata.repostPlatform ?? ""}
                    disabled={metadataLocked}
                    onChange={(e) => {
                      const value = e.currentTarget.value;
                      edit(() => {
                        setMetadata((prev) => {
                          prev.repostPlatform = value;
                        });
                        return {
                          action: "set-repost-platform",
                          desc: i18n.actions.editor2.set_repost_platform,
                          squashBy: "",
                        };
                      });
                    }}
                    onBlur={() => edit()}
                  >
                    <option value="" disabled>
                      {t.components.editor2.InfoEditor.repost_platform_placeholder}
                    </option>
                    <option value="小红书">小红书</option>
                    <option value="作业站">作业站</option>
                    <option value="微博">微博</option>
                    <option value="B站">B站</option>
                    <option value="抖音">抖音</option>
                  </select>
                </div>
              </FormGroup>
            </>
          )}
          <FormGroup
            contentClassName="grow"
            label={t.components.editor2.InfoEditor.repost_link}
            labelInfo={isRepost ? "*" : undefined}
            helperText={t.components.editor2.InfoEditor.repost_link_no_cjk_hint}
          >
            <InputGroup
              large
              fill
              type="url"
              placeholder={t.components.editor2.InfoEditor.repost_link_placeholder}
              value={metadata.repostUrl ?? ""}
              disabled={metadataLocked}
              onChange={(e) => {
                // 来源链接不允许填写中文：输入时直接过滤掉中文（含粘贴）
                const value = removeCJK(e.target.value);
                edit(() => {
                  setMetadata((prev) => {
                    prev.repostUrl = value;
                  });
                  return {
                    action: "set-repost-url",
                    desc: i18n.actions.editor2.set_repost_url,
                    squashBy: "",
                  };
                });
              }}
              onBlur={() => edit()}
            />
          </FormGroup>
        </div>
      </FormGroup>
      <FormGroup
        contentClassName="grow"
        label={t.components.editor2.InfoEditor.siming_settings}
        helperText={t.components.editor2.InfoEditor.siming_delay_hint}
      >
        {/* 预设选项：极速 / 普通 / 超慢 */}
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <span className="text-xs text-slate-500 whitespace-nowrap">
            {t.components.editor2.InfoEditor.siming_preset_label}
          </span>
          {SIMING_PRESETS.map((preset) => {
            const active = preset === activePreset;
            return (
              <Tag
                key={preset.id}
                className={clsx("editor-preset-tag", active && "editor-preset-tag-active")}
                interactive
                minimal={!active}
                intent={active ? "primary" : "none"}
                onClick={() => applyPreset(preset)}
              >
                {t.components.editor2.InfoEditor[`siming_preset_${preset.id}`]}
                <span className="ml-1 opacity-70">
                  ({SIMING_DELAY_FIELDS.map((field) => preset.delays[field]).join("/")})
                </span>
              </Tag>
            );
          })}
          {!activePreset && (
            <Tag minimal className="ml-1" intent="none">
              {t.components.editor2.InfoEditor.siming_preset_custom}
            </Tag>
          )}
        </div>

        <div className="flex flex-wrap gap-4">
          <div className="flex items-center gap-2 text-xs text-slate-500 w-full sm:w-auto">
            <span className="text-sm font-semibold tracking-wide text-gray-500 dark:text-gray-400 whitespace-nowrap">
              {t.components.editor2.InfoEditor.siming_delay_attack}
            </span>
            <NumericInput2
              min={1000}
              max={60000}
              intOnly
              stepSize={100}
              majorStepSize={1000}
              wheelStepSize={100}
              value={simingDelays.attack}
              aria-label={t.components.editor2.InfoEditor.siming_delay_attack}
              containerClassName="editor-loop-range-input w-28"
              onValueChange={(value) => updateSimingDelay("attack", value)}
            />
          </div>
          <div className="flex items-center gap-2 text-xs text-slate-500 w-full sm:w-auto">
            <span className="text-sm font-semibold tracking-wide text-gray-500 dark:text-gray-400 whitespace-nowrap">
              {t.components.editor2.InfoEditor.siming_delay_ultimate}
            </span>
            <NumericInput2
              min={3000}
              max={60000}
              intOnly
              stepSize={100}
              majorStepSize={1000}
              wheelStepSize={100}
              value={simingDelays.ultimate}
              aria-label={t.components.editor2.InfoEditor.siming_delay_ultimate}
              containerClassName="editor-loop-range-input w-28"
              onValueChange={(value) => updateSimingDelay("ultimate", value)}
            />
          </div>
          <div className="flex items-center gap-2 text-xs text-slate-500 w-full sm:w-auto">
            <span className="text-sm font-semibold tracking-wide text-gray-500 dark:text-gray-400 whitespace-nowrap">
              {t.components.editor2.InfoEditor.siming_delay_defense}
            </span>
            <NumericInput2
              min={1000}
              max={60000}
              intOnly
              stepSize={100}
              majorStepSize={1000}
              wheelStepSize={100}
              value={simingDelays.defense}
              aria-label={t.components.editor2.InfoEditor.siming_delay_defense}
              containerClassName="editor-loop-range-input w-28"
              onValueChange={(value) => updateSimingDelay("defense", value)}
            />
          </div>
          <div className="flex items-center gap-2 text-xs text-slate-500 w-full sm:w-auto">
            <span className="text-sm font-semibold tracking-wide text-gray-500 dark:text-gray-400 whitespace-nowrap">
              {t.components.editor2.InfoEditor.siming_delay_round_start}
            </span>
            <NumericInput2
              min={0}
              max={MAX_SIMING_ROUND_START_DELAY}
              intOnly
              minorStepSize={100}
              majorStepSize={1000}
              wheelStepSize={100}
              value={simingDelays.roundStart}
              aria-label={t.components.editor2.InfoEditor.siming_delay_round_start}
              containerClassName="editor-loop-range-input w-28"
              onValueChange={(value) =>
                updateSimingDelay("roundStart", Math.min(value, MAX_SIMING_ROUND_START_DELAY))
              }
            />
            {hasRoundStartOverrides && (
              <span className="text-xs whitespace-normal">
                {simingLabels.siming_delay_round_start_preserved}
              </span>
            )}
          </div>
        </div>
        <details className="mt-3 text-sm">
          <summary className="w-fit cursor-pointer">
            {simingLabels.siming_slot_extra_delay}
          </summary>
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2">
            <HTMLSelect
              aria-label={simingLabels.siming_delay_slot}
              value={delaySlot}
              onChange={(event) => setDelaySlot(event.currentTarget.value as SlotKey)}
              options={SLOT_KEYS.map((slot) => ({
                value: slot,
                label: slot + simingLabels.siming_delay_slot,
              }))}
            />
            {SIMING_SLOT_DELAY_ACTIONS.map((action) => (
              <label key={action} className="flex items-center gap-2 whitespace-nowrap">
                {slotDelayLabels[action]}
                <NumericInput2
                  min={0}
                  max={MAX_SIMING_SLOT_EXTRA_DELAY}
                  intOnly
                  stepSize={100}
                  majorStepSize={1000}
                  wheelStepSize={100}
                  value={slotExtraDelays?.[delaySlot]?.[action] ?? 0}
                  containerClassName="editor-loop-range-input w-24"
                  onValueChange={(value, text) => {
                    if (!text || Number.isFinite(value)) {
                      updateSlotDelayRule(action, { [action]: text ? value : 0 });
                    }
                  }}
                />
              </label>
            ))}
          </div>
          <div className="mt-2">
            <SlotDelayRoundsInput
              key={`${delaySlot}:${delayRounds}`}
              value={delayRounds}
              label={simingLabels.siming_delay_rounds}
              placeholder={simingLabels.siming_delay_rounds_placeholder}
              invalidMessage={simingLabels.siming_delay_rounds_invalid}
              onChange={(rounds) => updateSlotDelayRule("rounds", { rounds })}
            />
          </div>
          <p className="mt-2 text-xs text-gray-500 dark:text-gray-400">
            {simingLabels.siming_slot_extra_delay_hint}
          </p>
        </details>
        {configuredSlotDelays.length > 0 && (
          <ul className="mt-2 flex flex-wrap gap-2 text-xs text-slate-600 dark:text-slate-300">
            {configuredSlotDelays.map(({ slot, actions, rounds }) => (
              <li
                key={slot}
                className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-md bg-slate-500/10 px-2 py-1"
              >
                <span className="whitespace-nowrap font-medium">
                  {slot}{simingLabels.siming_delay_slot}
                </span>
                {actions.map(({ action, delay }) => (
                  <span key={action} className="whitespace-nowrap">
                    {slotDelayLabels[action]} +{delay} ms
                  </span>
                ))}
                <span className="break-all">
                  {rounds ? `${simingLabels.siming_delay_rounds} ${rounds}` : simingLabels.siming_delay_all_rounds}
                </span>
              </li>
            ))}
          </ul>
        )}
      </FormGroup>
      <FormGroup
        className="mb-0"
        contentClassName="grow"
        label={t.components.editor2.InfoEditor.visibility}
      >
        <RadioGroup
          inline
          selectedValue={metadata.visibility}
          onChange={(e) => {
            edit(() => {
              setMetadata((prev) => {
                prev.visibility = e.currentTarget.value as "public" | "private";
              });
              return {
                action: "update-visibility",
                desc: i18n.actions.editor2.set_visibility,
                squashBy: "",
              };
            });
          }}
        >
          <Radio className="!mt-0" value="public">
            {t.components.editor2.InfoEditor.public}
          </Radio>
          <Radio className="!mt-0" value="private">
            {t.components.editor2.InfoEditor.private}
            <span className="ml-2 text-xs opacity-50">
              {t.components.editor2.InfoEditor.private_note}
            </span>
          </Radio>
        </RadioGroup>
      </FormGroup>
    </div>
  );
});
InfoEditor.displayName = "InfoEditor";

const FieldError = ({ path }: { path: Paths<CopilotOperation> }) => {
  const globalErrors = useAtomValue(editorAtoms.visibleGlobalErrors);
  const errors = globalErrors?.filter((e) => e.path.join(".") === path);
  if (!errors?.length) return null;
  return (
    <Callout intent="danger" icon={null} className="mt-1 p-2 text-xs">
      {errors.map(({ path, message }) => (
        <p key={path.join()}>
          {getLabeledPath(path)}: {message}
        </p>
      ))}
    </Callout>
  );
};
