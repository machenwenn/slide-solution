export interface GesturePoint {
  readonly x: number;
  readonly y: number;
}

export interface GestureRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface GestureSize {
  readonly width: number;
  readonly height: number;
}

export interface GestureViewport {
  readonly logicalSize: GestureSize;
  readonly content: GestureRect;
}

export interface GestureOperations {
  readonly move: boolean;
  readonly resize: boolean;
  readonly ratioLockable: boolean;
  readonly rotate?: boolean;
}

export interface GestureItem {
  readonly id: string;
  readonly rect: GestureRect;
  readonly zone: GestureRect;
  readonly minWidth: number;
  readonly minHeight: number;
  readonly maxWidth?: number;
  readonly maxHeight?: number;
  readonly coordinateLimit?: number;
  readonly groupId: string | null;
  readonly rotation?: number;
  readonly operations: GestureOperations;
  readonly hitTest?: boolean;
}

export type GestureRectangles = Record<string, GestureRect>;
export type GestureRotations = Record<string, number>;
export type GestureHandle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";

export interface GestureCommit {
  readonly before: GestureRectangles;
  readonly after: GestureRectangles;
  readonly kind: "move" | "resize" | "rotate";
  readonly beforeRotations?: GestureRotations;
  readonly afterRotations?: GestureRotations;
}
