import { useEffect, useState } from "react";

export const BALANCE_VISIBILITY_KEY = "hyperion.wallet.hideBalances";

export function parseBalancesHidden(raw: string | null): boolean {
  return raw === "true";
}

export function readBalancesHidden(): boolean {
  try {
    return (
      typeof localStorage !== "undefined" &&
      parseBalancesHidden(localStorage.getItem(BALANCE_VISIBILITY_KEY))
    );
  } catch {
    return false;
  }
}

export function writeBalancesHidden(hidden: boolean): boolean {
  try {
    if (typeof localStorage !== "undefined")
      localStorage.setItem(BALANCE_VISIBILITY_KEY, hidden ? "true" : "false");
    return true;
  } catch {
    return false;
  }
}

/** Local-only privacy preference. It never changes wallet assets, quotes or selections. */
export function useBalancesHidden(): readonly [boolean, (hidden: boolean) => void] {
  const [hidden, setHidden] = useState(readBalancesHidden);
  useEffect(() => {
    const sync = () => {
      setHidden(readBalancesHidden());
    };
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener("storage", sync);
    };
  }, []);
  const update = (value: boolean) => {
    setHidden(value);
    writeBalancesHidden(value);
  };
  return [hidden, update];
}
