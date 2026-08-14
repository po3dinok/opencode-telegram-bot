import { realpath } from "node:fs/promises";
import path from "node:path";
import { getCurrentProject } from "../stores/settings-store.js";

export async function resolveProjectPath(targetPath: string): Promise<string | null> {
  const projectRoot = getCurrentProject()?.worktree;
  if (!projectRoot) {
    return null;
  }

  try {
    const [canonicalRoot, canonicalTarget] = await Promise.all([
      realpath(projectRoot),
      realpath(targetPath),
    ]);
    const relativeTarget = path.relative(canonicalRoot, canonicalTarget);
    return relativeTarget === "" ||
      (relativeTarget !== ".." &&
        !relativeTarget.startsWith(`..${path.sep}`) &&
        !path.isAbsolute(relativeTarget))
      ? canonicalTarget
      : null;
  } catch {
    return null;
  }
}
