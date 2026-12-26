export type SlideModuleLoadResult<T> =
  | { readonly status: "ready"; readonly slideId: string; readonly module: T }
  | { readonly status: "error"; readonly slideId: string }
  | { readonly status: "stale"; readonly slideId: string };

export async function resolveSlideModule<T>(
  slideId: string,
  loadModule: () => Promise<T>,
  isCurrent: () => boolean,
): Promise<SlideModuleLoadResult<T>> {
  try {
    const module = await loadModule();
    return isCurrent()
      ? { status: "ready", slideId, module }
      : { status: "stale", slideId };
  } catch {
    return isCurrent()
      ? { status: "error", slideId }
      : { status: "stale", slideId };
  }
}
