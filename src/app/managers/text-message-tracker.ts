import { TextMessageState } from "./summary-aggregator-types.js";

export class TextMessageTracker {
  private textMessageStates: Map<string, TextMessageState> = new Map();
  private messages: Map<string, { role: string }> = new Map();
  private knownTextPartIds: Map<string, Set<string>> = new Map();
  private partHashes: Map<string, Set<string>> = new Map();
  private _messageCount = 0;

  get messageCount(): number {
    return this._messageCount;
  }

  set messageCount(value: number) {
    this._messageCount = value;
  }

  getOrCreateTextMessageState(messageID: string): TextMessageState {
    const existing = this.textMessageStates.get(messageID);
    if (existing) {
      return existing;
    }

    const state: TextMessageState = {
      orderedPartIds: [],
      partTexts: new Map(),
      optimisticUpdateCount: 0,
    };
    this.textMessageStates.set(messageID, state);
    return state;
  }

  registerKnownTextPart(messageID: string, partID: string): void {
    if (!this.knownTextPartIds.has(messageID)) {
      this.knownTextPartIds.set(messageID, new Set());
    }

    this.knownTextPartIds.get(messageID)!.add(partID);
  }

  registerTextPart(messageID: string, partID: string): void {
    const state = this.getOrCreateTextMessageState(messageID);
    if (!state.orderedPartIds.includes(partID)) {
      state.orderedPartIds.push(partID);
    }
  }

  setTextPartSnapshot(messageID: string, partID: string, text: string): boolean {
    const normalized = text;
    const partHash = this.hashString(`${partID}\n${normalized}`);

    if (!this.partHashes.has(messageID)) {
      this.partHashes.set(messageID, new Set());
    }

    const hashes = this.partHashes.get(messageID)!;
    if (hashes.has(partHash)) {
      return false;
    }

    hashes.add(partHash);

    this.registerTextPart(messageID, partID);
    const state = this.getOrCreateTextMessageState(messageID);
    state.partTexts.set(partID, normalized);
    return true;
  }

  setOptimisticTextSnapshot(messageID: string, partID: string, text: string): boolean {
    const wasUpdated = this.setTextPartSnapshot(messageID, partID, text);
    if (!wasUpdated) {
      return false;
    }

    const state = this.getOrCreateTextMessageState(messageID);
    state.orderedPartIds = [partID];
    state.partTexts = new Map([[partID, text]]);
    return true;
  }

  getCombinedMessageText(messageID: string): string {
    const state = this.textMessageStates.get(messageID);
    if (!state) {
      return "";
    }

    return state.orderedPartIds.map((partID) => state.partTexts.get(partID) || "").join("");
  }

  cleanupCompletedMessage(messageID: string): void {
    this.textMessageStates.delete(messageID);
    this.messages.delete(messageID);
    this.partHashes.delete(messageID);
    this.knownTextPartIds.delete(messageID);
  }

  hasMessageState(messageID: string): boolean {
    return this.textMessageStates.has(messageID);
  }

  hasKnownTextPart(messageID: string, partID: string): boolean {
    return this.knownTextPartIds.get(messageID)?.has(partID) ?? false;
  }

  hasActiveMessage(): boolean {
    return this.textMessageStates.size > 0;
  }

  clear(): void {
    this.textMessageStates.clear();
    this.messages.clear();
    this.knownTextPartIds.clear();
    this.partHashes.clear();
    this._messageCount = 0;
  }

  receiveMessage(messageID: string, role: string): boolean {
    if (this.messages.has(messageID)) return false;
    this.messages.set(messageID, { role });
    this._messageCount++;
    return true;
  }

  getMessageRole(messageID: string): string | undefined {
    return this.messages.get(messageID)?.role;
  }

  private hashString(str: string): string {
    let hash = 0;
    for (let i = 0; i < str.length; i++) {
      const char = str.charCodeAt(i);
      hash = (hash << 5) - hash + char;
      hash = hash & hash;
    }
    return hash.toString(36);
  }
}
