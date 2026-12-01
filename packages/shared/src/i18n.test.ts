import { describe, expect, it } from "vitest";

import {
  DEFAULT_LOCALE,
  LOCALES,
  STRINGS,
  currentLocale,
  getActiveLocale,
  getActiveLocaleServer,
  isLocale,
  setActiveLocale,
  subscribeLocale,
  t,
  type StringKey,
} from "./i18n";

describe("i18n string layer", () => {
  it("exposes english as the default locale", () => {
    expect(LOCALES).toContain("en");
    expect(DEFAULT_LOCALE).toBe("en");
  });

  it("ships Simplified Chinese as a data locale (zh-CN)", () => {
    expect(LOCALES).toContain("zh-CN");
    expect(t("play.join", undefined, "zh-CN")).toBe("加入");
    expect(t("play.winner", { name: "Alice" }, "zh-CN")).toBe("获奖者：Alice");
  });

  it("t() returns the english string for a key", () => {
    expect(t("play.join", undefined, "en")).toBe("Join");
    expect(t("host.export_csv", undefined, "en")).toBe("Export CSV");
  });

  it("t() interpolates {params}", () => {
    expect(t("play.winner", { name: "Alice" }, "en")).toBe("Winner: Alice");
    expect(t("host.title", { pin: "123456" }, "en")).toBe("Host console — PIN 123456");
    expect(t("decks.slides_count", { count: 3 }, "en")).toBe("3 slides");
  });

  it("every locale table defines every key (type + runtime check)", () => {
    const keys = Object.keys(STRINGS.en).sort() as StringKey[];
    for (const locale of LOCALES) {
      expect(Object.keys(STRINGS[locale]).sort()).toEqual(keys);
    }
  });

  it("every locale uses the same {placeholders} as en for each key", () => {
    const paramsOf = (s: string) =>
      [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(",");
    for (const locale of LOCALES) {
      for (const key of Object.keys(STRINGS.en) as StringKey[]) {
        expect(paramsOf(STRINGS[locale][key]), `${locale}:${key}`).toBe(paramsOf(STRINGS.en[key]));
      }
    }
  });

  it("unknown keys fall back to the key itself", () => {
    expect(t("does.not.exist" as StringKey, undefined, "en")).toBe("does.not.exist");
  });

  it("isLocale validates locale ids", () => {
    expect(isLocale("en")).toBe(true);
    expect(isLocale("zh-CN")).toBe(true);
    expect(isLocale("fr")).toBe(false);
    expect(isLocale(42)).toBe(false);
  });

  it("currentLocale falls back to the default outside the browser", () => {
    // vitest runs in node: no window/localStorage -> default locale
    expect(currentLocale()).toBe(DEFAULT_LOCALE);
  });
});

describe("reactive active locale (dynamic switch, hydration-safe)", () => {
  it("starts at the default locale (SSR and first client render agree)", () => {
    expect(getActiveLocale()).toBe(DEFAULT_LOCALE);
    expect(getActiveLocaleServer()).toBe(DEFAULT_LOCALE);
    // t() without explicit locale must use the active locale, not navigator
    expect(t("play.join")).toBe(STRINGS.en["play.join"]);
  });

  it("setActiveLocale switches t() output and notifies subscribers", () => {
    let notified = 0;
    const unsub = subscribeLocale(() => {
      notified++;
    });
    setActiveLocale("zh-CN");
    expect(getActiveLocale()).toBe("zh-CN");
    expect(notified).toBe(1);
    expect(t("play.join")).toBe(STRINGS["zh-CN"]["play.join"]);
    expect(t("play.join")).not.toBe(STRINGS.en["play.join"]);
    // no-op when unchanged
    setActiveLocale("zh-CN");
    expect(notified).toBe(1);
    unsub();
    setActiveLocale("en");
    expect(getActiveLocale()).toBe("en");
    expect(t("play.join")).toBe(STRINGS.en["play.join"]);
  });
});
