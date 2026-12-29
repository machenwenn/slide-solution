import assert from "node:assert/strict";
import test from "node:test";
import {
  findOpaqueNaming,
  findOpaquePath,
  scanCommitSubjects,
  scanNamingDiff,
  validateBranchName,
} from "./check-semantic-naming.mjs";

const words = (...parts) => parts.join(" ");
const compact = (...parts) => parts.join("");
const specCommit = words("spec", "commit", "5");
const specSection = compact("spec ", "§", "4");
const lotIdentifier = words("lot", "9b");
const numericCommit = words("commit", "2");
const possessiveLabel = compact("D", "'s properties panel");
const baseComparison = compact("base", "/", "D");
const letterChain = compact("A", "/", "B", "/", "C");

test("detects opaque specification provenance in added content", () => {
  for (const value of [specCommit, specSection, lotIdentifier, numericCommit, possessiveLabel, baseComparison, letterChain]) {
    assert.ok(findOpaqueNaming(value, "apps/web/src/example.ts").length > 0, value);
  }
  assert.ok(findOpaqueNaming("// Recette report", "docs/history.md").length > 0);
  assert.ok(findOpaqueNaming("// Contrat du document V1", "packages/shared/src/document.ts").length > 0);
});

test("accepts semantic names and legitimate domain terminology", () => {
  const semantic = [
    "// Serialize undo and redo actions before presenting the slide.",
    "test('player spec reconnects with a rotating token', () => {});",
    "const answerLabels = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];",
    "const locale = { fr: \"Français\" };",
  ];
  for (const value of semantic) {
    assert.deepEqual(findOpaqueNaming(value, "e2e/session/player.spec.ts"), [], value);
  }
  assert.deepEqual(findOpaqueNaming("Ordonnez les étapes d'une recette.", "packages/shared/src/i18n/locales/fr.yaml"), []);
  assert.deepEqual(findOpaqueNaming(specCommit, "docs/spec-traceability.md"), []);
  assert.deepEqual(findOpaqueNaming(specCommit, "specs/external/input.md"), []);
});

test("still checks comments in locale source files", () => {
  assert.ok(findOpaqueNaming(`# ${lotIdentifier}`, "packages/shared/src/i18n/locales/en.yaml").length > 0);
});

test("accepts semantic branch names and rejects opaque or unapproved ones", () => {
  assert.deepEqual(validateBranchName("ci/semantic-naming-guard", "dev"), []);
  assert.deepEqual(validateBranchName("fix/session-isolation-capacity", "dev"), []);
  assert.deepEqual(validateBranchName("vibe/refactor-content-document-normalization-702197", "dev"), []);
  assert.deepEqual(validateBranchName("dev", "main"), []);
  for (const branch of [
    "feat/d",
    "feat/lot-9",
    "docs/recette",
    "random/semantic-name",
    "feat/spec-commit-2",
    "ci/tmp",
    "vibe/random-content-document-normalization-702197",
    "vibe/refactor-content-document-normalization-123",
    "vibe/refactor-content-123456-normalization-702197",
    "vibe/refactor-content-d-normalization-702197",
    "vibe/refactor/content-document-normalization-702197",
  ]) {
    assert.ok(validateBranchName(branch, "dev").length > 0, branch);
  }
});

test("checks only added lines and reports their new line numbers", () => {
  const diff = [
    "diff --git a/apps/web/src/example.ts b/apps/web/src/example.ts",
    "--- a/apps/web/src/example.ts",
    "+++ b/apps/web/src/example.ts",
    "@@ -1 +1 @@",
    `-// ${specCommit}`,
    "+// Semantic undo recovery",
    "@@ -8,0 +9,2 @@",
    "+// Existing semantic comment",
    `+// ${specCommit}`,
  ].join("\n");
  const violations = scanNamingDiff(diff);
  assert.equal(violations.length, 1);
  assert.match(violations[0], /example\.ts:10:/);
});

test("checks new and renamed paths without rejecting semantic renames", () => {
  const newOpaquePath = [
    "diff --git a/docs/acceptance/d.json b/docs/acceptance/d.json",
    "new file mode 100644",
    "--- /dev/null",
    "+++ b/docs/acceptance/d.json",
    "@@ -0,0 +1 @@",
    "+{}",
  ].join("\n");
  assert.ok(scanNamingDiff(newOpaquePath).some((value) => value.includes("single-letter artifact name")));
  const semanticRename = [
    "diff --git a/docs/old-name.json b/docs/acceptance/player-bundle-collector-e900f2d.json",
    "similarity index 100%",
    "rename from docs/old-name.json",
    "rename to docs/acceptance/player-bundle-collector-e900f2d.json",
  ].join("\n");
  assert.deepEqual(scanNamingDiff(semanticRename), []);
  assert.ok(findOpaquePath("docs/recette/report.md").length > 0);
  assert.ok(findOpaquePath("docs/acceptance/lot-9.json").length > 0);
});

test("checks non-merge commit subjects for opaque provenance", () => {
  assert.equal(scanCommitSubjects([specCommit]).length, 1);
  assert.deepEqual(scanCommitSubjects(["fix: serialize editor undo replay"]), []);
});
