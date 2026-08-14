import os from "node:os";
import path from "node:path";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setRuntimeMode } from "../../../src/runtime/mode.js";
import {
  __resetSettingsForTests,
  getCompactOutputMode,
  getResponseStreamingMode,
  getSendDiffFileAttachments,
  getShowAssistantRunFooter,
  getShowThinkingContent,
  getScheduledTaskDeliveries,
  getTtsMode,
  loadSettings,
  setCompactOutputMode,
  setResponseStreamingMode,
  setSendDiffFileAttachments,
  setShowAssistantRunFooter,
  setShowThinkingContent,
  setScheduledTasks,
  addScheduledTaskDelivery,
  removeScheduledTaskDelivery,
} from "../../../src/app/stores/settings-store.js";

describe("app/stores/settings-store", () => {
  let tempHome: string;

  beforeEach(async () => {
    delete process.env.INITIAL_SETTINGS_PRESET;
    tempHome = await mkdtemp(path.join(os.tmpdir(), "opencode-telegram-settings-store-"));
    process.env.OPENCODE_TELEGRAM_HOME = tempHome;
    setRuntimeMode("installed");
    await __resetSettingsForTests();
  });

  afterEach(async () => {
    delete process.env.OPENCODE_TELEGRAM_HOME;
    await __resetSettingsForTests();
    await rm(tempHome, { recursive: true, force: true });
  });

  it.each([
    { oldValue: true, expectedMode: "all" },
    { oldValue: false, expectedMode: "off" },
  ] as const)(
    "migrates ttsEnabled=$oldValue to $expectedMode mode",
    async ({ oldValue, expectedMode }) => {
      await writeFile(
        path.join(tempHome, "settings.json"),
        JSON.stringify({ ttsEnabled: oldValue }, null, 2),
      );

      await loadSettings();

      expect(getTtsMode()).toBe(expectedMode);
    },
  );

  it("uses disabled compact output mode by default", async () => {
    await loadSettings();

    expect(getCompactOutputMode()).toBe(false);
  });

  it("restores settings from the stable backup before reading on startup", async () => {
    await writeFile(
      path.join(tempHome, "settings.json.bak"),
      JSON.stringify({ compactOutputMode: true }),
    );

    await loadSettings();

    expect(getCompactOutputMode()).toBe(true);
    expect(JSON.parse(await readFile(path.join(tempHome, "settings.json")))).toMatchObject({
      compactOutputMode: true,
    });
  });

  it("loads compact output mode from settings.json", async () => {
    await writeFile(path.join(tempHome, "settings.json"), JSON.stringify({ compactOutputMode: true }));

    await loadSettings();

    expect(getCompactOutputMode()).toBe(true);
  });

  it("shows thinking content by default", async () => {
    await loadSettings();

    expect(getShowThinkingContent()).toBe(true);
  });

  it("shows assistant run footer by default", async () => {
    await loadSettings();

    expect(getShowAssistantRunFooter()).toBe(true);
  });

  it("applies INITIAL_SETTINGS_PRESET for settings not yet persisted", async () => {
    vi.resetModules();
    vi.stubEnv(
      "INITIAL_SETTINGS_PRESET",
      '{"showAssistantRunFooter":false,"compactOutputMode":true,"ttsMode":"auto","responseStreamingMode":"draft","sendDiffFileAttachments":false,"showThinkingContent":false}',
    );

    const store = await import("../../../src/app/stores/settings-store.js");
    await store.loadSettings();

    expect(store.getShowAssistantRunFooter()).toBe(false);
    expect(store.getCompactOutputMode()).toBe(true);
    expect(store.getTtsMode()).toBe("auto");
    expect(store.getResponseStreamingMode()).toBe("draft");
    expect(store.getSendDiffFileAttachments()).toBe(false);
    expect(store.getShowThinkingContent()).toBe(false);

    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("does not overwrite a persisted setting with INITIAL_SETTINGS_PRESET", async () => {
    await writeFile(
      path.join(tempHome, "settings.json"),
      JSON.stringify({ showAssistantRunFooter: true }),
    );
    vi.resetModules();
    vi.stubEnv("INITIAL_SETTINGS_PRESET", '{"showAssistantRunFooter":false}');
    vi.stubEnv("OPENCODE_TELEGRAM_HOME", tempHome);

    const store = await import("../../../src/app/stores/settings-store.js");
    await store.loadSettings();

    expect(store.getShowAssistantRunFooter()).toBe(true);

    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("throws on unknown keys in INITIAL_SETTINGS_PRESET", async () => {
    vi.resetModules();
    vi.stubEnv("INITIAL_SETTINGS_PRESET", '{"unknownKey":true,"compactOutputMode":true}');

    await expect((async () => {
      const store = await import("../../../src/app/stores/settings-store.js");
      await store.loadSettings();
    })()).rejects.toThrow(/unknown key "unknownKey"/);

    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("throws when a preset key has the wrong type", async () => {
    vi.resetModules();
    vi.stubEnv("INITIAL_SETTINGS_PRESET", '{"compactOutputMode":"yes"}');

    await expect((async () => {
      const store = await import("../../../src/app/stores/settings-store.js");
      await store.loadSettings();
    })()).rejects.toThrow(/"compactOutputMode" must be a boolean/);

    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("loads thinking content setting from settings.json", async () => {
    await writeFile(path.join(tempHome, "settings.json"), JSON.stringify({ showThinkingContent: false }));

    await loadSettings();

    expect(getShowThinkingContent()).toBe(false);
  });

  it("sends diff file attachments by default", async () => {
    await loadSettings();

    expect(getSendDiffFileAttachments()).toBe(true);
  });

  it("uses edit response streaming mode by default", async () => {
    await loadSettings();

    expect(getResponseStreamingMode()).toBe("edit");
  });

  it("loads response streaming mode from settings.json", async () => {
    await writeFile(path.join(tempHome, "settings.json"), JSON.stringify({ responseStreamingMode: "draft" }));

    await loadSettings();

    expect(getResponseStreamingMode()).toBe("draft");
  });

  it("loads diff file attachment setting from settings.json", async () => {
    await writeFile(
      path.join(tempHome, "settings.json"),
      JSON.stringify({ sendDiffFileAttachments: false }),
    );

    await loadSettings();

    expect(getSendDiffFileAttachments()).toBe(false);
  });

  it("loads assistant run footer setting from settings.json", async () => {
    await writeFile(
      path.join(tempHome, "settings.json"),
      JSON.stringify({ showAssistantRunFooter: false }),
    );

    await loadSettings();

    expect(getShowAssistantRunFooter()).toBe(false);
  });

  it("persists compact output mode to settings.json", async () => {
    await loadSettings();

    setCompactOutputMode(true);

    expect(getCompactOutputMode()).toBe(true);
    await vi.waitFor(async () => {
      const settings = JSON.parse(await readFile(path.join(tempHome, "settings.json"), "utf-8"));
      expect(settings.compactOutputMode).toBe(true);
    });

    setCompactOutputMode(false);

    expect(getCompactOutputMode()).toBe(false);
    await vi.waitFor(async () => {
      const settings = JSON.parse(await readFile(path.join(tempHome, "settings.json"), "utf-8"));
      expect(settings.compactOutputMode).toBe(false);
    });
  });

  it("persists thinking content setting to settings.json", async () => {
    await loadSettings();

    setShowThinkingContent(false);

    expect(getShowThinkingContent()).toBe(false);
    await vi.waitFor(async () => {
      const settings = JSON.parse(await readFile(path.join(tempHome, "settings.json"), "utf-8"));
      expect(settings.showThinkingContent).toBe(false);
    });
  });

  it("persists diff file attachment setting to settings.json", async () => {
    await loadSettings();

    setSendDiffFileAttachments(false);

    expect(getSendDiffFileAttachments()).toBe(false);
    await vi.waitFor(async () => {
      const settings = JSON.parse(await readFile(path.join(tempHome, "settings.json"), "utf-8"));
      expect(settings.sendDiffFileAttachments).toBe(false);
    });
  });

  it("persists assistant run footer setting to settings.json", async () => {
    await loadSettings();

    setShowAssistantRunFooter(false);

    expect(getShowAssistantRunFooter()).toBe(false);
    await vi.waitFor(async () => {
      const settings = JSON.parse(await readFile(path.join(tempHome, "settings.json"), "utf-8"));
      expect(settings.showAssistantRunFooter).toBe(false);
    });
  });

  it("persists response streaming mode to settings.json", async () => {
    await loadSettings();

    setResponseStreamingMode("draft");

    expect(getResponseStreamingMode()).toBe("draft");
    await vi.waitFor(async () => {
      const settings = JSON.parse(await readFile(path.join(tempHome, "settings.json"), "utf-8"));
      expect(settings.responseStreamingMode).toBe("draft");
    });
  });

  it("serializes each scheduled task snapshot before enqueueing it", async () => {
    await loadSettings();

    const firstWrite = setScheduledTasks([]);
    const secondWrite = setScheduledTasks([
      {
        id: "task-1",
        title: "Latest task",
        prompt: "run",
        kind: "once",
        runAt: "2026-08-14T12:00:00.000Z",
        nextRunAt: "2026-08-14T12:00:00.000Z",
        project: { name: "project", path: tempHome },
        model: { providerID: "provider", modelID: "model" },
        agent: "build",
        variant: null,
        lastStatus: "idle",
        lastError: null,
        lastRunAt: null,
        runCount: 0,
        createdAt: "2026-08-14T11:00:00.000Z",
        updatedAt: "2026-08-14T11:00:00.000Z",
      },
    ]);

    await firstWrite;
    expect(JSON.parse(await readFile(path.join(tempHome, "settings.json"), "utf-8"))).toMatchObject({
      scheduledTasks: [],
    });

    await secondWrite;

    const settings = JSON.parse(await readFile(path.join(tempHome, "settings.json"), "utf-8"));
    expect(settings.scheduledTasks).toHaveLength(1);
    expect(settings.scheduledTasks[0].title).toBe("Latest task");
  });

  it("rejects an awaited write and lets later writes proceed", async () => {
    await loadSettings();

    await mkdir(path.join(tempHome, "settings.json"));

    await expect(setScheduledTasks([])).rejects.toThrow();

    await rm(path.join(tempHome, "settings.json"), { recursive: true });
    await expect(setScheduledTasks([])).resolves.toBeUndefined();

    expect(JSON.parse(await readFile(path.join(tempHome, "settings.json"), "utf-8"))).toMatchObject(
      {
        scheduledTasks: [],
      },
    );
  });

  it("persists scheduled task deliveries and removes only the acknowledged delivery", async () => {
    await loadSettings();
    const delivery = {
      taskId: "task-1",
      scheduleSummary: "Once",
      prompt: "Run report",
      runAt: "2026-08-14T12:00:00.000Z",
      status: "success" as const,
      notificationText: "Completed",
      resultText: "Result",
    };

    await addScheduledTaskDelivery(delivery);
    expect(getScheduledTaskDeliveries()).toEqual([delivery]);
    expect(JSON.parse(await readFile(path.join(tempHome, "settings.json"), "utf-8"))).toMatchObject({
      scheduledTaskDeliveries: [delivery],
    });

    await removeScheduledTaskDelivery(delivery);
    expect(getScheduledTaskDeliveries()).toEqual([]);
  });
});
