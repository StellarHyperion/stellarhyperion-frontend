"use client";
import { useEffect, useId, useRef, type ReactNode } from "react";
import { X } from "lucide-react";
import styles from "../bridge/AssetPicker.module.css";
import { sortInReadingOrder } from "../../lib/reading-order";
import { usePrefersReducedMotion } from "./motion";

export function Dialog({
  id,
  title,
  onClose,
  children,
  footer,
  placement = "center",
}: {
  id?: string;
  title: string;
  onClose?: () => void;
  children: ReactNode;
  /** Persistent actions. They stay outside the scroll region so they remain reachable. */
  footer?: ReactNode;
  placement?: "center" | "end";
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const titleId = useId();
  const reducedMotion = usePrefersReducedMotion();
  useEffect(() => {
    const dialog = ref.current;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialog?.showModal();

    // Native modality isolates the background and handles nested dialogs.
    // Start at the review heading unless a child has explicitly requested focus.
    if (!dialog?.querySelector("[autofocus]")) heading.current?.focus();

    return () => {
      dialog?.close();
      queueMicrotask(() => {
        const active = document.activeElement;
        if (active instanceof HTMLElement && active !== document.body && active.isConnected) return;
        if (opener?.isConnected && !opener.matches(":disabled") && !opener.closest("[inert]"))
          opener.focus();
      });
    };
  }, []);

  return (
    <dialog
      id={id}
      ref={ref}
      className={styles.dialog}
      data-placement={placement}
      aria-labelledby={titleId}
      aria-modal="true"
      data-reduced-motion={reducedMotion ? "true" : undefined}
      onCancel={(event) => {
        event.preventDefault();
        event.stopPropagation();
        onClose?.();
      }}
      onKeyDown={(event) => {
        const dialog = event.currentTarget;
        if (
          event.key !== "Tab" ||
          !(event.target instanceof Element) ||
          event.target.closest("dialog") !== dialog
        )
          return;
        // Keep Tab at the active dialog's edges instead of entering browser chrome.
        // Parent handlers must never redirect a nested modal's keyboard navigation.
        const controls = Array.from(
          dialog.querySelectorAll<HTMLElement>(
            'button, a[href], input, select, textarea, [tabindex], [contenteditable="true"]',
          ),
        ).filter(
          (control) =>
            control.closest("dialog") === dialog &&
            control.tabIndex >= 0 &&
            !control.matches(":disabled") &&
            !control.closest("[inert]") &&
            control.getClientRects().length > 0 &&
            getComputedStyle(control).visibility === "visible",
        );
        const first = controls[0];
        const last = controls.at(-1);
        const active = document.activeElement;
        if (!first || !last) {
          event.preventDefault();
          heading.current?.focus();
          return;
        }
        // Tab follows the visible layout: top to bottom, then right to left in an RTL dialog.
        const direction = getComputedStyle(dialog).direction === "rtl" ? "rtl" : "ltr";
        const ordered = sortInReadingOrder(
          controls,
          (control) => control.getBoundingClientRect(),
          direction,
        );
        const current = ordered.indexOf(active as HTMLElement);
        event.preventDefault();
        if (current === -1) {
          (event.shiftKey ? last : first).focus();
          return;
        }
        const nextIndex = event.shiftKey
          ? (current - 1 + ordered.length) % ordered.length
          : (current + 1) % ordered.length;
        ordered[nextIndex]?.focus();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose?.();
      }}
    >
      <div className={styles.content}>
        <div className={styles.heading}>
          <h2 ref={heading} id={titleId} tabIndex={-1}>
            {title}
          </h2>
          {onClose && (
            <button type="button" aria-label={`Close ${title}`} onClick={onClose}>
              <X size={19} />
            </button>
          )}
        </div>
        <div className={styles.body}>{children}</div>
      </div>
      {footer && <div className={styles.footer}>{footer}</div>}
    </dialog>
  );
}
