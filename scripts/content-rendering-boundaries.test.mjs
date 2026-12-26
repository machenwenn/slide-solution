import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, extname, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import ts from "typescript";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const sourceRoot = resolve(repoRoot, "apps/web/src");

const publicEntries = {
  player: "app/play/play-client.tsx",
  projector: "app/s/[pin]/projector-client.tsx",
  host: "app/host/[pin]/host-client.tsx",
  editor: "app/presentations/[id]/deck-editor.tsx",
};

const contentAuthorModules = [
  "components/slides/content-editor.tsx",
  "components/slides/content-editor-loader.tsx",
  "components/slides/editor-index.tsx",
  "components/content-graphic/GraphicEditorStage.tsx",
  "components/content-graphic/GraphicPropertiesPanel.tsx",
  "components/content-graphic/GraphicPresetPicker.tsx",
  "components/content-graphic/ImagePropertiesPanel.tsx",
  "components/content-graphic/useGraphicCommit.ts",
  "lib/graphic-editor-context.tsx",
  "lib/graphic-editing.ts",
];

function sourcePath(relativePath) {
  return resolve(sourceRoot, relativePath);
}

function repoPath(path) {
  return relative(repoRoot, path).split(sep).join("/");
}

function resolveLocalModule(specifier, fromFile) {
  let base;
  if (specifier.startsWith("@/")) base = resolve(sourceRoot, specifier.slice(2));
  else if (specifier.startsWith(".")) base = resolve(dirname(fromFile), specifier);
  else return null;
  const candidates = [
    base,
    ...[".ts", ".tsx", ".mts", ".js", ".jsx"].map((extension) => `${base}${extension}`),
    ...[".ts", ".tsx", ".mts", ".js", ".jsx"].map((extension) => resolve(base, `index${extension}`)),
  ];
  return candidates.find((candidate) => existsSync(candidate) && extname(candidate)) ?? null;
}

export function parseModuleImports(source, filePath) {
  const kind = filePath.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sourceFile = ts.createSourceFile(filePath, source, ts.ScriptTarget.Latest, true, kind);
  const staticImports = [];
  const dynamicImports = [];
  for (const statement of sourceFile.statements) {
    if (ts.isImportDeclaration(statement) && ts.isStringLiteral(statement.moduleSpecifier)) {
      if (statement.importClause?.isTypeOnly !== true) {
        staticImports.push(statement.moduleSpecifier.text);
      }
    }
    if (ts.isExportDeclaration(statement) && statement.moduleSpecifier && ts.isStringLiteral(statement.moduleSpecifier)) {
      if (statement.isTypeOnly !== true) staticImports.push(statement.moduleSpecifier.text);
    }
  }
  const visit = (node) => {
    if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments.length > 0 &&
      ts.isStringLiteral(node.arguments[0])
    ) {
      dynamicImports.push(node.arguments[0].text);
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return { staticImports, dynamicImports };
}

export function collectSurfaceImports(entryRelativePath, { includeDynamic = true } = {}) {
  const entry = sourcePath(entryRelativePath);
  const reached = new Set();
  const dynamic = new Set();
  const pending = [entry];
  while (pending.length > 0) {
    const file = pending.pop();
    if (!file || reached.has(file)) continue;
    reached.add(file);
    const imports = parseModuleImports(readFileSync(file, "utf8"), file);
    for (const specifier of imports.staticImports) {
      const resolved = resolveLocalModule(specifier, file);
      if (resolved) pending.push(resolved);
    }
    if (includeDynamic) {
      for (const specifier of imports.dynamicImports) {
        const resolved = resolveLocalModule(specifier, file);
        if (resolved) {
          dynamic.add(resolved);
          pending.push(resolved);
        }
      }
    }
  }
  return {
    entry: repoPath(entry),
    modules: [...reached].map(repoPath).sort(),
    dynamicModules: [...dynamic].map(repoPath).sort(),
  };
}

function isContentAuthorModule(path) {
  const sourceRelative = path.startsWith("apps/web/src/") ? path.slice("apps/web/src/".length) : path;
  return contentAuthorModules.includes(sourceRelative) ||
    sourceRelative.startsWith("components/content-graphic/gestures/") ||
    sourceRelative.startsWith("components/media-picker/");
}

test("type-only imports are excluded from the runtime graph", () => {
  const imports = parseModuleImports(
    'import type { Author } from "./author";\nimport { reader } from "./reader";\nexport type { Author } from "./author";\nvoid import("./lazy-reader");',
    sourcePath("components/slides/fixture.ts"),
  );
  assert.deepEqual(imports, {
    staticImports: ["./reader"],
    dynamicImports: ["./lazy-reader"],
  });
});

test("public surfaces never reach Content author modules statically or dynamically", () => {
  for (const surface of ["player", "projector", "host"]) {
    const graph = collectSurfaceImports(publicEntries[surface]);
    const leaked = graph.modules.filter(isContentAuthorModule);
    assert.deepEqual(leaked, [], `${surface} reaches Content author modules`);
  }
});

test("the Content reading closure has no draft, properties, media library, overlays, or commands", () => {
  const graph = collectSurfaceImports("components/slides/content.tsx");
  const forbidden = graph.modules.filter((path) =>
    isContentAuthorModule(path) ||
    path.includes("deck-draft") ||
    path.includes("editor-commands") ||
    path.includes("media-picker"),
  );
  assert.deepEqual(forbidden, []);
});

test("the dedicated author entry loads Content editor on demand", () => {
  const graph = collectSurfaceImports("components/editor/slide-renderer.tsx");
  assert.ok(graph.modules.includes("apps/web/src/components/slides/content-editor-loader.tsx"));
  assert.ok(graph.dynamicModules.includes("apps/web/src/components/slides/content-editor.tsx"));
});
