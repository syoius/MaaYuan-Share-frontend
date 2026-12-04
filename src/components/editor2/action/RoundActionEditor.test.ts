import { Provider, createStore } from "jotai";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

import { AppToaster } from "../../Toaster";
import { editorAtoms, historyAtom } from "../editor-state";
import { ActionEditor } from "./RoundActionEditor";
import { editorActionsToRoundActions, roundActionsToEditorActions } from "./roundMapping";

vi.mock("./FloatingActionRecorder", () => ({ FloatingActionRecorder: () => null }));

it("adds and removes full restarts without shifting empty rounds, with one undo step per batch", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const store = createStore();
  const initialRounds = {
    "1": [["1普"]],
    "2": [["重开:全灭"]],
    "3": [["重开:全灭"], ["2大"], ["重开:无橙星"]],
  };
  store.set(editorAtoms.actions, roundActionsToEditorActions(initialRounds));
  const showToast = vi.spyOn(AppToaster, "show").mockReturnValue("batch-restart");
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);

  const readTokens = () => Object.fromEntries(
    Object.entries(editorActionsToRoundActions(store.get(editorAtoms.actions))).map(
      ([round, entries]) => [round, entries.map(([token]) => token)],
    ),
  );
  const openBatchAction = async (label: string) => {
    const trigger = Array.from(host.querySelectorAll("button")).find(
      (button) => button.textContent === "全局操作",
    )!;
    await act(async () => trigger.click());
    return Array.from(document.querySelectorAll<HTMLElement>(".bp4-menu-item")).find(
      (item) => item.textContent === label,
    )!;
  };
  const runBatch = async (label: string) => {
    const action = await openBatchAction(label);
    await act(async () => action.click());
  };

  try {
    await act(async () =>
      root.render(createElement(Provider, { store }, createElement(ActionEditor))),
    );
    const addRound = Array.from(host.querySelectorAll("button")).find(
      (button) => button.textContent === "新增回合",
    )!;
    await act(async () => addRound.click());
    const historyBefore = store.get(historyAtom).index;

    await runBatch("全局全灭重开");
    expect(readTokens()).toEqual({
      "1": ["1普", "重开:全灭"],
      "2": ["重开:全灭"],
      "3": ["重开:全灭", "2大", "重开:无橙星"],
      "4": ["重开:全灭"],
    });
    expect(store.get(historyAtom).index).toBe(historyBefore + 1);
    expect(showToast).toHaveBeenLastCalledWith(expect.objectContaining({
      message: "已为 2 个回合添加全灭重开，跳过 2 个已有回合",
    }));

    await runBatch("全局全灭重开");
    expect(store.get(historyAtom).index).toBe(historyBefore + 1);
    expect(showToast).toHaveBeenLastCalledWith({ message: "所有回合都已有全灭重开" });

    await runBatch("取消全局全灭重开");
    const cleared = { "1": ["1普"], "2": [], "3": ["2大", "重开:无橙星"], "4": [] };
    expect(readTokens()).toEqual(cleared);
    expect(host.querySelector("#round-action-controls-2")).not.toBeNull();
    expect(host.querySelector("#round-action-controls-3")).not.toBeNull();
    expect(showToast).toHaveBeenLastCalledWith(expect.objectContaining({
      message: "已移除 4 个回合的全灭重开",
    }));
    expect(store.get(historyAtom).index).toBe(historyBefore + 2);
    expect((await openBatchAction("取消全局全灭重开")).getAttribute("aria-disabled")).toBe("true");

    await act(async () => store.set(historyAtom, (history) => ({ ...history, index: history.index - 1 })));
    expect(readTokens()).toEqual({
      "1": ["1普", "重开:全灭"],
      "2": ["重开:全灭"],
      "3": ["重开:全灭", "2大", "重开:无橙星"],
      "4": ["重开:全灭"],
    });

    await act(async () => store.set(historyAtom, (history) => ({ ...history, index: history.index - 1 })));
    expect(readTokens()).toEqual({
      "1": ["1普"],
      "2": ["重开:全灭"],
      "3": ["重开:全灭", "2大", "重开:无橙星"],
      "4": [],
    });

    await act(async () => store.set(historyAtom, (history) => ({ ...history, index: history.index + 2 })));
    expect(readTokens()).toEqual(cleared);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    showToast.mockRestore();
    vi.unstubAllGlobals();
  }
});

