// The rules for stacked floating layers (drawers, dialogs, menus, selects, toasts,
// right sheets, file viewers, the feedback window): which targets sit inside another
// live layer, which layer owns Escape, and the attributes that mark a layer.

const LAYER_SELECTORS = {
  menu: '[role="menu"], [role="listbox"], [data-radix-popper-content-wrapper]',
  dialog: '[role="alertdialog"], [role="dialog"]:not([data-vaul-drawer])',
  toast: "[data-toast]",
  feedback: "[data-feedback-window]",
  opener: "[data-layer-opener]",
} as const;

export type LayerKind = keyof typeof LAYER_SELECTORS;

export const viewerLayerProps = { "data-viewer": "" };
export const rightSheetLayerProps = { "data-right-sheet": "" };
export const ownsEscapeProps = { "data-owns-escape": "" };
/** Marks a toast; a press on it never counts as outside a non-modal sheet. */
export const toastLayerProps = { "data-toast": "" };
export const feedbackLayerProps = { "data-feedback-window": "" };
/** Marks a header button whose press never counts as outside another layer. */
export const layerOpenerProps = { "data-layer-opener": "" };

/** Kinds that never count as outside a drawer, sheet or dialog. */
export const SIBLING_KINDS = ["feedback", "opener"] as const;

/** True when the target sits inside a live layer of one of the given kinds. */
export function isInsideLayer(
  target: EventTarget | null,
  kinds: readonly LayerKind[],
): boolean {
  if (!(target instanceof Element)) return false;
  return !!target.closest(kinds.map((k) => LAYER_SELECTORS[k]).join(", "));
}

/** True when the target is the feedback opener or sits inside its window. */
export function inFeedbackWindow(target: EventTarget | null): boolean {
  return isInsideLayer(target, ["feedback"]);
}

/** True while an alert dialog is open anywhere; drawers leave the page to it. */
export function hasAlertDialog(): boolean {
  return !!document.querySelector('[role="alertdialog"]');
}

/** True when the target sits inside a drawer portaled after `el`, so stacked above it. */
export function isInDrawerAbove(target: Element, el: Element): boolean {
  const drawer = target.closest("[data-vaul-drawer]");
  return (
    !!drawer &&
    !!(el.compareDocumentPosition(drawer) & Node.DOCUMENT_POSITION_FOLLOWING)
  );
}

/**
 * Wraps a Radix outside-interaction handler so targets inside the given layer
 * kinds never count as outside. The wrappers pass the feedback window and the
 * header opener buttons.
 */
export function ignoreInsideLayers<E extends Event>(
  handler?: (event: E) => void,
  kinds: readonly LayerKind[] = SIBLING_KINDS,
) {
  return (event: E) => {
    if (isInsideLayer(event.target, kinds)) {
      event.preventDefault();
      return;
    }
    handler?.(event);
  };
}

// Layers that can open over a viewer. Right sheets always sit beneath it.
const COVERING =
  '[role="menu"], [role="listbox"], [role="alertdialog"], [role="dialog"][data-state="open"]:not([data-right-sheet])';

/** True when a menu, dialog or drawer portaled after `root` sits above it. */
export function isCovered(root: Element): boolean {
  return Array.from(document.querySelectorAll(COVERING)).some(
    (layer) =>
      !root.contains(layer) &&
      root.compareDocumentPosition(layer) & Node.DOCUMENT_POSITION_FOLLOWING,
  );
}

export type EscapeLayer = "viewer" | "right-sheet" | "feedback-window";

/**
 * Whether `layer` handles this Escape press. A viewer yields to fields and
 * listboxes that own Escape, the feedback window and anything stacked above it;
 * a right sheet yields to any viewer; the feedback window takes only Escape
 * pressed inside it (and not mid-composition).
 */
export function handlesEscape(
  layer: EscapeLayer,
  e: KeyboardEvent,
  root?: Element | null,
): boolean {
  if (e.key !== "Escape") return false;
  if (layer === "right-sheet") return !document.querySelector("[data-viewer]");
  if (layer === "feedback-window") {
    return !e.isComposing && inFeedbackWindow(e.target);
  }
  if (!root) return false;
  const target = e.target instanceof Element ? e.target : null;
  if (target?.closest('[data-owns-escape], [role="listbox"]')) return false;
  return !inFeedbackWindow(e.target) && !isCovered(root);
}

/** For a field that owns Escape: true on Escape, after stopping it from reaching other layers. */
export function claimEscape(e: {
  key: string;
  stopPropagation: () => void;
}): boolean {
  if (e.key !== "Escape") return false;
  e.stopPropagation();
  return true;
}
