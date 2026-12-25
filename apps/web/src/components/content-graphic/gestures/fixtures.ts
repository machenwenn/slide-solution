import { contentGraphic } from "@slide-solution/shared";
import type { GestureItem, GestureViewport } from "./types";

export interface GraphicGestureFixture {
  readonly items: GestureItem[];
  readonly viewport: GestureViewport;
}

export function createGraphicGestureFixture(): GraphicGestureFixture {
  return {
    items: [
      {
        id: "quote",
        rect: { x: 160, y: 200, width: 1280, height: 360 },
        zone: contentGraphic.GRAPHIC_TECHNICAL_ZONE,
        minWidth: 240,
        minHeight: 80,
        groupId: "quote-group",
        operations: { move: true, resize: true, ratioLockable: false },
      },
      {
        id: "attribution",
        rect: { x: 160, y: 600, width: 1280, height: 100 },
        zone: contentGraphic.GRAPHIC_TECHNICAL_ZONE,
        minWidth: 160,
        minHeight: 48,
        groupId: "quote-group",
        operations: { move: true, resize: true, ratioLockable: false },
      },
    ],
    viewport: {
      logicalSize: { width: 1600, height: 900 },
      content: { x: 100, y: 50, width: 800, height: 450 },
    },
  };
}
