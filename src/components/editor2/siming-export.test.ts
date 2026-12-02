import { afterEach, describe, expect, it, vi } from "vitest";

import { editorActionsToRoundActions, roundActionsToEditorActions } from "./action/roundMapping";
import { hydrateRoundActionsWithRecorderMeta, syncRecorderMetaFromRoundActions } from "./action/recorderMeta";
import { toEditorOperation, toMaaOperation } from "./reconciliation";
import { toSimingOperation, toSimingOperationRemote } from "./siming-export";
import { SIMING_CUSTOM_DELAY_NODE, parseSimingDelayRounds } from "./siming/constants";
import { parseOperationLoose } from "./validation/schema";

const delays = { attack: 2300, ultimate: 5000, defense: 3000 };

function createOperation() {
  return {
    ...toEditorOperation(parseOperationLoose({})),
    actions: roundActionsToEditorActions({ "1": [["1普"]], "2": [["1普"]] }),
    simingActionDelays: { ...delays, roundStart: 0 },
  };
}

afterEach(() => vi.unstubAllGlobals());

it("preserves the distinction between inferred and explicitly selected targets after export", () => {
  const base = parseOperationLoose({ stage_name: "主线测试" });
  const operation = toEditorOperation(base);
  const rounds = { "1": [["1普", "目标位:1"], ["2普", "指定目标位:2"]] };
  operation.actions = roundActionsToEditorActions(rounds);
  operation.recorderMeta = syncRecorderMetaFromRoundActions(undefined, rounds);

  const reopened = toEditorOperation(parseOperationLoose(toSimingOperation(toMaaOperation(operation), operation)));
  expect(hydrateRoundActionsWithRecorderMeta(
    editorActionsToRoundActions(reopened.actions),
    reopened.recorderMeta,
  )).toEqual(rounds);
});

it("round-trips automatic target switches separately from explicit switches", async () => {
  const base = parseOperationLoose({ stage_name: "主线测试" });
  const operation = toEditorOperation(base);
  operation.actions = roundActionsToEditorActions({
    "1": [["额外:右侧目标"], ["额外:右侧目标", "自动切换"], ["2普", "目标位:3"]],
  });
  const generated = {
    回合1行动1: { text_doc: "右侧目标" },
    回合1行动2: { text_doc: "右侧目标" },
    回合1行动3: { text_doc: "2普" },
  };
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ content: JSON.stringify(generated) })));
  const exported = await toSimingOperationRemote(base, operation);
  expect(exported.actions["回合1行动1"]).not.toHaveProperty("recorder_automatic_target_switch");
  expect(exported.actions["回合1行动2"].recorder_automatic_target_switch).toBe(true);
  const reopened = toEditorOperation(parseOperationLoose(exported));
  expect(editorActionsToRoundActions(reopened.actions)["1"].slice(0, 2)).toEqual(
    [["额外:右侧目标"], ["额外:右侧目标", "自动切换"]],
  );
});

it("exports and restores a middle empty round without shifting later actions", async () => {
  const base = parseOperationLoose({ stage_name: "主线测试" });
  const operation = toEditorOperation(base);
  operation.actions = roundActionsToEditorActions({
    "1": [["1普"]],
    "2": [],
    "3": [["2大"]],
  });
  const generated = {
    检测回合1: { next: ["回合1行动1"] },
    回合1行动1: { text_doc: "1普", next: ["检测回合2"] },
    检测回合2: { next: ["回合2行动1"] },
    检测回合3: { next: ["回合3行动1"] },
    回合3行动1: { text_doc: "2大" },
  };
  const fetch = vi.fn(async (_url: string, _options: RequestInit) =>
    Response.json({ content: JSON.stringify(generated) }),
  );
  vi.stubGlobal("fetch", fetch);
  const source = toMaaOperation(operation);
  const restoredSource = toEditorOperation(parseOperationLoose(source));
  const exported = await toSimingOperationRemote(base, restoredSource);
  const uploaded = JSON.parse(String(fetch.mock.calls[0][1].body)).actions;
  expect(uploaded["2"]).toEqual([]);
  expect(uploaded["3"][0][0]).toBe("2大");
  expect(exported.actions["检测回合2"].next).toEqual(["检测回合3"]);
  expect(exported.actions["回合2行动1"]).toBeUndefined();
  const reopened = toEditorOperation(parseOperationLoose(exported));
  const rounds = editorActionsToRoundActions(reopened.actions);
  expect(rounds["2"]).toEqual([]);
  expect(rounds["3"]?.[0][0]).toBe("2大");
});

