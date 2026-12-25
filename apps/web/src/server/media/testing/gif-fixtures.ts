import sharp from "sharp";

export async function solidFrame(
  width: number,
  height: number,
  background: string | { r: number; g: number; b: number; alpha: number },
): Promise<Buffer> {
  return sharp({ create: { width, height, channels: 4, background } }).png().toBuffer();
}

export async function joinGif(
  frames: readonly Buffer[],
  delay: readonly number[] = [40, 80, 120],
  loop = 0,
): Promise<Buffer> {
  const first = frames[0];
  if (!first) throw new Error("At least one frame is required");
  const pipeline = frames.length === 1
    ? sharp(first)
    : sharp([...frames], { join: { animated: true } });
  return pipeline
    .gif({ delay: [...delay], loop, keepDuplicateFrames: true })
    .toBuffer();
}

export async function animatedGif(width = 64, height = 32): Promise<Buffer> {
  return joinGif(await Promise.all(
    (["red", "green", "blue"] as const).map((color) => solidFrame(width, height, color)),
  ));
}
