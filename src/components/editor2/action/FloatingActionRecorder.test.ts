import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

import { FloatingActionRecorder } from "./FloatingActionRecorder";

it("replaces a recorded action with the circle action without changing its metadata", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const onChange = vi.fn();

  try {
    await act(async () =>
      root.render(
        createElement(FloatingActionRecorder, {
          roundActions: { "1": [["2大", "目标位:3"], ["1普"]] },
          onChange,
        }),
      ),
    );
    const open = Array.from(document.querySelectorAll("button")).find(
      (button) => button.textContent === "快速编辑",
    )!;
    await act(async () => open.click());

    const action = document.querySelector<HTMLButtonElement>('button[title^="第 1 回合第 1 个动作"]')!;
    await act(async () => action.click());
    const circle = document.querySelector<HTMLButtonElement>('button[title="改为圈"]')!;
    await act(async () => circle.click());

    expect(onChange).toHaveBeenCalledWith({ "1": [["2sp", "目标位:3"], ["1普"]] });
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
