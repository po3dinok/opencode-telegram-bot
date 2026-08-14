import { randomUUID } from "node:crypto";
import * as fs from "node:fs/promises";
import path from "node:path";

export interface AtomicFileOperations {
  mkdir: typeof fs.mkdir;
  writeFile: typeof fs.writeFile;
  copyFile: typeof fs.copyFile;
  rename: typeof fs.rename;
  unlink: typeof fs.unlink;
  stat: typeof fs.stat;
  platform: NodeJS.Platform;
}

function isRenameConflict(error: unknown): boolean {
  if (!(error instanceof Error) || !("code" in error)) {
    return false;
  }

  return error.code === "EPERM" || error.code === "EEXIST";
}

function isNotFound(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

export async function recoverAtomicFile(
  filePath: string,
  operations: Partial<AtomicFileOperations> = {},
): Promise<void> {
  const fileSystem: AtomicFileOperations = {
    mkdir: fs.mkdir,
    writeFile: fs.writeFile,
    copyFile: fs.copyFile,
    rename: fs.rename,
    unlink: fs.unlink,
    stat: fs.stat,
    platform: process.platform,
    ...operations,
  };
  const backupFilePath = `${filePath}.bak`;

  try {
    await fileSystem.stat(filePath);
    return;
  } catch (error) {
    if (!isNotFound(error)) {
      throw error;
    }
  }

  try {
    await fileSystem.stat(backupFilePath);
  } catch (error) {
    if (isNotFound(error)) {
      return;
    }
    throw error;
  }

  await fileSystem.rename(backupFilePath, filePath);
}

export async function atomicWriteFile(
  filePath: string,
  content: string,
  operations: Partial<AtomicFileOperations> = {},
): Promise<void> {
  const fileSystem: AtomicFileOperations = {
    mkdir: fs.mkdir,
    writeFile: fs.writeFile,
    copyFile: fs.copyFile,
    rename: fs.rename,
    unlink: fs.unlink,
    stat: fs.stat,
    platform: process.platform,
    ...operations,
  };
  const temporaryFilePath = path.join(
    path.dirname(filePath),
    `.${path.basename(filePath)}.${process.pid}.${randomUUID()}.tmp`,
  );

  await fileSystem.mkdir(path.dirname(filePath), { recursive: true, mode: 0o700 });

  try {
    await fileSystem.writeFile(temporaryFilePath, content, {
      encoding: "utf-8",
      mode: 0o600,
    });
    try {
      await fileSystem.rename(temporaryFilePath, filePath);
    } catch (error) {
      if (fileSystem.platform !== "win32" || !isRenameConflict(error)) {
        throw error;
      }

      const backupFilePath = `${filePath}.bak`;
      await fileSystem.copyFile(filePath, backupFilePath);
      await fileSystem.unlink(filePath);
      try {
        await fileSystem.rename(temporaryFilePath, filePath);
      } catch (replacementError) {
        const [, restoreResult] = await Promise.allSettled([
          fileSystem.unlink(temporaryFilePath),
          fileSystem.rename(backupFilePath, filePath),
        ]);

        if (restoreResult.status === "rejected") {
          throw new AggregateError(
            [replacementError, restoreResult.reason],
            "Atomic file replacement and rollback both failed",
          );
        }

        throw replacementError;
      }
    }
  } catch (error) {
    await Promise.allSettled([fileSystem.unlink(temporaryFilePath)]);
    throw error;
  }
}
