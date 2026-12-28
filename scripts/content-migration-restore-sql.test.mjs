import assert from "node:assert/strict";
import test from "node:test";
import { compatibleRestoreSql } from "./content-migration-restore-sql.mjs";

test("restore SQL removes only the unsupported header setting", () => {
  const sql = [
    "SET statement_timeout = 0;",
    "SET transaction_timeout = 0;",
    "CREATE TABLE \"Slide\" (id text);",
    "COPY \"Slide\" (id) FROM stdin;",
    "synthetic-row",
    "\\.",
    "",
  ].join("\n");
  const compatible = compatibleRestoreSql(sql);
  assert.equal(compatible.includes("SET transaction_timeout = 0;"), false);
  assert.equal(compatible.includes("SET statement_timeout = 0;"), true);
  assert.equal(compatible.includes("synthetic-row"), true);
});

test("restore SQL remains byte-identical when the setting is absent", () => {
  const sql = "SET statement_timeout = 0;\nSELECT 1;\n";
  assert.equal(compatibleRestoreSql(sql), sql);
});

test("restore SQL refuses to filter a statement from table data", () => {
  const sql = [
    "COPY \"Slide\" (data) FROM stdin;",
    "SET transaction_timeout = 0;",
    "\\.",
    "",
  ].join("\n");
  assert.throws(() => compatibleRestoreSql(sql), /outside the dump header/);
});

test("restore SQL refuses repeated timeout settings", () => {
  const sql = "SET transaction_timeout = 0;\nSET transaction_timeout = 0;\nSELECT 1;\n";
  assert.throws(() => compatibleRestoreSql(sql), /Repeated transaction timeout/);
});
