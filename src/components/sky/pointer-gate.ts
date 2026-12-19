/**
 * A native modal dialog owns the pointer while it is open. The sky is decoration behind the
 * page, so it must not answer presses or movement that the dialog did not receive.
 */
export function decorativePointerBlocked() {
  return document.querySelector("dialog[open]") !== null;
}

/** Run `rest` when a dialog opens so effects that are already visible can clear. */
export function watchModalOpening(rest: () => void, signal: AbortSignal) {
  const observer = new MutationObserver(() => {
    if (decorativePointerBlocked()) rest();
  });
  observer.observe(document.documentElement, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ["open"],
  });
  signal.addEventListener(
    "abort",
    () => {
      observer.disconnect();
    },
    { once: true },
  );
}
