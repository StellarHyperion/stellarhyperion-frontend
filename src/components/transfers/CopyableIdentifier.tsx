"use client";

import { useEffect, useRef, useState, type ReactElement } from "react";

interface CopyableIdentifierProps {
  readonly value: string;
  readonly label: string;
  readonly note?: string;
}

export function CopyableIdentifier({ value, label, note }: CopyableIdentifierProps): ReactElement {
  const [status, setStatus] = useState<"idle" | "copied" | "failed">("idle");
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) clearTimeout(timerRef.current);
    };
  }, []);

  const handleCopy = async () => {
    if (timerRef.current !== null) clearTimeout(timerRef.current);
    let ok = false;
    try {
      const clipboard = navigator.clipboard as Partial<Clipboard> | undefined;
      if (!clipboard?.writeText) throw new Error("Clipboard unavailable");
      await clipboard.writeText(value);
      ok = true;
    } catch {
      ok = false;
    }
    setStatus(ok ? "copied" : "failed");
    timerRef.current = setTimeout(() => {
      setStatus("idle");
      timerRef.current = null;
    }, 2000);
  };

  return (
    <div data-copyable-identifier={label}>
      {note && <p>{note}</p>}
      <code className="mono" dir="ltr" style={{ overflowWrap: "anywhere", userSelect: "all" }}>
        {value}
      </code>{" "}
      <button
        type="button"
        aria-label={`Copy ${label}`}
        onClick={() => {
          void handleCopy();
        }}
      >
        {status === "copied" ? "Copied" : status === "failed" ? "Copy failed" : "Copy"}
      </button>
      <span role="status">
        {status === "copied" ? ` Copied ${label}` : status === "failed" ? " Copy failed" : ""}
      </span>
    </div>
  );
}
