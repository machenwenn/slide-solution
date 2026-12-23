import { randomUUID } from "node:crypto";
import { open, mkdir, readdir, readFile, unlink, link } from "node:fs/promises";
import { isAbsolute, resolve, sep } from "node:path";
import { MediaServiceError } from "./lifecycle";

function inside(parent: string, candidate: string): boolean {
  return candidate === parent || candidate.startsWith(`${parent}${sep}`);
}

export class MediaStorage {
  readonly root: string;

  constructor(root: string) {
    if (!isAbsolute(root)) throw new MediaServiceError("MEDIA_STORAGE_UNAVAILABLE", "Media storage must use an absolute path");
    this.root = resolve(root);
    const publicDir = resolve(process.cwd(), "apps/web/public");
    const webPublicDir = resolve(process.cwd(), "public");
    if (inside(publicDir, this.root) || inside(webPublicDir, this.root)) {
      throw new MediaServiceError("MEDIA_STORAGE_UNAVAILABLE", "Media storage cannot be inside a public directory");
    }
  }

  createKey(): string {
    return randomUUID();
  }

  private pathFor(key: string): string {
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,255}$/.test(key) || key.includes("..")) {
      throw new MediaServiceError("MEDIA_STORAGE_UNAVAILABLE", "Invalid media storage key");
    }
    return resolve(this.root, key);
  }

  async writeAtomic(key: string, data: Uint8Array): Promise<void> {
    const destination = this.pathFor(key);
    const temporary = this.pathFor(`${key}.${randomUUID()}.tmp`);
    let handle: Awaited<ReturnType<typeof open>> | null = null;
    try {
      await mkdir(this.root, { recursive: true, mode: 0o750 });
      handle = await open(temporary, "wx", 0o600);
      await handle.writeFile(data);
      await handle.sync();
      await handle.close();
      handle = null;
      await link(temporary, destination);
      await unlink(temporary);
      const directory = await open(this.root, "r");
      await directory.sync();
      await directory.close();
    } catch (error) {
      if (handle) await handle.close().catch(() => undefined);
      await unlink(temporary).catch(() => undefined);
      if (error instanceof MediaServiceError) throw error;
      const code = (error as { code?: string }).code;
      if (code === "EEXIST") {
        throw new MediaServiceError("MEDIA_STORAGE_CONFLICT", "Media storage key already exists");
      }
      throw new MediaServiceError("MEDIA_STORAGE_UNAVAILABLE", "Media storage is unavailable");
    }
  }

  async read(key: string): Promise<Buffer> {
    try {
      return await readFile(this.pathFor(key));
    } catch {
      throw new MediaServiceError("MEDIA_NOT_FOUND", "Media file not found");
    }
  }

  async remove(key: string): Promise<void> {
    try {
      await unlink(this.pathFor(key));
    } catch (error) {
      if ((error as { code?: string }).code !== "ENOENT") {
        throw new MediaServiceError("MEDIA_STORAGE_UNAVAILABLE", "Media cleanup failed");
      }
    }
  }

  async inventory(): Promise<string[]> {
    try {
      return await readdir(this.root);
    } catch (error) {
      if ((error as { code?: string }).code === "ENOENT") return [];
      throw new MediaServiceError("MEDIA_STORAGE_UNAVAILABLE", "Media inventory failed");
    }
  }
}
