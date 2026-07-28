import { ThinkingMessageState, ThinkingSection } from "./summary-aggregator-types.js";

export class ThinkingTracker {
  private thinkingMessageStates: Map<string, ThinkingMessageState> = new Map();
  private thinkingFiredForMessages: Set<string> = new Set();
  private thinkingFinishedForMessages: Set<string> = new Set();

  getOrCreateThinkingMessageState(messageID: string): ThinkingMessageState {
    let state = this.thinkingMessageStates.get(messageID);
    if (!state) {
      state = {
        orderedPartIds: [],
        sections: new Map(),
      };
      this.thinkingMessageStates.set(messageID, state);
    }
    return state;
  }

  isKnownThinkingPart(messageID: string, partID: string): boolean {
    return this.thinkingMessageStates.get(messageID)?.sections.has(partID) ?? false;
  }

  registerThinkingPart(messageID: string, partID: string, title?: string): void {
    const state = this.getOrCreateThinkingMessageState(messageID);
    if (!state.orderedPartIds.includes(partID)) {
      state.orderedPartIds.push(partID);
    }

    const existing = state.sections.get(partID);
    if (!existing) {
      const section: ThinkingSection = { id: partID, text: "" };
      if (title) {
        section.title = title;
      }
      state.sections.set(partID, section);
      return;
    }

    if (title && existing.title !== title) {
      existing.title = title;
    }
  }

  setThinkingPartSnapshot(
    messageID: string,
    partID: string,
    text: string,
    title?: string,
  ): boolean {
    this.registerThinkingPart(messageID, partID, title);

    const state = this.getOrCreateThinkingMessageState(messageID);
    const existing = state.sections.get(partID);
    const nextTitle = title ?? existing?.title;

    if (existing && existing.text === text && existing.title === nextTitle) {
      return false;
    }

    const next: ThinkingSection = { id: partID, text };
    if (nextTitle) {
      next.title = nextTitle;
    }
    state.sections.set(partID, next);
    return true;
  }

  getThinkingSections(messageID: string): ThinkingSection[] {
    const state = this.thinkingMessageStates.get(messageID);
    if (!state) {
      return [];
    }

    return state.orderedPartIds
      .map((partID) => state.sections.get(partID))
      .filter((section): section is ThinkingSection => Boolean(section))
      .map((section) => ({ ...section }));
  }

  extractReasoningTitle(part: Record<string, unknown>): string | undefined {
    for (const key of ["title", "heading", "summary", "name"]) {
      const value = part[key];
      if (typeof value === "string" && value.trim()) {
        return value;
      }
    }

    const metadata = part.metadata;
    if (metadata && typeof metadata === "object") {
      for (const key of ["title", "heading", "summary", "name"]) {
        const value = (metadata as Record<string, unknown>)[key];
        if (typeof value === "string" && value.trim()) {
          return value;
        }
      }
    }

    return undefined;
  }

  markThinkingFired(messageID: string): boolean {
    if (this.thinkingFiredForMessages.has(messageID)) return false;
    this.thinkingFiredForMessages.add(messageID);
    return true;
  }

  markThinkingFinished(messageID: string): boolean {
    if (this.thinkingFinishedForMessages.has(messageID)) return false;
    this.thinkingFinishedForMessages.add(messageID);
    return true;
  }

  hasThinkingFired(messageID: string): boolean {
    return this.thinkingFiredForMessages.has(messageID);
  }

  hasThinkingFinished(messageID: string): boolean {
    return this.thinkingFinishedForMessages.has(messageID);
  }

  cleanupCompletedMessage(messageID: string): void {
    this.thinkingMessageStates.delete(messageID);
    this.thinkingFiredForMessages.delete(messageID);
    this.thinkingFinishedForMessages.delete(messageID);
  }

  clear(): void {
    this.thinkingMessageStates.clear();
    this.thinkingFiredForMessages.clear();
    this.thinkingFinishedForMessages.clear();
  }
}
