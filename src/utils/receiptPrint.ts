const SNAPSHOT_CLASS = "thermal-print-snapshot";
const SNAPSHOT_BODY_CLASS = "receipt-print-snapshot-active";

/**
 * Finds the active thermal receipt node rendered inside the body portal
 * (falling back to any `.thermal-receipt-paper` in the document).
 */
export function findPrintableReceiptElement(doc: Document = document): HTMLElement | null {
  return (
    doc.querySelector<HTMLElement>(".thermal-print-portal .thermal-receipt-paper") ||
    doc.querySelector<HTMLElement>(".thermal-receipt-paper")
  );
}

/**
 * Removes any leftover print snapshot container and resets body state.
 */
export function cleanupReceiptPrintSnapshot(doc: Document = document): void {
  doc.body?.classList.remove(SNAPSHOT_BODY_CLASS);
  const existing = doc.querySelectorAll(`.${SNAPSHOT_CLASS}`);
  existing.forEach((el) => el.remove());
}

/**
 * Clones the thermal receipt DOM node into a top-level body container so
 * `@media print` prints ONLY the receipt (even if the source modal closes
 * immediately while an async WebView2 print dialog is still open).
 */
export function mountReceiptPrintSnapshot(doc: Document = document): HTMLElement | null {
  if (!doc?.body) return null;
  cleanupReceiptPrintSnapshot(doc);

  const source = findPrintableReceiptElement(doc);
  if (!source) return null;

  const snapshotWrapper = doc.createElement("div");
  snapshotWrapper.className = SNAPSHOT_CLASS;

  const cloned = source.cloneNode(true) as HTMLElement;
  cloned.style.removeProperty("display");
  snapshotWrapper.appendChild(cloned);

  doc.body.appendChild(snapshotWrapper);
  doc.body.classList.add(SNAPSHOT_BODY_CLASS);
  return snapshotWrapper;
}

/**
 * Opens the system print dialog printing ONLY the isolated thermal receipt.
 */
export function triggerSystemReceiptPrint(): void {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return;
  }

  const snapshot = mountReceiptPrintSnapshot(document);
  let cleaned = false;
  let fallbackTimer: ReturnType<typeof setTimeout> | null = null;

  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    if (fallbackTimer !== null) {
      clearTimeout(fallbackTimer);
      fallbackTimer = null;
    }
    cleanupReceiptPrintSnapshot(document);
    window.removeEventListener("afterprint", cleanup);
  };

  if (snapshot) {
    window.addEventListener("afterprint", cleanup);
  }

  try {
    window.print();
  } finally {
    if (snapshot && !cleaned) {
      // Allow async Edge WebView2 print preview enough time to render before fallback cleanup;
      // synchronous print dialogs fire `afterprint` right away.
      fallbackTimer = setTimeout(cleanup, 120_000);
    }
  }
}
