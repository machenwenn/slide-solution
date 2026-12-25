import { prisma } from "../../db";
import { PrismaMediaLibraryStore } from "./prisma-store";
import { MediaLibraryService } from "./service";
import type { MediaLibraryPage, MediaLibraryQuery } from "./types";

const service = new MediaLibraryService(new PrismaMediaLibraryStore(prisma));

export function listMediaLibrary(
  ownerId: string,
  query: MediaLibraryQuery,
): Promise<MediaLibraryPage> {
  return service.list(ownerId, query);
}
