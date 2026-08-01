import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { CommandContext, Context } from "grammy";
import { logger } from "../../utils/logger.js";
import { t } from "../../i18n/index.js";

/**
 * Command handler for /restart
 * Restarts the bot process itself via restart-bot.bat.
 * The script lives at the project root (next to start-stack.bat).
 */
export async function restartCommand(ctx: CommandContext<Context>) {
  try {
    const scriptPath = path.join(process.cwd(), "restart-bot.bat");
    if (!fs.existsSync(scriptPath)) {
      logger.warn(`[Bot] /restart aborted: restart script not found at ${scriptPath}`);
      await ctx.reply(t("restart.error"));
      return;
    }

    const pid = process.pid;
    await ctx.reply(t("restart.started", { pid }));
    logger.info(`[Bot] Restarting bot (PID=${pid}) via ${scriptPath}`);

    const child = spawn("cmd.exe", ["/c", `"${scriptPath}" ${pid}`], {
      detached: true,
      windowsHide: true,
      stdio: "ignore",
    });

    child.on("error", (error) => {
      logger.error("[Bot] Failed to run restart script:", error);
    });

    // Detach so the child keeps running after this process exits.
    child.unref();
  } catch (error) {
    logger.error("[Bot] Error in /restart command:", error);
    await ctx.reply(t("restart.error"));
  }
}
