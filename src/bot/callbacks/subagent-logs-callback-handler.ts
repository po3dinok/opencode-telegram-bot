import type { Context } from "grammy";
import { pinnedMessageManager } from "../pinned/pinned-message-manager.js";
import { logger } from "../../utils/logger.js";
import { t } from "../../i18n/index.js";

export const SUBAGENT_LOGS_CALLBACK = "subagent:logs";

/**
 * Check if the callback data matches the subagent logs action.
 */
export function isSubagentLogsCallback(data: string): boolean {
  return data === SUBAGENT_LOGS_CALLBACK;
}

/**
 * Handle the 📋 Logs button callback.
 * Reads current subagent status info from pinnedMessageManager
 * and sends a formatted summary to the chat.
 */
export async function handleSubagentLogs(ctx: Context): Promise<boolean> {
  const data = ctx.callbackQuery?.data;
  if (!data || !isSubagentLogsCallback(data)) {
    return false;
  }

  const logsText = pinnedMessageManager.getSubagentLogsText();
  if (!logsText) {
    try {
      await ctx.answerCallbackQuery({ text: t("subagent.logs.empty") });
    } catch { /* ignore */ }
    return true;
  }

  logger.debug("[SubagentLogs] Sending subagent status logs");

  try {
    await ctx.answerCallbackQuery();
    await ctx.reply(logsText);
  } catch (err) {
    logger.error("[SubagentLogs] Failed to send logs:", err);
    try {
      await ctx.answerCallbackQuery({ text: t("subagent.logs.error"), show_alert: true });
    } catch { /* ignore */ }
  }

  return true;
}
