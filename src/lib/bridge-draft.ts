export interface UnsignedBridgeDraft {
  readonly amount: string;
  readonly recipient: string;
  readonly reviewing: boolean;
  readonly reviewed: boolean;
  readonly quoteDiff: boolean;
  readonly simulated: boolean;
}

export const EMPTY_UNSIGNED_BRIDGE_DRAFT: UnsignedBridgeDraft = {
  amount: "",
  recipient: "",
  reviewing: false,
  reviewed: false,
  quoteDiff: false,
  simulated: false,
};

export function hasUnsignedBridgeDraft(draft: UnsignedBridgeDraft): boolean {
  return (
    draft.amount.length > 0 ||
    draft.recipient.length > 0 ||
    draft.reviewing ||
    draft.reviewed ||
    draft.quoteDiff ||
    draft.simulated
  );
}

export function canResetUnsignedBridgeDraft(
  draft: UnsignedBridgeDraft,
  busy: boolean,
  hasRecoverableSignedOperation: boolean,
): boolean {
  return !busy && !hasRecoverableSignedOperation && hasUnsignedBridgeDraft(draft);
}

/**
 * Clear only the unsigned form and review fields. Wallet connection, selected network and route,
 * source asset, and any recoverable signed operation stay exactly as supplied.
 */
export function resetUnsignedBridgeDraft<T extends UnsignedBridgeDraft>(state: T): T {
  return {
    ...state,
    amount: EMPTY_UNSIGNED_BRIDGE_DRAFT.amount,
    recipient: EMPTY_UNSIGNED_BRIDGE_DRAFT.recipient,
    reviewing: EMPTY_UNSIGNED_BRIDGE_DRAFT.reviewing,
    reviewed: EMPTY_UNSIGNED_BRIDGE_DRAFT.reviewed,
    quoteDiff: EMPTY_UNSIGNED_BRIDGE_DRAFT.quoteDiff,
    simulated: EMPTY_UNSIGNED_BRIDGE_DRAFT.simulated,
  };
}
