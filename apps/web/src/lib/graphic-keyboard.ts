const modalLayerSelector = 'dialog[open], [role="dialog"][aria-modal="true"], [data-grid-overlay]';

export function graphicTextEntryTarget(target: EventTarget | null): boolean {
  if (typeof HTMLElement === "undefined" || !(target instanceof HTMLElement)) return false;
  return target.isContentEditable || target.tagName === "INPUT" ||
    target.tagName === "TEXTAREA" || target.tagName === "SELECT";
}

export function graphicModalInputTarget(target: EventTarget | null): boolean {
  if (typeof document === "undefined") return false;
  if (typeof Element !== "undefined" && target instanceof Element && target.closest(modalLayerSelector)) {
    return true;
  }
  return document.querySelector(modalLayerSelector) !== null;
}
