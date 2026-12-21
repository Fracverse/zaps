import React from "react";
import { fireEvent, render } from "@testing-library/react-native";
import { CircleTransactionDetailsView } from "../src/components/CircleTransactionDetailsView";
import { CircleTransaction } from "../src/types/circle";

jest.mock("@expo/vector-icons", () => ({
  Ionicons: "Ionicons",
}));

const SAMPLE_HASH =
  "a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2";

const confirmedContribution: CircleTransaction = {
  id: "ctx_1",
  type: "contribution",
  amount: "250.00",
  asset: "USDC",
  fiatValue: "250.00",
  fiatCurrency: "USD",
  circle: {
    id: "circle_42",
    name: "Weekend Savings Circle",
  },
  sender: {
    id: "u_1",
    displayName: "Ada Obi",
    username: "adaobi",
    stellarAddress: "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
  },
  recipient: {
    id: "circle_treasury",
    displayName: "Weekend Savings Treasury",
    stellarAddress: "GCEZWKCA5VLDNRLN3RPRJMRZOX3Z6G5CHCGZXG5CPCJDGX4LNZM4IXX",
  },
  permissions: {
    canViewSender: true,
    canViewRecipient: true,
    canViewAddresses: true,
  },
  backendStatus: "recorded",
  onChainStatus: "confirmed",
  txHash: SAMPLE_HASH,
  network: "public",
  timestamp: "2026-12-20T12:00:00Z",
  memo: "December dues",
  fee: "0.00001",
  feeAsset: "XLM",
};

describe("CircleTransactionDetailsView", () => {
  it("renders confirmed contribution details with separated statuses and explorer link", () => {
    const onOpenExplorer = jest.fn();
    const onCopyHash = jest.fn();
    const onPressCircle = jest.fn();

    const { getByText, getByTestId } = render(
      <CircleTransactionDetailsView
        transaction={confirmedContribution}
        onOpenExplorer={onOpenExplorer}
        onCopyHash={onCopyHash}
        onPressCircle={onPressCircle}
      />
    );

    expect(getByText("+250.00 USDC")).toBeTruthy();
    expect(getByText("Weekend Savings Circle")).toBeTruthy();
    expect(getByText("Recorded")).toBeTruthy();
    expect(getByText("Confirmed")).toBeTruthy();
    expect(getByText("Ada Obi")).toBeTruthy();
    expect(getByText("Weekend Savings Treasury")).toBeTruthy();

    fireEvent.press(getByTestId("stellar-explorer-link"));
    expect(onOpenExplorer).toHaveBeenCalledWith(
      `https://stellar.expert/explorer/public/tx/${SAMPLE_HASH}`
    );

    fireEvent.press(getByTestId("copy-tx-hash-button"));
    expect(onCopyHash).toHaveBeenCalledWith(SAMPLE_HASH);

    fireEvent.press(getByText("Weekend Savings Circle"));
    expect(onPressCircle).toHaveBeenCalledWith("circle_42");
  });

  it("hides explorer link when transaction is recorded in backend but still pending on-chain", () => {
    const pendingTx: CircleTransaction = {
      ...confirmedContribution,
      type: "payout",
      backendStatus: "recorded",
      onChainStatus: "pending",
    };

    const { getByText, queryByTestId } = render(
      <CircleTransactionDetailsView transaction={pendingTx} />
    );

    expect(getByText("−250.00 USDC")).toBeTruthy();
    expect(getByText("Recorded")).toBeTruthy();
    expect(getByText("Pending")).toBeTruthy();
    expect(queryByTestId("stellar-explorer-link")).toBeNull();
    expect(
      getByText(
        "Explorer link will be available once the transaction is confirmed on-chain."
      )
    ).toBeTruthy();
  });

  it("redacts sender and omits explorer link safely when hash is missing", () => {
    const privateFailedTx: CircleTransaction = {
      ...confirmedContribution,
      type: "payout",
      permissions: {
        canViewSender: false,
        canViewRecipient: true,
        canViewAddresses: false,
      },
      backendStatus: "failed",
      onChainStatus: "unsubmitted",
      txHash: null,
      failureReason: "Insufficient circle treasury liquidity.",
      failureCode: "INSUFFICIENT_FUNDS",
      canRetry: true,
    };

    const onRetry = jest.fn();
    const { getByText, queryByText, queryByTestId, getByTestId } = render(
      <CircleTransactionDetailsView
        transaction={privateFailedTx}
        onRetry={onRetry}
      />
    );

    expect(getByText("Restricted")).toBeTruthy();
    expect(queryByText("Ada Obi")).toBeNull();
    expect(getByText("Not available yet")).toBeTruthy();
    expect(queryByTestId("stellar-explorer-link")).toBeNull();
    expect(queryByTestId("copy-tx-hash-button")).toBeNull();
    expect(getByTestId("tx-failure-banner")).toBeTruthy();
    expect(getByText("Insufficient circle treasury liquidity.")).toBeTruthy();
    expect(getByText("Error code: INSUFFICIENT_FUNDS")).toBeTruthy();

    fireEvent.press(getByTestId("tx-retry-button"));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});
