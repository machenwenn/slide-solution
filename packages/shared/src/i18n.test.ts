import { describe, expect, it } from "vitest";

import { DEFAULT_LOCALE, LOCALES, STRINGS, t, type StringKey } from "./i18n";

describe("i18n string layer", () => {
  it("exposes english as the default locale", () => {
    expect(LOCALES).toContain("en");
    expect(DEFAULT_LOCALE).toBe("en");
  });

  it("t() returns the english string for a key", () => {
    expect(t("play.join")).toBe("Join");
    expect(t("host.export_csv")).toBe("Export CSV");
  });

  it("t() interpolates {params}", () => {
    expect(t("play.winner", { name: "Alice" })).toBe("Winner: Alice");
    expect(t("host.title", { pin: "123456" })).toBe("Host console — PIN 123456");
    expect(t("decks.slides_count", { count: 3 })).toBe("3 slides");
  });

  it("every locale table defines every key (type + runtime check)", () => {
    const keys = Object.keys(STRINGS.en).sort() as StringKey[];
    for (const locale of LOCALES) {
      expect(Object.keys(STRINGS[locale]).sort()).toEqual(keys);
    }
  });

  it("unknown keys fall back to the key itself", () => {
    expect(t("does.not.exist" as StringKey)).toBe("does.not.exist");
  });
});
