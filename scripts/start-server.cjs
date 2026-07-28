/**
 * PM2 wrapper for opencode serve.
 * PM2 on Windows can't run .cmd shims directly, so this tiny wrapper spawns one.
 */
const { spawn } = require("node:child_process");

// OpenCode Desktop устанавливает OPENCODE_SERVER_PASSWORD в системе.
// Нам сервер нужен без аутентификации, поэтому удаляем из env.
const env = { ...process.env };
delete env.OPENCODE_SERVER_PASSWORD;

const proc = spawn(
  process.env.COMSPEC || "cmd.exe",
  ["/d", "/c", "opencode.cmd", "serve", "--port", "4098", "--hostname", "127.0.0.1"],
  {
    stdio: "inherit",
    windowsHide: true,
    env: {
      ...env,
      HTTP_PROXY: "http://127.0.0.1:8888",
      HTTPS_PROXY: "http://127.0.0.1:8888",
      NO_PROXY: "127.0.0.1,localhost",
    },
  }
);

proc.on("exit", (code) => {
  process.exit(code ?? 0);
});

// Forward signals
process.on("SIGINT", () => proc.kill("SIGINT"));
process.on("SIGTERM", () => proc.kill("SIGTERM"));
