import type {
  BackendProcessingStatus,
  OnChainStatus,
  StellarNetwork,
  TransactionParty,
  TransactionViewerPermissions,
} from "../types/circle";

export interface StatusMeta {
  label: string;
  description: string;
  color: string;
  backgroundColor: string;
  icon:
    | "time-outline"
    | "sync-outline"
    | "checkmark-circle-outline"
    | "close-circle-outline"
    | "cloud-offline-outline";
}

export const BACKEND_STATUS_META: Record<BackendProcessingStatus, StatusMeta> =
  {
    queued: {
      label: "Queued",
      description: "Accepted by Zaps and waiting to be processed.",
      color: "#6B7280",
      backgroundColor: "#F3F4F6",
      icon: "time-outline",
    },
    processing: {
      label: "Processing",
      description: "Being prepared and processed by the backend service.",
      color: "#D97706",
      backgroundColor: "#FEF3C7",
      icon: "sync-outline",
    },
    recorded: {
      label: "Recorded",
      description: "Safely recorded in your circle ledger.",
      color: "#15803D",
      backgroundColor: "#DCFCE7",
      icon: "checkmark-circle-outline",
    },
    failed: {
      label: "Failed",
      description: "Backend processing encountered an error.",
      color: "#DC2626",
      backgroundColor: "#FEE2E2",
      icon: "close-circle-outline",
    },
  };

export const ON_CHAIN_STATUS_META: Record<OnChainStatus, StatusMeta> = {
  unsubmitted: {
    label: "Not submitted",
    description: "This transaction has not been submitted to Stellar yet.",
    color: "#6B7280",
    backgroundColor: "#F3F4F6",
    icon: "cloud-offline-outline",
  },
  pending: {
    label: "Pending",
    description: "Submitted to Stellar and awaiting ledger confirmation.",
    color: "#2563EB",
    backgroundColor: "#DBEAFE",
    icon: "sync-outline",
  },
  confirmed: {
    label: "Confirmed",
    description: "Finalized and confirmed on the Stellar ledger.",
    color: "#15803D",
    backgroundColor: "#DCFCE7",
    icon: "checkmark-circle-outline",
  },
  failed: {
    label: "Failed",
    description: "The Stellar network rejected or failed this transaction.",
    color: "#DC2626",
    backgroundColor: "#FEE2E2",
    icon: "close-circle-outline",
  },
};

export function getBackendStatusMeta(
  status: BackendProcessingStatus
): StatusMeta {
  return BACKEND_STATUS_META[status];
}

export function getOnChainStatusMeta(status: OnChainStatus): StatusMeta {
  return ON_CHAIN_STATUS_META[status];
}

/**
 * Normalizes environment/network strings to a known Stellar network value.
 * Defaults to "testnet" when unrecognized to match `stellarWallet.ts`.
 */
export function normalizeStellarNetwork(network?: string | null): StellarNetwork {
  const value = (network ?? "").trim().toLowerCase();
  if (
    value === "public" ||
    value === "mainnet" ||
    value === "pubnet" ||
    value === "stellar_public"
  ) {
    return "public";
  }
  if (value === "futurenet") {
    return "futurenet";
  }
  return "testnet";
}

export function getConfiguredStellarNetwork(): StellarNetwork {
  return normalizeStellarNetwork(process.env.EXPO_PUBLIC_STELLAR_NETWORK);
}

export function getStellarExplorerBaseUrl(
  network: StellarNetwork = getConfiguredStellarNetwork()
): string {
  switch (network) {
    case "public":
      return "https://stellar.expert/explorer/public";
    case "futurenet":
      return "https://stellar.expert/explorer/futurenet";
    case "testnet":
    default:
      return "https://stellar.expert/explorer/testnet";
  }
}

export function getHorizonBaseUrl(
  network: StellarNetwork = getConfiguredStellarNetwork()
): string {
  switch (network) {
    case "public":
      return "https://horizon.stellar.org";
    case "futurenet":
      return "https://horizon-futurenet.stellar.org";
    case "testnet":
    default:
      return "https://horizon-testnet.stellar.org";
  }
}

