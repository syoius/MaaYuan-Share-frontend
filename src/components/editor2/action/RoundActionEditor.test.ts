import { Provider, createStore } from "jotai";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

import { editorAtoms } from "../editor-state";
import { ActionEditor } from "./RoundActionEditor";
import { editorActionsToRoundActions, roundActionsToEditorActions } from "./roundMapping";

vi.mock("./FloatingActionRecorder", () => ({ FloatingActionRecorder: () => null }));

it("opens restart shortcuts across rounds and adds the selected restart to the clicked round", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const store = createStore();
  store.set(editorAtoms.actions, roundActionsToEditorActions({ "1": [["1普"]], "2": [["1普"]] }));
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const toggles = () => [...host.querySelectorAll<HTMLButtonElement>("button[aria-expanded]")];

  try {
    await act(async () =>
      root.render(createElement(Provider, { store }, createElement(ActionEditor))),
    );
    expect(toggles().map((button) => button.getAttribute("aria-expanded"))).toEqual(["false", "false"]);

    await act(async () => toggles()[0].click());
    expect(toggles().map((button) => button.getAttribute("aria-expanded"))).toEqual(["true", "true"]);

    const tableView = [...host.querySelectorAll("button")].find(
      (button) => button.textContent === "类表格视图",
    )!;
    await act(async () => tableView.click());
    expect(toggles().map((button) => button.getAttribute("aria-expanded"))).toEqual(["true", "true"]);

    const panel = host.querySelector("#restart-controls-2")!;
    const generalGroup = panel.querySelector('[role="group"][aria-label="无需指定号位"]')!;
    const slotGroup = panel.querySelector('[role="group"][aria-label="按号位检测"]')!;
    expect(generalGroup.querySelector("select")).toBeNull();
    expect([...generalGroup.querySelectorAll("button")].map((button) => button.textContent)).toEqual([
      "全灭重开", "左上角重开", "无橙星重开", "无紫星重开", "无蓝星重开",
    ]);
    expect([...slotGroup.querySelectorAll("button")].map((button) => button.textContent)).toEqual([
      "阵亡检测重开", "退场检测重开", "不足2龙气重开", "未被复制重开",
    ]);
    const slot = slotGroup.querySelector("select")!;
    await act(async () => {
      slot.value = "3";
      slot.dispatchEvent(new Event("change", { bubbles: true }));
    });
    const restart = [...slotGroup.querySelectorAll("button")].find(
      (button) => button.textContent === "阵亡检测重开",
    )!;
    await act(async () => restart.click());
    const restartAll = [...generalGroup.querySelectorAll("button")].find(
      (button) => button.textContent === "全灭重开",
    )!;
    await act(async () => restartAll.click());

    const rounds = editorActionsToRoundActions(store.get(editorAtoms.actions));
    expect(rounds["1"].map(([token]) => token)).toEqual(["1普"]);
    expect(rounds["2"].map(([token]) => token)).toEqual(["1普", "重开:检测3号位阵亡", "重开:全灭"]);

    await act(async () => toggles()[1].click());
    expect(toggles().map((button) => button.getAttribute("aria-expanded"))).toEqual(["false", "false"]);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