it("regenerates legacy recognition while retaining round waits and slot rules", async () => {
  const graph = {
    检测回合1: {
      recognition: "Custom",
      custom_recognition: "PureNum",
      post_delay: 2000,
      next: ["回合1行动1"],
    },
    检测回合2: { post_delay: 0, next: ["回合2行动1"] },
    回合1行动1: { text_doc: "1普", post_delay: 1730 },
    回合2行动1: { text_doc: "2大", post_delay: 6500 },
    抄作业自定义延时: {
      attack_delay: "3000",
      ult_delay: "5000",
      defense_delay: "3000",
      slot_extra_delays: { "2": { ultimate: 1500, rounds: "2" } },
    },
  };
  const base = parseOperationLoose({ stage_name: "主线测试", actions: graph });
  const operation = toEditorOperation(base);
  const fetch = vi.fn(async () => Response.json({ content: JSON.stringify({
    检测回合1: {
      recognition: { type: "Custom", param: { custom_recognition: "ColorOCR" } },
      post_delay: 4000,
      next: ["回合1行动1"],
    },
    检测回合2: { post_delay: 4000 },
    回合1行动1: { text_doc: "1普", post_delay: 3000 },
    回合2行动1: { text_doc: "2大", post_delay: 5000 },
  }) }));
  vi.stubGlobal("fetch", fetch);
  const exported = await toSimingOperationRemote(base, operation);
  expect(exported.actions["检测回合1"]).toMatchObject({
    recognition: { type: "Custom", param: { custom_recognition: "ColorOCR" } },
    post_delay: 2000,
  });
  expect(exported.actions["检测回合1"]).not.toHaveProperty("custom_recognition");
  expect(exported.actions["检测回合2"].post_delay).toBe(0);
  expect(exported.actions["回合2行动1"].post_delay).toBe(6500);
  const reopened = toEditorOperation(parseOperationLoose(exported));
  expect(reopened.simingActionDelays).toEqual(operation.simingActionDelays);
  expect(reopened.simingRoundStartOverrides).toEqual({ "2": 0 });
  expect(reopened.simingSlotExtraDelays).toEqual({ "2": { ultimate: 1500, rounds: "2" } });
  expect((await toSimingOperationRemote(base, reopened)).actions).toEqual(exported.actions);

  reopened.simingSlotExtraDelays = { "2": { ultimate: 2500, rounds: "2" } };
  const edited = await toSimingOperationRemote(base, reopened);
  expect(fetch).toHaveBeenCalledTimes(3);
  expect(edited.actions["检测回合1"].post_delay).toBe(2000);
  expect(edited.actions["检测回合2"].post_delay).toBe(0);
  expect(edited.actions["回合2行动1"].post_delay).toBe(7500);
});

