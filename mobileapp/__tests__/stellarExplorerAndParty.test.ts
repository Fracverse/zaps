import {
  canShowExplorerLink,
  formatTransactionParty,
  getBackendStatusMeta,
  getHorizonBaseUrl,
  getHorizonTxUrl,
  getOnChainStatusMeta,
  getStellarExplorerBaseUrl,
  getStellarExplorerTxUrl,
  isValidStellarTxHash,
  normalizeStellarNetwork,
  truncateTxHash,
} from "../src/utils/stellarExplorer";

const SAMPLE_HASH =
  "a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2";
const SAMPLE_ADDRESS =
  "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";

describe("stellarExplorer helpers", () => {
  it("normalizes Stellar network names safely", () => {
    expect(normalizeStellarNetwork("PUBLIC")).toBe("public");
    expect(normalizeStellarNetwork("mainnet")).toBe("public");
    expect(normalizeStellarNetwork("futurenet")).toBe("futurenet");
    expect(normalizeStellarNetwork("testnet")).toBe("testnet");
    expect(normalizeStellarNetwork(undefined)).toBe("testnet");
  });

  it("returns network-specific explorer and Horizon base URLs", () => {
    expect(getStellarExplorerBaseUrl("public")).toBe(
      "https://stellar.expert/explorer/public"
    );
    expect(getStellarExplorerBaseUrl("testnet")).toBe(
      "https://stellar.expert/explorer/testnet"
    );
    expect(getStellarExplorerBaseUrl("futurenet")).toBe(
      "https://stellar.expert/explorer/futurenet"
    );
    expect(getHorizonBaseUrl("public")).toBe("https://horizon.stellar.org");
    expect(getHorizonBaseUrl("testnet")).toBe(
      "https://horizon-testnet.stellar.org"
    );
    expect(getHorizonBaseUrl("futurenet")).toBe(
      "https://horizon-futurenet.stellar.org"
    );
  });

  it("shows explorer links only when on-chain status is confirmed and hash exists", () => {
    expect(canShowExplorerLink("confirmed", SAMPLE_HASH)).toBe(true);
    expect(canShowExplorerLink("pending", SAMPLE_HASH)).toBe(false);
    expect(canShowExplorerLink("unsubmitted", SAMPLE_HASH)).toBe(false);
    expect(canShowExplorerLink("failed", SAMPLE_HASH)).toBe(false);
    expect(canShowExplorerLink("confirmed", null)).toBe(false);
    expect(canShowExplorerLink("confirmed", "")).toBe(false);

    expect(getStellarExplorerTxUrl(SAMPLE_HASH, "public", "confirmed")).toBe(
      `https://stellar.expert/explorer/public/tx/${SAMPLE_HASH}`
    );
    expect(getStellarExplorerTxUrl(SAMPLE_HASH, "testnet", "pending")).toBeNull();
    expect(getHorizonTxUrl(SAMPLE_HASH, "testnet", "confirmed")).toBe(
      `https://horizon-testnet.stellar.org/transactions/${SAMPLE_HASH}`
    );
    expect(getHorizonTxUrl(null, "public", "confirmed")).toBeNull();
  });

  it("validates and truncates hashes with safe fallback", () => {
    expect(isValidStellarTxHash(SAMPLE_HASH)).toBe(true);
    expect(isValidStellarTxHash("not-a-hash")).toBe(false);
    expect(truncateTxHash(null)).toBe("Not available yet");
    expect(truncateTxHash("")).toBe("Not available yet");
    expect(truncateTxHash(SAMPLE_HASH)).toBe("a1b2c3d4e5…e5f6a1b2");
  });

  it("separates backend and on-chain status metadata cleanly", () => {
    expect(getBackendStatusMeta("queued").label).toBe("Queued");
    expect(getBackendStatusMeta("processing").label).toBe("Processing");
    expect(getBackendStatusMeta("recorded").label).toBe("Recorded");
    expect(getBackendStatusMeta("failed").label).toBe("Failed");

    expect(getOnChainStatusMeta("unsubmitted").label).toBe("Not submitted");
    expect(getOnChainStatusMeta("pending").label).toBe("Pending");
    expect(getOnChainStatusMeta("confirmed").label).toBe("Confirmed");
    expect(getOnChainStatusMeta("failed").label).toBe("Failed");
  });
});

describe("formatTransactionParty", () => {
  it("redacts sender or recipient without leaking sensitive data when unpermitted", () => {
    const result = formatTransactionParty(
      "sender",
      {
        id: "user_1",
        displayName: "Ada Obi",
        username: "adaobi",
        stellarAddress: SAMPLE_ADDRESS,
      },
      {
        canViewSender: false,
        canViewRecipient: true,
        canViewAddresses: true,
      }
    );

    expect(result).toEqual({
      label: "Restricted",
      secondary: undefined,
      isRedacted: true,
      isOmitted: false,
    });
  });

  it("respects server-side isRedacted flag even when viewer permission is true", () => {
    const result = formatTransactionParty(
      "recipient",
      {
        displayName: "Secret Name",
        stellarAddress: SAMPLE_ADDRESS,
        isRedacted: true,
      },
      {
        canViewSender: true,
        canViewRecipient: true,
        canViewAddresses: true,
      }
    );

    expect(result.isRedacted).toBe(true);
    expect(result.label).toBe("Restricted");
    expect(result.secondary).toBeUndefined();
  });

  it("hides address when canViewAddresses is false", () => {
    const result = formatTransactionParty(
      "recipient",
      {
        displayName: "Tolu Ade",
        username: "tolu",
        stellarAddress: SAMPLE_ADDRESS,
      },
      {
        canViewSender: true,
        canViewRecipient: true,
        canViewAddresses: false,
      }
    );

    expect(result).toEqual({
      label: "Tolu Ade",
      secondary: undefined,
      isRedacted: false,
      isOmitted: false,
    });
  });

  it("returns omitted fallback when party object is null", () => {
    const result = formatTransactionParty("sender", null, {
      canViewSender: true,
      canViewRecipient: true,
      canViewAddresses: true,
    });

    expect(result).toEqual({
      label: "Hidden",
      secondary: undefined,
      isRedacted: false,
      isOmitted: true,
    });
  });
});
