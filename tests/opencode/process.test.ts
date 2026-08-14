import { afterEach, describe, expect, it, vi } from "vitest";

import * as path from "node:path";
import * as fs from "node:fs";
import * as os from "node:os";

const spawnMock = vi.hoisted(() => vi.fn());

vi.mock("node:child_process", async () => {
  const actual = await vi.importActual<typeof import("node:child_process")>("node:child_process");
  return { ...actual, spawn: spawnMock };
});

import {
  createOpencodeServeSpawnCommand,
  findUnixListeningPidInSs,
  findWindowsListeningPidInNetstat,
  startLocalOpencodeServer,
} from "../../src/opencode/process.js";

describe("opencode/process", () => {
  afterEach(() => {
    delete process.env.OPENCODE_SERVER_PASSWORD;
    delete process.env.TELEGRAM_PROXY_URL;
    delete process.env.HTTP_PROXY;
    delete process.env.HTTPS_PROXY;
    delete process.env.NO_PROXY;
    spawnMock.mockReset();
  });

  it("passes the configured server password to the spawned process", () => {
    process.env.OPENCODE_SERVER_PASSWORD = "test-password";
    spawnMock.mockReturnValue({ pid: 123 });

    startLocalOpencodeServer({ host: "localhost", port: 4096 });

    expect(spawnMock).toHaveBeenCalledWith(
      expect.any(String),
      ["serve", "--port", "4096"],
      expect.objectContaining({
        env: expect.objectContaining({ OPENCODE_SERVER_PASSWORD: "test-password" }),
      }),
    );
  });

  it("does not add a server password when none is configured", () => {
    spawnMock.mockReturnValue({ pid: 123 });

    startLocalOpencodeServer({ host: "localhost", port: 4096 });

    expect(spawnMock.mock.calls[0]?.[2]?.env).not.toHaveProperty("OPENCODE_SERVER_PASSWORD");
  });

  it("keeps proxy environment normalization unchanged", () => {
    process.env.TELEGRAM_PROXY_URL = "socks5://proxy.example:1080";
    process.env.HTTP_PROXY = "  http://http-proxy.example:8080  ";
    process.env.HTTPS_PROXY = "  ";
    process.env.NO_PROXY = "  localhost  ";
    spawnMock.mockReturnValue({ pid: 123 });

    startLocalOpencodeServer({ host: "localhost", port: 4096 });

    expect(spawnMock.mock.calls[0]?.[2]?.env).toEqual(
      expect.objectContaining({
        HTTP_PROXY: "http://http-proxy.example:8080",
        HTTPS_PROXY: "socks5://proxy.example:1080",
        NO_PROXY: "localhost",
      }),
    );
  });

  it("matches the exact local port on Windows netstat output", async () => {
    const stdout = [
      "  TCP    127.0.0.1:40960      0.0.0.0:0      LISTENING       1111",
      "  TCP    127.0.0.1:4096       0.0.0.0:0      LISTENING       2222",
    ].join("\r\n");

    expect(findWindowsListeningPidInNetstat(stdout, 4096)).toBe(2222);
  });

  it("matches the exact local port in ss fallback output", async () => {
    const stdout = [
      'LISTEN 0 128 127.0.0.1:40960 0.0.0.0:* users:(("node",pid=1111,fd=17))',
      'LISTEN 0 128 127.0.0.1:4096 0.0.0.0:* users:(("opencode",pid=2222,fd=18))',
    ].join("\n");

    expect(findUnixListeningPidInSs(stdout, 4096)).toBe(2222);
  });

  it("builds opencode serve command with the configured local port", () => {
    const command = createOpencodeServeSpawnCommand({ host: "localhost", port: 4987 });

    if (process.platform === "win32") {
      expect(command.windowsHide).toBe(true);

      // If we claim to spawn opencode.exe directly, it must be a real absolute path.
      // Otherwise, spawn() will likely fail with ENOENT on default npm installs where
      // only opencode.cmd is on PATH.
      if (command.command.toLowerCase() === "cmd.exe") {
        expect(command.args).toEqual(["/c", "opencode", "serve", "--port", "4987"]);
      } else {
        expect(path.isAbsolute(command.command)).toBe(true);
        expect(command.command.toLowerCase().endsWith("\\opencode.exe")).toBe(true);
        expect(command.args).toEqual(["serve", "--port", "4987"]);
      }
      return;
    }

    expect(command).toEqual({
      command: "opencode",
      args: ["serve", "--port", "4987"],
      windowsHide: false,
    });
  });

  it("falls back to cmd.exe on Windows when opencode.exe cannot be resolved", () => {
    if (process.platform !== "win32") {
      return;
    }

    const originalPath = process.env.PATH;

    try {
      process.env.PATH = "";

      const command = createOpencodeServeSpawnCommand({ host: "localhost", port: 4987 });
      expect(command).toEqual({
        command: "cmd.exe",
        args: ["/c", "opencode", "serve", "--port", "4987"],
        windowsHide: true,
      });
    } finally {
      process.env.PATH = originalPath;
    }
  });

  it("resolves opencode.exe directly from PATH when no .cmd shim exists", () => {
    if (process.platform !== "win32") {
      return;
    }

    const originalPath = process.env.PATH;
    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "opencode-telegram-bot-"));
    const binDir = path.join(tempRoot, "bin");
    const exePath = path.join(binDir, "opencode.exe");

    try {
      fs.mkdirSync(binDir, { recursive: true });
      fs.writeFileSync(exePath, "", "utf8");

      // Isolate PATH to only the temp dir — no npm .cmd shim on PATH
      process.env.PATH = binDir;

      const command = createOpencodeServeSpawnCommand({ host: "localhost", port: 4987 });
      expect(command).toEqual({
        command: exePath,
        args: ["serve", "--port", "4987"],
        windowsHide: true,
      });
    } finally {
      process.env.PATH = originalPath;
      fs.rmSync(tempRoot, { recursive: true, force: true });
    }
  });

  it("uses resolved opencode.exe on Windows when opencode.cmd is on PATH and exe exists", () => {
    if (process.platform !== "win32") {
      return;
    }

    const originalPath = process.env.PATH;
    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "opencode-telegram-bot-"));
    const binDir = path.join(tempRoot, "bin");
    const exePath = path.join(binDir, "node_modules", "opencode-ai", "bin", "opencode.exe");
    const cmdPath = path.join(binDir, "opencode.cmd");

    try {
      fs.mkdirSync(path.dirname(exePath), { recursive: true });
      fs.writeFileSync(exePath, "", "utf8");
      fs.writeFileSync(cmdPath, "@echo off\r\nexit /b 0\r\n", "utf8");

      process.env.PATH = [binDir, originalPath].filter(Boolean).join(path.delimiter);

      const command = createOpencodeServeSpawnCommand({ host: "localhost", port: 4987 });
      expect(command).toEqual({
        command: exePath,
        args: ["serve", "--port", "4987"],
        windowsHide: true,
      });
    } finally {
      process.env.PATH = originalPath;
      fs.rmSync(tempRoot, { recursive: true, force: true });
    }
  });
});
