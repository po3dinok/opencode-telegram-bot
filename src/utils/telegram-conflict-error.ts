export function isTelegramConflictError(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const candidate = error as Record<string, unknown>;
  return (
    candidate.error_code === 409 ||
    candidate.status === 409 ||
    (typeof candidate.message === "string" && candidate.message.includes("409")) ||
    (typeof candidate.description === "string" && candidate.description.includes("409"))
  );
}