export function isValidStellarTxHash(hash?: string | null): hash is string {
  if (!hash) return false;
  return /^[a-fA-F0-9]{64}$/.test(hash.trim());
}

/**
 * Explorer links are only surfaced once a transaction is confirmed on-chain
 * and has a valid non-empty transaction hash.
 */
export function canShowExplorerLink(
  onChainStatus: OnChainStatus,
  txHash?: string | null
): boolean {
  if (onChainStatus !== "confirmed") return false;
  return typeof txHash === "string" && txHash.trim().length > 0;
}

export function getStellarExplorerTxUrl(
  txHash: string | null | undefined,
  network: StellarNetwork = getConfiguredStellarNetwork(),
  onChainStatus: OnChainStatus = "confirmed"
): string | null {
  if (!canShowExplorerLink(onChainStatus, txHash)) {
    return null;
  }
  const cleanHash = encodeURIComponent(txHash!.trim());
  return `${getStellarExplorerBaseUrl(network)}/tx/${cleanHash}`;
}

export function getHorizonTxUrl(
  txHash: string | null | undefined,
  network: StellarNetwork = getConfiguredStellarNetwork(),
  onChainStatus: OnChainStatus = "confirmed"
): string | null {
  if (!canShowExplorerLink(onChainStatus, txHash)) {
    return null;
  }
  const cleanHash = encodeURIComponent(txHash!.trim());
  return `${getHorizonBaseUrl(network)}/transactions/${cleanHash}`;
}

export function truncateTxHash(
  txHash?: string | null,
  prefixLength = 10,
  suffixLength = 8
): string {
  if (!txHash || !txHash.trim()) {
    return "Not available yet";
  }
  const trimmed = txHash.trim();
  if (trimmed.length <= prefixLength + suffixLength + 1) {
    return trimmed;
  }
  return `${trimmed.slice(0, prefixLength)}…${trimmed.slice(-suffixLength)}`;
}

export function truncateStellarAddress(address: string): string {
  const trimmed = address.trim();
  if (trimmed.length <= 16) return trimmed;
  return `${trimmed.slice(0, 6)}…${trimmed.slice(-6)}`;
}

export interface FormattedParty {
  label: string;
  secondary?: string;
  isRedacted: boolean;
  isOmitted: boolean;
}

/**
 * Formats a sender or recipient according to viewer permissions and redaction flags.
 * Sensitive fields (username/address/id) are never leaked when not permitted.
 */
export function formatTransactionParty(
  role: "sender" | "recipient",
  party: TransactionParty | null | undefined,
  permissions: TransactionViewerPermissions
): FormattedParty {
  const allowed =
    role === "sender" ? permissions.canViewSender : permissions.canViewRecipient;

  if (!allowed || party?.isRedacted) {
    return {
      label: "Restricted",
      secondary: undefined,
      isRedacted: true,
      isOmitted: false,
    };
  }

  if (!party) {
    return {
      label: "Hidden",
      secondary: undefined,
      isRedacted: false,
      isOmitted: true,
    };
  }

  const label =
    party.displayName?.trim() ||
    (party.username ? `@${party.username.trim().replace(/^@/, "")}` : "") ||
    (permissions.canViewAddresses && party.stellarAddress
      ? truncateStellarAddress(party.stellarAddress)
      : "Circle Member");

  const rawAddress =
    permissions.canViewAddresses && party.stellarAddress
      ? truncateStellarAddress(party.stellarAddress)
      : undefined;

  const secondary = rawAddress && rawAddress !== label ? rawAddress : undefined;

  return {
    label,
    secondary,
    isRedacted: false,
    isOmitted: false,
  };
}

export function getNetworkLabel(network: StellarNetwork): string {
  switch (network) {
    case "public":
      return "Stellar Mainnet";
    case "futurenet":
      return "Stellar Futurenet";
    case "testnet":
    default:
      return "Stellar Testnet";
  }
}
