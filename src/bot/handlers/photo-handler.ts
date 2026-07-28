import type { Context } from "grammy";
import type { FilePartInput, Model } from "@opencode-ai/sdk/v2";
import { downloadTelegramFile, toDataUri } from "../../app/services/file-download-service.js";
import { getModelCapabilities, supportsInput } from "../../app/services/model-capabilities-service.js";
import { getStoredModel } from "../../app/services/model-selection-service.js";
import { t } from "../../i18n/index.js";
import { logger } from "../../utils/logger.js";
import { flushPendingPrompt } from "./message-merger.js";
import { processUserPrompt, type ProcessPromptDeps } from "./prompt.js";

export interface PhotoHandlerDeps extends ProcessPromptDeps {
  downloadFile?: (
    api: Context["api"],
    fileId: string,
  ) => Promise<{ buffer: Buffer; filePath: string; localFilePath?: string }>;
  getModelCapabilities?: (
    providerId: string,
    modelId: string,
  ) => Promise<Model["capabilities"] | null>;
  getStoredModel?: () => { providerID: string; modelID: string };
  processPrompt?: (
    ctx: Context,
    text: string,
    deps: ProcessPromptDeps,
    fileParts?: FilePartInput[],
  ) => Promise<boolean>;
}

export async function handlePhotoMessage(ctx: Context, deps: PhotoHandlerDeps): Promise<void> {
  const photos = ctx.message?.photo;
  if (!photos || photos.length === 0) {
    return;
  }

  flushPendingPrompt(ctx.chat!.id);

  const caption = ctx.message.caption || "";
  const largestPhoto = photos[photos.length - 1];
  const downloadFile = deps.downloadFile ?? downloadTelegramFile;
  const getCapabilities = deps.getModelCapabilities ?? getModelCapabilities;
  const getStored = deps.getStoredModel ?? getStoredModel;
  const processPrompt = deps.processPrompt ?? processUserPrompt;

  try {
    // Download and save locally FIRST, regardless of model capabilities
    await ctx.reply(t("bot.photo_downloading"));
    const downloadedFile = await downloadFile(ctx.api, largestPhoto.file_id);

    const storedModel = getStored();
    const capabilities = await getCapabilities(storedModel.providerID, storedModel.modelID);

    if (!supportsInput(capabilities, "image")) {
      logger.warn(
        `[Bot] Model ${storedModel.providerID}/${storedModel.modelID} doesn't support image input`,
      );
      // File is already saved locally — tell the model where to find it
      const pathNote = downloadedFile.localFilePath
        ? `Saved to: ${downloadedFile.localFilePath}`
        : "File was received but could not be saved locally.";
      const promptWithPath = caption.trim().length > 0
        ? `--- Photo: photo.jpg ---\n${pathNote}\nThe user sent a photo. Use your tools (read, bash) to read it from the local path if needed.\n--- End of file reference ---\n\nUser's caption: ${caption}`
        : `--- Photo: photo.jpg ---\n${pathNote}\nThe user sent a photo. Use your tools (read, bash) to read it from the local path if needed.\n--- End of file reference ---`;
      await ctx.reply(t("bot.file_saved_locally"));
      await processPrompt(ctx, promptWithPath, deps);
      return;
    }
    const filePart: FilePartInput = {
      type: "file",
      mime: "image/jpeg",
      filename: "photo.jpg",
      url: toDataUri(downloadedFile.buffer, "image/jpeg"),
    };

    logger.info(`[Bot] Sending photo (${downloadedFile.buffer.length} bytes) with prompt`);
    await processPrompt(ctx, caption, deps, [filePart]);
  } catch (err) {
    logger.error("[Bot] Error handling photo message:", err);
    await ctx.reply(t("bot.photo_download_error"));
  }
}
