import { afterEach, describe, expect, it, vi } from "vitest";

import { roundActionsToEditorActions } from "./action/roundMapping";
import { toEditorOperation, toMaaOperation } from "./reconciliation";
import { toSimingOperation, toSimingOperationRemote } from "./siming-export";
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
    expect(legacy.simingActionDelays).toEqual({ ...delays, roundStart: 4000 });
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