describe("Siming round-start delay", () => {
  it("applies zero to each round while preserving the attack delay", () => {
    const operation = createOperation();
    const exported = toSimingOperation(toMaaOperation(operation), operation);

    expect(exported.actions["检测回合1"].post_delay).toBe(0);
    expect(exported.actions["检测回合2"].post_delay).toBe(0);
    expect(exported.actions["回合1行动1"].post_delay).toBe(delays.attack);
    expect(toEditorOperation(parseOperationLoose(exported)).simingActionDelays).toEqual({
      ...delays,
      roundStart: 0,
    });
  });

  it("preserves edits in the source JSON and defaults when loading an older export", () => {
    const operation = createOperation();
    const saved = toMaaOperation(operation);
    const reopened = toEditorOperation(parseOperationLoose(saved));
    expect(reopened.simingActionDelays?.roundStart).toBe(0);

    const reset = toMaaOperation({ ...reopened, simingActionDelays: { ...delays, roundStart: 4000 } });
    expect(toEditorOperation(parseOperationLoose(reset)).simingActionDelays?.roundStart).toBe(4000);

    const legacy = toEditorOperation(
      parseOperationLoose({ siming_actions: { "抄作业自定义延时": { attack_delay: "2300" } } }),
    );
    expect(legacy.simingActionDelays).toEqual({ ...delays, roundStart: 2000 });
    expect(toEditorOperation(parseOperationLoose({})).simingActionDelays?.roundStart).toBe(4000);
  });

  it.each([
    { saved: [2000, 2000, 2000], fallback: 2000 },
    { saved: [4000, 4000, 4000], fallback: 4000 },
    { saved: [2000, 0, 65000], fallback: 2000 },
  ])("preserves legacy waits $saved when regenerating an unchanged operation", async ({ saved, fallback }) => {
    const detectionNodes = Object.fromEntries(saved.map((post_delay, index) => [
      `检测回合${index + 1}`, { post_delay },
    ]));
    const base = parseOperationLoose({
      siming_actions: {
        ...detectionNodes,
        回合1行动1: { text_doc: "1普" },
        回合2行动1: { text_doc: "1普" },
        回合3行动1: { text_doc: "1普" },
      },
    });
    const operation = toEditorOperation(base);
    expect(operation.simingActionDelays?.roundStart).toBe(fallback);

    const roundWaits = (actions: ReturnType<typeof toSimingOperation>["actions"]) =>
      saved.map((_, index) => actions[`检测回合${index + 1}`]?.post_delay);
    const source = toMaaOperation(operation);
    const reopened = toEditorOperation(parseOperationLoose(source));
    expect(roundWaits(toSimingOperation(source, reopened).actions)).toEqual(saved);

    const generated = Object.fromEntries(saved.map((_, index) => [
      `检测回合${index + 1}`, { post_delay: 4000 },
    ]));
    vi.stubGlobal("fetch", vi.fn(async () =>
      Response.json({ content: JSON.stringify(generated) }),
    ));
    const exported = await toSimingOperationRemote(source, reopened);
    expect(roundWaits(exported.actions)).toEqual(saved);

    reopened.simingRoundStartOverrides = undefined;
    reopened.simingActionDelays = { ...delays, roundStart: 3500 };
    const unifiedSource = toMaaOperation(reopened);
    const unified = toEditorOperation(parseOperationLoose(unifiedSource));
    expect(unified.simingRoundStartOverrides).toBeUndefined();
    expect(roundWaits((await toSimingOperationRemote(unifiedSource, unified)).actions)).toEqual([3500, 3500, 3500]);
  });

  it("updates the round wait in the existing generator response", async () => {
    const fetchMock = vi.fn(async (_url: string, _options: RequestInit) => ({
      ok: true,
      json: async () => ({
        content: JSON.stringify({
          检测回合1: { post_delay: 4000, next: ["回合1行动1"] },
          检测回合2: { post_delay: 4000 },
          回合1行动1: { post_delay: 2300 },
          抄作业自定义延时: { attack_delay: "2300" },
        }),
      }),
    }));
    vi.stubGlobal("fetch", fetchMock);
    const operation = createOperation();

    const exported = await toSimingOperationRemote(toMaaOperation(operation), operation);

    const [, options] = fetchMock.mock.calls[0];
    const payload = JSON.parse(String(options.body));
    expect(payload.attack_delay).toBe("2300");
    expect(payload).not.toHaveProperty("round_start_delay");
    expect(exported.actions).toMatchObject({
      检测回合1: { post_delay: 0, next: ["回合1行动1"] },
      检测回合2: { post_delay: 0 },
      回合1行动1: { post_delay: 2300 },
      抄作业自定义延时: { attack_delay: "2300", round_start_delay: "0" },
    });
    expect(toEditorOperation(parseOperationLoose(exported)).simingActionDelays?.roundStart).toBe(0);
  });
});

