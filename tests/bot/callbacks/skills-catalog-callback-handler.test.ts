import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Context } from "grammy";
import type { SkillCatalogItem } from "../../../src/app/services/skills-catalog-service.js";
import { interactionManager } from "../../../src/app/managers/interaction-manager.js";
import { handleSkillsCallback, type ProcessPromptDeps } from "../../../src/bot/callbacks/skills-catalog-callback-handler.js";
import {
  SKILLS_CALLBACK_CANCEL,
  SKILLS_CALLBACK_EXECUTE,
  SKILLS_CALLBACK_PREFIX,
} from "../../../src/bot/menus/skills-catalog-menu.js";
import { t } from "../../../src/i18n/index.js";

const mocked = vi.hoisted(() => ({
  getCurrentProjectMock: vi.fn(),
  processUserPromptMock: vi.fn(),
}));

vi.mock("../../../src/app/stores/settings-store.js", () => ({
  getCurrentProject: mocked.getCurrentProjectMock,
}));

vi.mock("../../../src/bot/handlers/prompt.js", () => ({
  processUserPrompt: mocked.processUserPromptMock,
}));

vi.mock("../../../src/utils/logger.js", () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

const SAMPLE_SKILLS: SkillCatalogItem[] = [
  { name: "analyze", description: "Analyze codebase" },
  { name: "refactor", description: "Refactor selected code" },
  { name: "document", description: "Generate documentation" },
];

function createDeps(): ProcessPromptDeps {
  return {
    bot: { api: { sendMessage: vi.fn().mockResolvedValue(undefined) } } as never,
    ensureEventSubscription: vi.fn().mockResolvedValue(undefined),
  };
}

function createContext(data: string, messageId: number): Context {
  return {
    chat: { id: 777 },
    callbackQuery: {
      data,
      message: {
        message_id: messageId,
      },
    } as Context["callbackQuery"],
    answerCallbackQuery: vi.fn().mockResolvedValue(undefined),
    deleteMessage: vi.fn().mockResolvedValue(undefined),
    editMessageText: vi.fn().mockResolvedValue(undefined),
    reply: vi.fn().mockResolvedValue(undefined),
    api: {
      sendMessage: vi.fn().mockResolvedValue(undefined),
    },
  } as unknown as Context;
}

function setupListState(messageId: number = 100): void {
  interactionManager.start({
    kind: "custom",
    expectedInput: "callback",
    metadata: {
      flow: "skills",
      stage: "list",
      messageId,
      projectDirectory: "/test/project",
      skills: SAMPLE_SKILLS,
      page: 0,
    },
  });
}

function setupConfirmState(skillName: string = "analyze", messageId: number = 100): void {
  interactionManager.start({
    kind: "custom",
    expectedInput: "mixed",
    metadata: {
      flow: "skills",
      stage: "confirm",
      messageId,
      projectDirectory: "/test/project",
      skillName,
    },
  });
}

describe("bot skills catalog callback handler", () => {
  beforeEach(() => {
    interactionManager.clear("test_setup");
    vi.clearAllMocks();

    mocked.getCurrentProjectMock.mockReset();
    mocked.getCurrentProjectMock.mockReturnValue({
      id: "project-1",
      worktree: "/test/project",
    });

    mocked.processUserPromptMock.mockReset();
    mocked.processUserPromptMock.mockResolvedValue(true);
  });

  it("returns false when callback data doesn't match prefix", async () => {
    const ctx = createContext("some-other-prefix:data", 100);
    const deps = createDeps();

    const handled = await handleSkillsCallback(ctx, deps);

    expect(handled).toBe(false);
    expect(ctx.answerCallbackQuery).not.toHaveBeenCalled();
  });

  it("handles inactive callback when no metadata exists", async () => {
    const ctx = createContext(`${SKILLS_CALLBACK_PREFIX}cancel`, 100);
    const deps = createDeps();

    const handled = await handleSkillsCallback(ctx, deps);

    expect(handled).toBe(true);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({
      text: t("skills.inactive_callback"),
      show_alert: true,
    });
  });

  it("handles inactive callback when messageId mismatches", async () => {
    setupListState(100);
    const ctx = createContext(`${SKILLS_CALLBACK_PREFIX}cancel`, 999);
    const deps = createDeps();

    const handled = await handleSkillsCallback(ctx, deps);

    expect(handled).toBe(true);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({
      text: t("skills.inactive_callback"),
      show_alert: true,
    });
  });

  it("handles cancel callback - clears interaction and deletes message", async () => {
    setupListState(100);
    const ctx = createContext(SKILLS_CALLBACK_CANCEL, 100);
    const deps = createDeps();

    const handled = await handleSkillsCallback(ctx, deps);

    expect(handled).toBe(true);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({ text: t("skills.cancelled_callback") });
    expect(ctx.deleteMessage).toHaveBeenCalledTimes(1);
    expect(interactionManager.getSnapshot()).toBeNull();
  });

  it("handles execute callback in confirm stage", async () => {
    setupConfirmState("analyze", 100);
    const ctx = createContext(SKILLS_CALLBACK_EXECUTE, 100);
    const deps = createDeps();

    const handled = await handleSkillsCallback(ctx, deps);

    expect(handled).toBe(true);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({ text: t("skills.execute_callback") });
    expect(ctx.deleteMessage).toHaveBeenCalledTimes(1);
    expect(interactionManager.getSnapshot()).toBeNull();

    // Should have called processUserPrompt via executeSkill
    expect(mocked.processUserPromptMock).toHaveBeenCalledTimes(1);
    const promptCall = mocked.processUserPromptMock.mock.calls[0];
    expect(promptCall[1]).toBe("/analyze");
    expect(promptCall[2]).toBe(deps);
  });

  it("handles execute callback when not in confirm stage - answers inactive", async () => {
    setupListState(100);
    const ctx = createContext(SKILLS_CALLBACK_EXECUTE, 100);
    const deps = createDeps();

    const handled = await handleSkillsCallback(ctx, deps);

    expect(handled).toBe(true);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({
      text: t("skills.inactive_callback"),
      show_alert: true,
    });
    expect(ctx.deleteMessage).not.toHaveBeenCalled();
    expect(mocked.processUserPromptMock).not.toHaveBeenCalled();
  });

  it("handles page navigation and edits keyboard", async () => {
    const manySkills: SkillCatalogItem[] = Array.from({ length: 15 }, (_, i) => ({
      name: `skill-${i}`,
      description: `Skill ${i}`,
    }));

    interactionManager.start({
      kind: "custom",
      expectedInput: "callback",
      metadata: {
        flow: "skills",
        stage: "list",
        messageId: 100,
        projectDirectory: "/test/project",
        skills: manySkills,
        page: 0,
      },
    });

    const pageData = `${SKILLS_CALLBACK_PREFIX}page:1`;
    const ctx = createContext(pageData, 100);
    const deps = createDeps();

    const handled = await handleSkillsCallback(ctx, deps);

    expect(handled).toBe(true);
    expect(ctx.editMessageText).toHaveBeenCalledTimes(1);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledTimes(1);

    const snapshot = interactionManager.getSnapshot();
    expect(snapshot).not.toBeNull();
    expect(snapshot!.metadata.stage).toBe("list");
    expect(snapshot!.metadata.page).toBe(1);
  });

  it("handles page out of bounds and answers page_empty_callback", async () => {
    const manySkills: SkillCatalogItem[] = Array.from({ length: 25 }, (_, i) => ({
      name: `skill-${i}`,
      description: `Skill ${i}`,
    }));

    interactionManager.start({
      kind: "custom",
      expectedInput: "callback",
      metadata: {
        flow: "skills",
        stage: "list",
        messageId: 100,
        projectDirectory: "/test/project",
        skills: manySkills,
        page: 0,
      },
    });

    const pageData = `${SKILLS_CALLBACK_PREFIX}page:3`;
    const ctx = createContext(pageData, 100);
    const deps = createDeps();

    const handled = await handleSkillsCallback(ctx, deps);

    expect(handled).toBe(true);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({ text: t("skills.page_empty_callback") });
    expect(ctx.editMessageText).not.toHaveBeenCalled();
  });

  it("handles skill selection and transitions to confirm stage", async () => {
    setupListState(100);
    const selectData = `${SKILLS_CALLBACK_PREFIX}select:0`;
    const ctx = createContext(selectData, 100);
    const deps = createDeps();

    const handled = await handleSkillsCallback(ctx, deps);

    expect(handled).toBe(true);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledTimes(1);
    expect(ctx.editMessageText).toHaveBeenCalledWith(
      expect.stringContaining("analyze"),
      expect.objectContaining({ reply_markup: expect.anything() }),
    );

    const snapshot = interactionManager.getSnapshot();
    expect(snapshot).not.toBeNull();
    expect(snapshot!.metadata.stage).toBe("confirm");
    expect(snapshot!.metadata.skillName).toBe("analyze");
    expect(snapshot!.expectedInput).toBe("mixed");
  });

  it("handles selection when skill index is out of bounds", async () => {
    setupListState(100);
    const selectData = `${SKILLS_CALLBACK_PREFIX}select:99`;
    const ctx = createContext(selectData, 100);
    const deps = createDeps();

    const handled = await handleSkillsCallback(ctx, deps);

    expect(handled).toBe(true);
    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({
      text: t("skills.inactive_callback"),
      show_alert: true,
    });
  });

  it("handles errors by clearing interaction and answering error", async () => {
    setupListState(100);
    const ctx = createContext(SKILLS_CALLBACK_CANCEL, 100);
    const deps = createDeps();

    ctx.deleteMessage = vi.fn().mockRejectedValue(new Error("boom")) as never;

    const handled = await handleSkillsCallback(ctx, deps);

    expect(handled).toBe(true);
    expect(ctx.answerCallbackQuery).toHaveBeenCalled();
    expect(interactionManager.getSnapshot()).toBeNull();
  });
});
