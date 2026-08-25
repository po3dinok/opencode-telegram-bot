import { afterEach, describe, expect, it } from "vitest";
import {
  resetRuntimeLocale,
  setRuntimeLocale,
  t,
  type Locale,
} from "../../src/i18n/index.js";
import { formatVariantForButton } from "../../src/app/services/variant-selection-service.js";
import { VARIANT_BUTTON_TEXT_PATTERN } from "../../src/bot/message-patterns.js";

afterEach(() => {
  resetRuntimeLocale();
});

describe("reasoning effort UI wording", () => {
  it("formats the English reply-keyboard button exactly", () => {
    setRuntimeLocale("en");

    expect(formatVariantForButton("high")).toBe("💡 Reasoning effort: High");
  });

  it("formats the Russian reply-keyboard button exactly", () => {
    setRuntimeLocale("ru");

    expect(formatVariantForButton("high")).toBe("💡 Усилие: High");
  });

  it("keeps the reasoning-effort button compatible with the message pattern", () => {
    setRuntimeLocale("en");

    expect(VARIANT_BUTTON_TEXT_PATTERN.test(formatVariantForButton("high"))).toBe(true);
  });

  it("uses reasoning-effort wording in English menu and confirmation text", () => {
    expect(t("variant.changed_callback", { name: "High" }, "en")).toContain(
      "Reasoning effort",
    );
    expect(t("variant.changed_message", { name: "High" }, "en")).toContain(
      "Reasoning effort",
    );
    expect(t("variant.menu.current", { name: "High" }, "en")).toMatch(/reasoning effort/i);
    expect(t("variant.changed_message", { name: "High" }, "en")).not.toContain("Variant");
  });

  it("uses effort-level wording in Russian menu and confirmation text", () => {
    const confirmation = t("variant.changed_message", { name: "High" }, "ru");
    const menu = t("variant.menu.current", { name: "High" }, "ru");

    expect(confirmation).toContain("Уровень усилия");
    expect(menu).toContain("уровень усилия");
    expect(confirmation).not.toContain("Вариант");
    expect(menu).not.toContain("Вариант");
  });

  it("keeps the requested reasoning-effort button wording complete in every locale", () => {
    const expectedLabels: ReadonlyArray<readonly [Locale, string, string]> = [
      ["en", "Reasoning effort", "Default"],
      ["ru", "Усилие", "По умолчанию"],
      ["de", "Denkaufwand", "Standard"],
      ["es", "Esfuerzo de razonamiento", "Predeterminado"],
      ["fr", "Effort de raisonnement", "Par défaut"],
      ["ar", "جهد الاستدلال", "الافتراضي"],
      ["zh", "推理强度", "默认"],
    ];

    for (const [locale, label, defaultValue] of expectedLabels) {
      setRuntimeLocale(locale);
      const levelLabel = t("keyboard.variant", { name: "High" }, locale);
      const defaultLabel = t("keyboard.variant_default", undefined, locale);

      expect(levelLabel).toContain(`💡 ${label}`);
      expect(levelLabel).toContain("High");
      expect(formatVariantForButton("high")).toBe(levelLabel);
      expect(defaultLabel).toContain(`💡 ${label}`);
      expect(defaultLabel).toContain(defaultValue);
      expect(formatVariantForButton("default")).toBe(defaultLabel);
    }
  });
});
