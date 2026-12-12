import { describe, expect, it } from "vitest";

import {
  DEFAULT_LOCALE,
  LOCALES,
  STRINGS,
  currentLocale,
  getActiveLocale,
  getActiveLocaleServer,
  isLocale,
  resetActiveLocaleForHydration,
  setActiveLocale,
  subscribeLocale,
  t,
  tPlural,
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
    expect(tPlural("decks.slides_count", 3, undefined, "en")).toBe("3 slides");
  });

  it("tPlural() picks the CLDR category per locale (one vs other)", () => {
    expect(tPlural("play.votes", 1, undefined, "en")).toBe("1 vote");
    expect(tPlural("play.votes", 2, undefined, "en")).toBe("2 votes");
    // French: 0 and 1 are singular
    expect(tPlural("play.votes", 0, undefined, "fr")).toBe("0 vote");
    expect(tPlural("play.votes", 1, undefined, "fr")).toBe("1 vote");
    expect(tPlural("play.votes", 2, undefined, "fr")).toBe("2 votes");
    // German: only 1 is singular
    expect(tPlural("play.votes", 1, undefined, "de")).toBe("1 Stimme");
    expect(tPlural("play.votes", 2, undefined, "de")).toBe("2 Stimmen");
    // Chinese has no plural distinction: both forms identical
    expect(tPlural("play.votes", 1, undefined, "zh-CN")).toBe("1 票");
    expect(tPlural("play.votes", 5, undefined, "zh-CN")).toBe("5 票");
  });

  it("tPlural() interpolates count and extra params", () => {
    expect(tPlural("play.status_line", 1, { pin: "123456", phase: "show" }, "en")).toBe(
      "PIN 123456 — 1 player — phase: show",
    );
    expect(tPlural("play.status_line", 4, { pin: "123456", phase: "lobby" }, "en")).toBe(
      "PIN 123456 — 4 players — phase: lobby",
    );
    expect(tPlural("s.in_lobby", 1, undefined, "en")).toBe("1 player in the lobby");
    expect(tPlural("s.in_lobby", 7, undefined, "fr")).toBe("7 joueurs dans le salon");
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
    expect(isLocale("fr")).toBe(true);
    expect(isLocale("de")).toBe(true);
    expect(isLocale("zh-CN")).toBe(true);
    expect(isLocale("pt-BR")).toBe(false);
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

  it("resetActiveLocaleForHydration returns to the default locale (SSR parity)", () => {
    setActiveLocale("fr");
    expect(t("play.join")).toBe(STRINGS.fr["play.join"]);
    resetActiveLocaleForHydration();
    expect(getActiveLocale()).toBe(DEFAULT_LOCALE);
    expect(t("play.join")).toBe(STRINGS.en["play.join"]);
    setActiveLocale("en");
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
