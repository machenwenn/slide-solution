// Generates packages/shared/src/i18n/generated.ts from the YAML locale files
// in packages/shared/src/i18n/locales/*.yaml (one file per locale).
//
//   pnpm i18n:gen           regenerate the checked-in generated.ts
//   pnpm i18n:check         CI mode: fail if generated.ts is missing or stale
//
// YAML is the translator-friendly source of truth; the generated TS keeps the
// runtime parser-free (the `yaml` package is a devDependency, never shipped to
// the browser) and keeps key parity type-checked (STRINGS is typed
// Record<Locale, Record<StringKey, string>>, with StringKey = keyof en).

import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const LOCALES_DIR = path.join(ROOT, "packages/shared/src/i18n/locales");
const OUT_FILE = path.join(ROOT, "packages/shared/src/i18n/generated.ts");

const LOCALE_ID = /^[a-z]{2}(-[A-Za-z0-9]{2,8})?$/;

function loadLocales() {
  const files = readdirSync(LOCALES_DIR)
    .filter((f) => f.endsWith(".yaml") || f.endsWith(".yml"))
    .sort();
  if (files.length === 0) {
    throw new Error(`no locale files found in ${LOCALES_DIR}`);
  }
  const tables = {};
  for (const file of files) {
    const locale = file.replace(/\.ya?ml$/, "");
    if (!LOCALE_ID.test(locale)) {
      throw new Error(`invalid locale id "${locale}" (from ${file}); expected e.g. en, zh-CN`);
    }
    const doc = parse(readFileSync(path.join(LOCALES_DIR, file), "utf8"));
    if (doc === null || typeof doc !== "object" || Array.isArray(doc)) {
      throw new Error(`${file}: expected a flat mapping of key -> string`);
    }
    for (const [k, v] of Object.entries(doc)) {
      if (typeof v !== "string" || v.length === 0) {
        throw new Error(`${file}: key "${k}" must map to a non-empty string`);
      }
    }
    tables[locale] = doc;
  }
  if (!("en" in tables)) {
    throw new Error("en.yaml is required: it defines the canonical key set (StringKey)");
  }
  // Key parity + interpolation placeholder parity against en.
  const enKeys = Object.keys(tables.en).sort();
  const paramsOf = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
  for (const [locale, table] of Object.entries(tables)) {
    const keys = Object.keys(table).sort();
    const missing = enKeys.filter((k) => !(k in table));
    const extra = keys.filter((k) => !(k in tables.en));
    if (missing.length || extra.length) {
      throw new Error(
        `${locale}: key mismatch vs en — missing: ${missing.join(", ") || "-"}, extra: ${extra.join(", ") || "-"}`,
      );
    }
    for (const k of enKeys) {
      const a = paramsOf(tables.en[k]);
      const b = paramsOf(table[k]);
      if (JSON.stringify(a) !== JSON.stringify(b)) {
        throw new Error(`${locale}: key "${k}" has placeholders [${b}] but en has [${a}]`);
      }
    }
  }
  return tables;
}

function varName(locale) {
  return locale.replace(/[^a-zA-Z0-9]/g, "");
}

function generate(tables) {
  const locales = Object.keys(tables);
  let out = "// GENERATED FILE — do not edit by hand.\n";
  out += "// Source of truth: packages/shared/src/i18n/locales/*.yaml (one file per locale).\n";
  out += "// Regenerate with `pnpm i18n:gen`; CI fails on drift via `pnpm i18n:check`.\n\n";
  out += `export const LOCALES = ${JSON.stringify(locales)} as const;\n`;
  out += "export type Locale = (typeof LOCALES)[number];\n\n";
  for (const [locale, table] of Object.entries(tables)) {
    out += `export const ${varName(locale)} = ${JSON.stringify(table, null, 2)} as const;\n\n`;
  }
  const entries = locales.map((l) => `${JSON.stringify(l)}: ${varName(l)}`).join(", ");
  out += `export const TABLES = { ${entries} } as const;\n`;
  return out;
}

const check = process.argv.includes("--check");
const tables = loadLocales();
const content = generate(tables);

if (check) {
  if (!existsSync(OUT_FILE) || readFileSync(OUT_FILE, "utf8") !== content) {
    console.error("i18n:check FAILED — packages/shared/src/i18n/generated.ts is missing or stale.");
    console.error("Run `pnpm i18n:gen` and commit the result.");
    process.exit(1);
  }
  console.log(`i18n:check OK — generated.ts matches ${Object.keys(tables).join(", ")} locale files.`);
} else {
  writeFileSync(OUT_FILE, content);
  console.log(`i18n:gen wrote ${path.relative(ROOT, OUT_FILE)} (${Object.keys(tables).join(", ")}).`);
}
