import { logger } from "../utils/logger.js";
import { ipRotationManager } from "./services/ip-rotation-manager.js";
import { rotateIdentity } from "./services/tor-rotation.js";

const PROXY_ERROR_THRESHOLD = 10;
let consecutiveProxyErrors = 0;

export function getConsecutiveProxyErrors(): number { return consecutiveProxyErrors; }
export function resetProxyErrors(): void { consecutiveProxyErrors = 0; }

export function onProxyError(): void {
  if (ipRotationManager.isRotationInProgress() || ipRotationManager.isSuppressed()) return;
  consecutiveProxyErrors++;
  if (consecutiveProxyErrors >= PROXY_ERROR_THRESHOLD) {
    void triggerProxyRecovery().catch((error) => logger.error("[ProxyRecovery] Recovery failed:", error));
  }
}

export async function triggerProxyRecovery(): Promise<void> {
  await ipRotationManager.runProtected("proxy", async () => {
    const result = await rotateIdentity();
    return result.status === "changed" || result.status === "unchanged";
  });
  consecutiveProxyErrors = 0;
}
