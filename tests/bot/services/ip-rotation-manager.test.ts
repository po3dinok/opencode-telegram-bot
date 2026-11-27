import { afterEach, describe, expect, it } from "vitest";
import { IpRotationManager, MAX_CONSECUTIVE_ROTATION_FAILURES } from "../../../src/bot/services/ip-rotation-manager.js";

describe("IpRotationManager", () => {
  const manager = new IpRotationManager();
  afterEach(() => manager.__resetForTests());

  it("serializes concurrent rotations", async () => {
    let release: (() => void) | undefined;
    const first = manager.runProtected("first", () => new Promise<boolean>((resolve) => {
      release = () => resolve(true);
    }));
    await Promise.resolve();
    await expect(manager.runProtected("second", async () => true)).resolves.toEqual({ ran: false, reason: "busy" });
    release?.();
    await expect(first).resolves.toEqual({ ran: true, success: true });
  });

  it("opens the breaker after consecutive failures", async () => {
    for (let i = 0; i < MAX_CONSECUTIVE_ROTATION_FAILURES; i++) {
      await manager.runProtected("failure", async () => false);
    }
    expect(manager.isSuppressed()).toBe(true);
    await expect(manager.runProtected("suppressed", async () => true)).resolves.toEqual({ ran: false, reason: "suppressed" });
  });
});
