import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  convertCodexTranscriptToMarkdown,
  exportCodexSessions,
} from "../../src/bot/codex-session-export.js";

const temporaryDirectories: string[] = [];

async function createTemporaryDirectory(): Promise<string> {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "codex-session-export-"));
  temporaryDirectories.push(directory);
  return directory;
}

function buildTranscript(agentMessage = "Готово."): string {
  return [
    JSON.stringify({
      timestamp: "2026-08-10T13:00:00.000Z",
      type: "session_meta",
      payload: { id: "019febd8-c28c-7991-b97e-9d7921e18f71", cwd: "C:\\Work" },
    }),
    JSON.stringify({
      timestamp: "2026-08-10T13:01:00.000Z",
      type: "event_msg",
      payload: { type: "user_message", message: "Почини автонумерацию" },
    }),
    JSON.stringify({
      timestamp: "2026-08-10T13:02:00.000Z",
      type: "event_msg",
      payload: { type: "agent_message", message: agentMessage },
    }),
  ].join("\n");
}

afterEach(async () => {
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((directory) => fs.rm(directory, { recursive: true, force: true })),
  );
});

describe("convertCodexTranscriptToMarkdown", () => {
  it("renders user and agent messages into a stable Markdown document", () => {
    const document = convertCodexTranscriptToMarkdown(buildTranscript());

    expect(document).not.toBeNull();
    expect(document?.fileName).toBe("2026-08-10-Codex-019febd8-c28-Почини автонумерацию.md");
    expect(document?.markdown).toContain("- **Источник:** Codex");
    expect(document?.markdown).toContain("- **Сессия:** `019febd8-c28c-7991-b97e-9d7921e18f71`");
    expect(document?.markdown).toContain("### 🧑 User — 2026-08-10 13:01:00");
    expect(document?.markdown).toContain("### 🤖 Codex — 2026-08-10 13:02:00");
  });

  it("ignores malformed and unrelated JSONL records", () => {
    const document = convertCodexTranscriptToMarkdown(
      `${buildTranscript()}\n{incomplete\n${JSON.stringify({ type: "event_msg", payload: { type: "token_count" } })}`,
    );

    expect(document?.markdown).toContain("- **Сообщений:** 2");
  });
});

describe("exportCodexSessions", () => {
  it("writes changed sessions and leaves unchanged exports untouched", async () => {
    const root = await createTemporaryDirectory();
    const sourceDir = path.join(root, "sessions", "2026", "08", "10");
    const destinationDir = path.join(root, "exports");
    await fs.mkdir(sourceDir, { recursive: true });
    const transcriptPath = path.join(sourceDir, "rollout-session.jsonl");
    await fs.writeFile(transcriptPath, buildTranscript(), "utf8");

    const first = await exportCodexSessions({
      sourceDir: path.join(root, "sessions"),
      destinationDir,
    });
    const second = await exportCodexSessions({
      sourceDir: path.join(root, "sessions"),
      destinationDir,
    });
    await fs.writeFile(transcriptPath, buildTranscript("Обновлённый ответ."), "utf8");
    const third = await exportCodexSessions({
      sourceDir: path.join(root, "sessions"),
      destinationDir,
    });

    expect(first).toEqual({ scanned: 1, written: 1, unchanged: 0, skipped: 0 });
    expect(second).toEqual({ scanned: 1, written: 0, unchanged: 1, skipped: 0 });
    expect(third).toEqual({ scanned: 1, written: 1, unchanged: 0, skipped: 0 });

    const outputFiles = await fs.readdir(destinationDir);
    expect(outputFiles).toHaveLength(1);
    const markdown = await fs.readFile(path.join(destinationDir, outputFiles[0] ?? ""), "utf8");
    expect(markdown).toContain("Обновлённый ответ.");
  });
});