it("adds delays only to matching slot actions and preserves rules when reimported", async () => {
  const base = parseOperationLoose({ stage_name: "主线测试" });
  const operation = toEditorOperation(base);
  operation.actions = roundActionsToEditorActions({
    "1": [["3普"], ["2普"], ["3大"], ["额外:等待:1000"]],
    "2": [["额外:3普"], ["3sp"]],
  });
  operation.simingSlotExtraDelays = { "3": { attack: 3000, ultimate: 800 } };

  const local = toSimingOperation(base, operation);
  expect(local.actions["回合1行动1"].post_delay).toBe(6000);
  expect(local.actions["回合1行动2"].post_delay).toBe(3000);
  expect(local.actions["回合1行动3"].post_delay).toBe(5800);
  expect(local.actions["回合1行动4"].post_delay).toBe(1000);
  expect(local.actions["回合2行动1"].post_delay).toBe(6000);
  expect(local.actions["回合2行动2"].post_delay).toBe(5000);

  const remoteBase = toSimingOperation(base, { ...operation, simingSlotExtraDelays: undefined });
  expect(remoteBase.actions[SIMING_CUSTOM_DELAY_NODE]).not.toHaveProperty("slot_extra_delays");
  // The remote generator can use a different base delay for SP.
  remoteBase.actions["回合2行动2"].post_delay = 3000;
  const fetch = vi.fn(async () =>
    Response.json({ content: JSON.stringify(remoteBase.actions) }),
  );
  vi.stubGlobal("fetch", fetch);
  try {
    const remote = await toSimingOperationRemote(base, operation);
    expect(remote.actions).toEqual({
      ...local.actions,
      回合2行动2: { ...local.actions["回合2行动2"], post_delay: 3000 },
    });

    const reopened = toEditorOperation(parseOperationLoose(remote));
    expect(reopened.simingSlotExtraDelays).toEqual(operation.simingSlotExtraDelays);
    expect((await toSimingOperationRemote(base, reopened)).actions).toEqual(remote.actions);

    remote.actions[SIMING_CUSTOM_DELAY_NODE].slot_extra_delays = {
      "3": { attack: 3000, ultimate: 800, sp: 800 },
    };
    const legacy = toEditorOperation(parseOperationLoose(remote));
    expect(legacy.simingSlotExtraDelays).toEqual(operation.simingSlotExtraDelays);
  } finally {
    vi.unstubAllGlobals();
  }
});

it("applies each slot rule only in its selected rounds and saves the range in source JSON", async () => {
  const base = parseOperationLoose({ stage_name: "主线测试" });
  const operation = toEditorOperation(base);
  operation.actions = roundActionsToEditorActions(Object.fromEntries(
    [1, 2, 3, 4, 5, 6, 7].map((round) => [String(round), [["3普"], ["2普"]]]),
  ));
  operation.simingSlotExtraDelays = {
    "2": { attack: 900, rounds: "3" },
    "3": { attack: 3000, rounds: "2，4–6" },
  };
  operation.simingActionDelays = { ...delays, roundStart: 1500 };
  const saved = toEditorOperation(parseOperationLoose(toMaaOperation(operation)));
  expect(saved.simingActionDelays).toEqual(operation.simingActionDelays);
  expect(saved.simingSlotExtraDelays).toEqual({
    "2": { attack: 900, rounds: "3" },
    "3": { attack: 3000, rounds: "2,4-6" },
  });

  const remoteBase = toSimingOperation(base, {
    ...operation,
    simingActionDelays: { ...delays, roundStart: 4000 },
    simingSlotExtraDelays: undefined,
  });
  vi.stubGlobal("fetch", vi.fn(async () =>
    Response.json({ content: JSON.stringify(remoteBase.actions) }),
  ));
  try {
    const exported = await toSimingOperationRemote(base, saved);
    for (const [index, expected] of [2300, 5300, 2300, 5300, 5300, 5300, 2300].entries()) {
      const round = index + 1;
      expect(exported.actions[`检测回合${round}`].post_delay).toBe(1500);
      expect(exported.actions[`回合${round}行动1`].post_delay).toBe(expected);
      expect(exported.actions[`回合${round}行动2`].post_delay).toBe(round === 3 ? 3200 : 2300);
    }
    const reopened = toEditorOperation(parseOperationLoose(exported));
    expect(reopened.simingActionDelays).toEqual(operation.simingActionDelays);
    expect(reopened.simingSlotExtraDelays).toEqual(saved.simingSlotExtraDelays);
    const cleared = toMaaOperation({ ...reopened, simingSlotExtraDelays: undefined });
    expect(toEditorOperation(parseOperationLoose(cleared)).simingSlotExtraDelays).toBeUndefined();
  } finally {
    vi.unstubAllGlobals();
  }
});

it("rejects invalid round ranges instead of treating them as all rounds", () => {
  expect(parseSimingDelayRounds("")).toEqual([]);
  expect(parseSimingDelayRounds("2、4 - 6")).toEqual([[2, 2], [4, 6]]);
  for (const value of ["0", "5-2", "2,", "2-"]) {
    expect(parseSimingDelayRounds(value)).toBeUndefined();
  }
});