it("shares the wait input across rounds without changing existing wait actions", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const store = createStore();
  const initialRounds = { "1": [["额外:等待:1500"]], "2": [["2普"]] };
  store.set(editorAtoms.actions, roundActionsToEditorActions(initialRounds));
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);

  const controls = (round: number) => host.querySelector(`#round-action-controls-${round}`)!;
  const waitInput = (round: number) => controls(round).querySelector<HTMLInputElement>('input[placeholder="毫秒"]')!;
  const changeWait = async (round: number, duration: string) => {
    const input = waitInput(round);
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, duration);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };
  const toggleGlobalWait = async (enabled: boolean) => {
    const trigger = Array.from(host.querySelectorAll("button")).find(
      (button) => button.textContent === "全局操作",
    )!;
    await act(async () => trigger.click());
    const item = document.querySelector<HTMLElement>('[role="menuitemcheckbox"]')!;
    expect(item.textContent).toBe("全局等待");
    expect(item.getAttribute("aria-checked")).toBe(String(enabled));
    await act(async () => item.click());
  };

  try {
    await act(async () =>
      root.render(createElement(Provider, { store }, createElement(ActionEditor))),
    );
    await changeWait(1, "1800");
    expect(waitInput(2).value).toBe("1000");

    await toggleGlobalWait(false);
    expect(waitInput(2).value).toBe("1800");
    await changeWait(1, "2000");
    expect(waitInput(2).value).toBe("2000");
    expect(editorActionsToRoundActions(store.get(editorAtoms.actions))).toEqual(initialRounds);

    const addRound = Array.from(host.querySelectorAll("button")).find(
      (button) => button.textContent === "新增回合",
    )!;
    await act(async () => addRound.click());
    expect(waitInput(3).value).toBe("2000");
    const addWait = Array.from(controls(2).querySelectorAll("button")).find(
      (button) => button.textContent === "＋额外",
    )!;
    await act(async () => addWait.click());
    const rounds = editorActionsToRoundActions(store.get(editorAtoms.actions));
    expect(rounds["1"]).toEqual(initialRounds["1"]);
    expect(rounds["2"].map(([token]) => token)).toEqual(["2普", "额外:等待:2000"]);

    await toggleGlobalWait(true);
    await changeWait(1, "3000");
    expect(waitInput(2).value).toBe("2000");
    expect(waitInput(3).value).toBe("2000");
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it("opens restart shortcuts across rounds and adds the selected restart to the clicked round", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const store = createStore();
  store.set(editorAtoms.actions, roundActionsToEditorActions({ "1": [["1普"]], "2": [["1普"]] }));
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const toggles = () =>
    Array.from(host.querySelectorAll<HTMLButtonElement>('button[aria-controls^="restart-controls-"]'));

  try {
    await act(async () =>
      root.render(createElement(Provider, { store }, createElement(ActionEditor))),
    );
    expect(toggles().map((button) => button.getAttribute("aria-expanded"))).toEqual(["false", "false"]);

    await act(async () => toggles()[0].click());
    expect(toggles().map((button) => button.getAttribute("aria-expanded"))).toEqual(["true", "true"]);

    const tableView = Array.from(host.querySelectorAll("button")).find(
      (button) => button.textContent === "类表格视图",
    )!;
    await act(async () => tableView.click());
    expect(toggles().map((button) => button.getAttribute("aria-expanded"))).toEqual(["true", "true"]);

    const panel = host.querySelector("#restart-controls-2")!;
    const generalGroup = panel.querySelector('[role="group"][aria-label="无需指定号位"]')!;
    const slotGroup = panel.querySelector('[role="group"][aria-label="按号位检测"]')!;
    expect(generalGroup.querySelector("select")).toBeNull();
    expect(Array.from(generalGroup.querySelectorAll("button"), (button) => button.textContent)).toEqual([
      "全灭重开", "左上角重开", "无橙星重开", "无紫星重开", "无蓝星重开",
    ]);
    expect(Array.from(slotGroup.querySelectorAll("button"), (button) => button.textContent)).toEqual([
      "阵亡检测重开", "退场检测重开", "不足2龙气重开", "未被复制重开",
    ]);
    const slot = slotGroup.querySelector("select")!;
    await act(async () => {
      slot.value = "3";
      slot.dispatchEvent(new Event("change", { bubbles: true }));
    });
    const restart = Array.from(slotGroup.querySelectorAll("button")).find(
      (button) => button.textContent === "阵亡检测重开",
    )!;
    await act(async () => restart.click());
    const restartAll = Array.from(generalGroup.querySelectorAll("button")).find(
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

it("changes a basic action in place from either view", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const store = createStore();
  const round = [["1普"], ["额外:等待:1000"], ["2大", "目标位:3"], ["2下"]];
  store.set(editorAtoms.actions, roundActionsToEditorActions({ "1": round }));
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);

  const actionButtons = () =>
    Array.from(host.querySelectorAll<HTMLButtonElement>('button[aria-label^="编辑动作："]'));
  const getRound = () => editorActionsToRoundActions(store.get(editorAtoms.actions))["1"];

  try {
    await act(async () =>
      root.render(createElement(Provider, { store }, createElement(ActionEditor))),
    );
    expect(actionButtons()).toHaveLength(3);
    const inlineRemoveButtons = () =>
      Array.from(host.querySelectorAll('button[aria-label="移除此动作"]'));
    expect(inlineRemoveButtons()).toHaveLength(4);
    expect(
      inlineRemoveButtons().filter((button) => button.parentElement?.classList.contains("md:inline-flex")),
    ).toHaveLength(3);

    await act(async () => actionButtons()[1].click());
    const menu = document.querySelector('[aria-label="选择动作类型"]')!;
    expect(Array.from(menu.querySelectorAll("button"), (button) => button.textContent)).toEqual([
      "A", "↑", "↓", "圈", "＋", "删",
    ]);
    expect(menu.querySelector('button[aria-pressed="true"]')?.textContent).toBe("↑");
    const attack = menu.querySelector<HTMLButtonElement>('button[aria-label="普攻 A"]')!;
    await act(async () => attack.click());
    expect(getRound().map(([token]) => token)).toEqual(["1普", "额外:等待:1000", "2普", "2下"]);
    expect(getRound()[2]).toContain("目标位:3");

    const tableView = Array.from(host.querySelectorAll("button")).find(
      (button) => button.textContent === "类表格视图",
    )!;
    await act(async () => tableView.click());
    expect(inlineRemoveButtons()).toHaveLength(4);
    const action = actionButtons().find((button) => button.textContent === "3A")!;
    await act(async () => action.click());
    const circle = document.querySelector<HTMLButtonElement>(
      '[aria-label="选择动作类型"] button[aria-label="圈"]',
    )!;
    await act(async () => circle.click());

    expect(getRound().map(([token]) => token)).toEqual(["1普", "额外:等待:1000", "2sp", "2下"]);
    expect(getRound()[2]).toContain("目标位:3");

    await act(async () => actionButtons().find((button) => button.textContent === "3圈")!.click());
    const remove = document.querySelector<HTMLButtonElement>(
      '[aria-label="选择动作类型"] button[aria-label="移除此动作"]',
    )!;
    await act(async () => remove.click());
    expect(getRound().map(([token]) => token)).toEqual(["1普", "额外:等待:1000", "2下"]);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it("inserts successive actions from the existing controls after the chosen action", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const store = createStore();
  store.set(editorAtoms.actions, roundActionsToEditorActions({ "1": [["1普"], ["2下"]] }));
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);

  const click = async (button: HTMLButtonElement) => act(async () => button.click());
  const roundTokens = () =>
    editorActionsToRoundActions(store.get(editorAtoms.actions))["1"].map(([token]) => token);

  try {
    await act(async () =>
      root.render(createElement(Provider, { store }, createElement(ActionEditor))),
    );
    await click(host.querySelector<HTMLButtonElement>('button[aria-label^="编辑动作："]')!);
    const followingAction = host.querySelectorAll<HTMLButtonElement>(
      'button[aria-label^="编辑动作："]',
    )[1];
    await click(document.querySelector<HTMLButtonElement>('button[aria-label="在此动作后插入"]')!);

    const controls = () => host.querySelector("#round-action-controls-1")!;
    const clickControl = (label: string) =>
      click(
        Array.from(controls().querySelectorAll("button")).find((button) => button.textContent === label)!,
      );
    expect(controls().querySelector('[role="status"]')?.textContent).toBe("在第 1 个动作后插入");

    const slot = controls().querySelector<HTMLSelectElement>('select[aria-label="基础动作号位"]')!;
    await act(async () => {
      slot.value = "4";
      slot.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await clickControl("圈");
    expect(host.querySelectorAll('button[aria-label^="编辑动作："]')[2]).toBe(followingAction);
    await clickControl("←");
    await clickControl("＋额外");
    await clickControl("＋重开");

    expect(roundTokens()).toEqual([
      "1普", "4sp", "额外:左侧目标", "额外:等待:1000", "重开:全灭", "2下",
    ]);
    const tableView = Array.from(host.querySelectorAll("button")).find(
      (button) => button.textContent === "类表格视图",
    )!;
    await click(tableView);
    expect(controls().querySelector('[role="status"]')?.textContent).toBe("在第 5 个动作后插入");

    await click(
      host.querySelector<HTMLButtonElement>(
        'button[aria-label^="在此动作后插入："][aria-label$="切换左侧目标"]',
      )!,
    );
    await clickControl("→");
    await clickControl("结束插入");

    const mobileSwitch = host.querySelector<HTMLButtonElement>(
      'button[aria-label^="目标切换操作："][aria-label$="切换右侧目标"]',
    )!;
    expect(mobileSwitch.closest(".editor-round-chip")?.querySelector("span.md\\:hidden")).not.toBeNull();
    await click(mobileSwitch);
    const switchMenu = document.querySelector('[aria-label="目标切换操作"]')!;
    expect(Array.from(switchMenu.querySelectorAll("button"), (button) => button.textContent)).toEqual([
      "＋", "删",
    ]);
    await click(switchMenu.querySelector<HTMLButtonElement>('button[aria-label="在此动作后插入"]')!);
    expect(controls().querySelector('[role="status"]')?.textContent).toBe("在第 4 个动作后插入");
    await clickControl("结束插入");
    await clickControl("A");

    expect(roundTokens()).toEqual([
      "1普", "4sp", "额外:左侧目标", "额外:右侧目标", "额外:等待:1000", "重开:全灭", "2下", "4普",
    ]);
    expect(controls().querySelector('[role="status"]')).toBeNull();
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it("inserts successive actions before the anchor in click order and can switch back to after", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const store = createStore();
  store.set(editorAtoms.actions, roundActionsToEditorActions({ "1": [["1大"], ["2下"]] }));
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);

  const click = async (button: HTMLButtonElement) => act(async () => button.click());
  const roundTokens = () =>
    editorActionsToRoundActions(store.get(editorAtoms.actions))["1"].map(([token]) => token);

  try {
    await act(async () =>
      root.render(createElement(Provider, { store }, createElement(ActionEditor))),
    );
    await click(host.querySelector<HTMLButtonElement>('button[aria-label^="编辑动作："]')!);
    await click(document.querySelector<HTMLButtonElement>('button[aria-label="在此动作后插入"]')!);

    const controls = host.querySelector("#round-action-controls-1")!;
    const status = () => controls.querySelector('[role="status"]')?.textContent;
    const clickControl = (label: string) =>
      click(Array.from(controls.querySelectorAll("button")).find((button) => button.textContent === label)!);

    await clickControl("后");
    expect(status()).toBe("在第 1 个动作前插入");
    await clickControl("A");
    await clickControl("＋额外");
    expect(roundTokens()).toEqual(["1普", "额外:等待:1000", "1大", "2下"]);
    expect(status()).toBe("在第 3 个动作前插入");

    await clickControl("前");
    expect(status()).toBe("在第 3 个动作后插入");
    await clickControl("＋重开");
    expect(roundTokens()).toEqual(["1普", "额外:等待:1000", "1大", "重开:全灭", "2下"]);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it.each([true, false])("warns only for explicitly selected targets (%s) and preserves each action", async (explicit) => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const store = createStore();
  store.set(editorAtoms.operationBase, {
    ...store.get(editorAtoms.operationBase),
    recorderMeta: {
      version: 2,
      initialEnemies: [1, 2, 3],
      initialMain: 1,
      changes: explicit ? {} : { "1": { "2": { target: 2 } } },
    },
  });
  const switchEntry = explicit ? ["额外:右侧目标", "自动切换"] : ["额外:右侧目标"];
  store.set(editorAtoms.actions, roundActionsToEditorActions({
    "1": [["1普", "目标位:1"], switchEntry, explicit ? ["2普", "指定目标位:2"] : ["2普"]],
    "2": [switchEntry, ["3普", "目标位:3"]],
  }));
  const showToast = vi.spyOn(AppToaster, "show").mockReturnValue("manual-target-switch");
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);

  try {
    await act(async () =>
      root.render(createElement(Provider, { store }, createElement(ActionEditor))),
    );
    const firstAttack = host.querySelector<HTMLButtonElement>('button[aria-label^="编辑动作："]')!;
    await act(async () => firstAttack.click());
    const insert = document.querySelector<HTMLButtonElement>('button[aria-label="在此动作后插入"]')!;
    await act(async () => insert.click());

    const controls = host.querySelector("#round-action-controls-1")!;
    const clickControl = async (label: string) => {
      const button = Array.from(controls.querySelectorAll("button"))
        .find((candidate) => candidate.textContent === label)!;
      await act(async () => button.click());
    };
    await clickControl("→");
    if (explicit) {
      expect(showToast).toHaveBeenCalledWith({
        intent: "warning",
        message: "后续动作已有指定目标，请查看「快速编辑」页面，确认敌方目标。",
      }, "manual-target-switch");
    }
    expect(controls.querySelector('[role="status"]')?.textContent).toBe("在第 2 个动作后插入");
    await clickControl("→");
    expect(controls.querySelector('[role="status"]')?.textContent).toBe("在第 3 个动作后插入");
    await clickControl("＋额外");
    expect(showToast).toHaveBeenCalledTimes(explicit ? 2 : 0);

    const rounds = editorActionsToRoundActions(store.get(editorAtoms.actions));
    expect(rounds["1"]).toEqual([
      ["1普", "目标位:1"],
      ["额外:右侧目标"],
      ["额外:右侧目标"],
      ["额外:等待:1000"],
      switchEntry,
      ["2普", explicit ? "指定目标位:2" : "目标位:2"],
    ]);
    expect(rounds["2"]).toEqual([
      switchEntry, ["3普", "目标位:3"],
    ]);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    showToast.mockRestore();
    vi.unstubAllGlobals();
  }
});

it("edits a wait in place from either view and accepts zero or a custom duration", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const store = createStore();
  store.set(
    editorAtoms.actions,
    roundActionsToEditorActions({ "1": [["1普"], ["额外:等待:1000"], ["2大"]] }),
  );
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);

  const editWait = async (previous: string, duration: string) => {
    const trigger = host.querySelector<HTMLButtonElement>('button[aria-label^="编辑等待："]')!;
    await act(async () => trigger.click());
    const form = document.querySelector<HTMLFormElement>('form[aria-label="编辑等待时间"]')!;
    const input = form.querySelector("input")!;
    expect(input.value).toBe(previous);
    expect(document.activeElement).not.toBe(input);
    if (previous === "1000") {
      await act(async () => {
        input.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, clientX: 10, clientY: 10 }));
        document.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, clientX: 30, clientY: 10 }));
      });
      const dragging = host.querySelector('[class*="before:border-dashed"]') !== null;
      await act(async () => document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true })));
      expect(dragging).toBe(false);

      await act(async () => {
        input.dispatchEvent(new TouchEvent("touchstart", {
          bubbles: true,
          touches: [{ clientX: 10, clientY: 10 } as Touch],
        }));
        await new Promise((resolve) => setTimeout(resolve, 220));
        document.dispatchEvent(new TouchEvent("touchmove", {
          bubbles: true,
          touches: [{ clientX: 30, clientY: 10 } as Touch],
        }));
      });
      const touchDragging = host.querySelector('[class*="before:border-dashed"]') !== null;
      await act(async () => document.dispatchEvent(new TouchEvent("touchend", { bubbles: true })));
      expect(touchDragging).toBe(false);
    }
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, duration);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => form.querySelector("button")!.click());

    return editorActionsToRoundActions(store.get(editorAtoms.actions))["1"].map(([token]) => token);
  };

  try {
    await act(async () =>
      root.render(createElement(Provider, { store }, createElement(ActionEditor))),
    );
    expect(await editWait("1000", "2500")).toEqual(["1普", "额外:等待:2500", "2大"]);

    const tableView = Array.from(host.querySelectorAll("button")).find(
      (button) => button.textContent === "类表格视图",
    )!;
    await act(async () => tableView.click());
    expect(await editWait("2500", "0")).toEqual(["1普", "额外:等待:0", "2大"]);

    const chainView = Array.from(host.querySelectorAll("button")).find(
      (button) => button.textContent === "动作链视图",
    )!;
    await act(async () => chainView.click());
    const chip = host.querySelector<HTMLButtonElement>('button[aria-label^="编辑等待："]')!;
    await act(async () => {
      chip.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, clientX: 10, clientY: 10 }));
      document.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, clientX: 30, clientY: 10 }));
    });
    const draggedChip = host.querySelector('[class*="before:border-dashed"]');
    await act(async () => {
      document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
      // dnd-kit briefly suppresses click events after an activated drag.
      await new Promise((resolve) => setTimeout(resolve, 60));
    });
    expect(draggedChip).not.toBeNull();
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it("changes the slot of a detection restart without changing the condition or its position", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const store = createStore();
  store.set(
    editorAtoms.actions,
    roundActionsToEditorActions({
      "1": [["1普"], ["重开:检测2号位龙气"], ["重开:全灭"], ["5下"]],
    }),
  );
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);

  const switchSlot = async (previous: string, slot: string) => {
    const triggers = host.querySelectorAll<HTMLButtonElement>('button[aria-label^="编辑重开号位："]');
    expect(triggers).toHaveLength(1);
    await act(async () => triggers[0].click());
    const options = document.querySelector('[aria-label="切换重开号位"]')!;
    expect(Array.from(options.querySelectorAll("button"), (button) => button.textContent)).toEqual([
      "1", "2", "3", "4", "5",
    ]);
    expect(options.querySelector('[aria-pressed="true"]')?.textContent).toBe(previous);
    await act(async () => options.querySelector<HTMLButtonElement>(`[aria-label="${slot} 号位"]`)!.click());
    return editorActionsToRoundActions(store.get(editorAtoms.actions))["1"].map(([token]) => token);
  };

  try {
    await act(async () =>
      root.render(createElement(Provider, { store }, createElement(ActionEditor))),
    );
    expect(await switchSlot("2", "5")).toEqual(["1普", "重开:检测5号位龙气", "重开:全灭", "5下"]);
    const tableView = Array.from(host.querySelectorAll("button")).find(
      (button) => button.textContent === "类表格视图",
    )!;
    await act(async () => tableView.click());
    expect(await switchSlot("5", "1")).toEqual(["1普", "重开:检测1号位龙气", "重开:全灭", "5下"]);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
