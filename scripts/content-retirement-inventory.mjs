export const contentRetirementMarkers = [
  {
    name: "classicConversion",
    category: "active-editor",
    pattern: /convertLegacyContentToGraphic|convertLocalizedLegacyContent/g,
  },
  {
    name: "graphicNormalization",
    category: "shared-normalization",
    pattern: /convertGraphicV1ToV2/g,
  },
  {
    name: "conversionUndo",
    category: "active-history",
    pattern: /graphicConversionUndo/g,
  },
  {
    name: "conversionControls",
    category: "active-editor",
    pattern: /data-convert-graphic(?:-v2)?|editor\.graphic_convert(?!_v2)|editor\.graphic_convert_v2|editor\.graphic_models_title|editor\.graphic_conversion_(?:note|image_incompatible)/g,
  },
  {
    name: "versionBranch",
    category: "version-branch",
    pattern: /schemaVersion === 1/g,
  },
  {
    name: "historicalReading",
    category: "historical-reader",
    pattern: /readContentSlide/g,
  },
  {
    name: "structuralRestore",
    category: "historical-restore",
    pattern: /structuralContentSource/g,
  },
  {
    name: "presentationEnvelope",
    category: "separate-contract",
    pattern: /PresentationDocumentV1/g,
  },
];

export function buildContentRetirementInventory(files) {
  const markers = contentRetirementMarkers.map((marker) => ({
    name: marker.name,
    category: marker.category,
    occurrences: 0,
    files: [],
  }));
  const affectedFiles = new Set();
  for (const [path, source] of Object.entries(files).sort(([left], [right]) =>
    left.localeCompare(right))) {
    if (typeof source !== "string") throw new Error("Inventory sources must be text");
    for (const [index, marker] of contentRetirementMarkers.entries()) {
      const expression = new RegExp(marker.pattern.source, marker.pattern.flags);
      const count = source.match(expression)?.length ?? 0;
      if (count === 0) continue;
      const report = markers[index];
      report.occurrences += count;
      report.files.push({ path, count });
      affectedFiles.add(path);
    }
  }
  return {
    mode: "dry-run",
    writeAuthorized: false,
    counts: {
      files: affectedFiles.size,
      markers: markers.length,
      occurrences: markers.reduce((total, marker) => total + marker.occurrences, 0),
    },
    markers,
  };
}
