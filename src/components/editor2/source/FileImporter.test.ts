import { Provider, createStore } from "jotai";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

import cn from "../../../i18n/generated/cn";
import { rawTranslationsAtom } from "../../../i18n/i18n";
import { toEditorOperation } from "../reconciliation";
import { editorActionsToRoundActions } from "../action/roundMapping";
import { toSimingOperationRemote } from "../siming-export";
import { parseOperationLoose } from "../validation/schema";
import { FileImporter } from "./FileImporter";

it.each([
  { waitMs: 2000, explicit: false },
  { waitMs: 0, explicit: false },
  { waitMs: 0, explicit: true },
])("keeps $waitMs ms and slot rules through backend file import (explicit setting: $explicit)", async ({ waitMs, explicit }) => {
  const graph = {
    检测回合1: { recognition: "Custom", post_delay: waitMs, next: ["回合1行动1"] },
    回合1行动1: { text_doc: "3普", post_delay: 6000 },
    检测回合2: { post_delay: waitMs, next: ["检测回合3"] },
    检测回合3: { post_delay: waitMs, next: ["回合3行动1"] },
    回合3行动1: { text_doc: "1普", post_delay: 3000 },
    抄作业自定义延时: {
      attack_delay: "3000",
      ...(explicit ? { round_start_delay: String(waitMs) } : {}),
      slot_extra_delays: { "3": { attack: 3000, rounds: "1" } },
    },
  };
  const fetch = vi.fn(async () => Response.json({ content: JSON.stringify({
    检测回合1: { post_delay: 4000 },
    回合1行动1: { text_doc: "3普", post_delay: 3000 },
  }) })).mockImplementationOnce(async () => Response.json({
    actions: { "1": [["3普"]], "3": [["1普"]] },
    config_info: { level_name: "测试关卡", level_type: "主线" },
  }));
  vi.stubGlobal("fetch", fetch);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const onImport = vi.fn();
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const store = createStore();
  store.set(rawTranslationsAtom, { language: "cn", data: cn });
  try {
    await act(async () =>
      root.render(createElement(Provider, { store }, createElement(FileImporter, { onImport }))),
    );
    const input = host.querySelector("input")!;
    const file = new File([], "legacy.json");
    Object.defineProperty(file, "text", { value: async () => JSON.stringify(graph) });
    Object.defineProperty(input, "files", { value: [file] });
    await act(async () => input.dispatchEvent(new Event("change", { bubbles: true })));

    expect(fetch).toHaveBeenCalledTimes(1);
    const source = parseOperationLoose(JSON.parse(onImport.mock.calls[0][0]));
    const operation = toEditorOperation(source);
    expect(operation.stageName).toBe("测试关卡");
    const importedRounds = editorActionsToRoundActions(operation.actions);
    expect(importedRounds["2"]).toEqual([]);
    expect(importedRounds["3"]?.[0][0]).toBe("1普");
    expect(operation.simingActionDelays?.roundStart).toBe(waitMs);
    expect(operation.simingSlotExtraDelays).toEqual({ "3": { attack: 3000, rounds: "1" } });
    const exported = await toSimingOperationRemote(source, operation);
    expect(exported.actions["检测回合1"].post_delay).toBe(waitMs);
    expect(exported.actions["回合1行动1"].post_delay).toBe(6000);
    expect(toEditorOperation(parseOperationLoose(exported)).simingActionDelays?.roundStart).toBe(waitMs);
    expect(fetch).toHaveBeenCalledTimes(2);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
