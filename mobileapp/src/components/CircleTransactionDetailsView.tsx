import React from "react";
import {
  ActivityIndicator,
  Linking,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { COLORS } from "../constants/colors";
import { CircleTransaction } from "../types/circle";
import { formatDate } from "../utils/formatting";
import {
  formatTransactionParty,
  getBackendStatusMeta,
  getHorizonTxUrl,
  getNetworkLabel,
  getOnChainStatusMeta,
  getStellarExplorerTxUrl,
  truncateTxHash,
} from "../utils/stellarExplorer";

interface CircleTransactionDetailsViewProps {
  transaction: CircleTransaction;
  retrying?: boolean;
  retryError?: string | null;
  onRetry?: () => void;
  onCopyHash?: (hash: string) => void;
  onOpenExplorer?: (url: string) => void;
  onPressCircle?: (circleId: string) => void;
}

function StatusCard({
  heading,
  label,
  description,
  color,
  backgroundColor,
  icon,
  testID,
}: {
  heading: string;
  label: string;
  description: string;
  color: string;
  backgroundColor: string;
  icon: React.ComponentProps<typeof Ionicons>["name"];
  testID: string;
}) {
  return (
    <View style={styles.statusItem} testID={testID}>
      <Text style={styles.statusHeading}>{heading}</Text>
      <View style={[styles.statusBadge, { backgroundColor }]}>
        <Ionicons name={icon} size={15} color={color} />
        <Text style={[styles.statusBadgeText, { color }]}>{label}</Text>
      </View>
      <Text style={styles.statusDescription}>{description}</Text>
    </View>
  );
}

function DetailRow({
  label,
  value,
  secondary,
  muted = false,
  mono = false,
  action,
  onPressValue,
}: {
  label: string;
  value: string;
  secondary?: string;
  muted?: boolean;
  mono?: boolean;
  action?: React.ReactNode;
  onPressValue?: () => void;
}) {
  const valueContent = (
    <View style={styles.detailValueStack}>
      <Text
        style={[
          styles.detailValue,
          mono && styles.detailValueMono,
          muted && styles.detailValueMuted,
          onPressValue ? styles.detailValueLink : undefined,
        ]}
        selectable={!onPressValue}
      >
        {value}
      </Text>
      {secondary ? (
        <Text style={styles.detailSecondary} selectable>
          {secondary}
        </Text>
      ) : null}
    </View>
  );

  return (
    <View style={styles.detailRow}>
      <Text style={styles.detailLabel}>{label}</Text>
      <View style={styles.detailRight}>
        {onPressValue ? (
          <TouchableOpacity
            onPress={onPressValue}
            accessibilityRole="link"
            style={styles.detailLinkTouch}
          >
            {valueContent}
          </TouchableOpacity>
        ) : (
          valueContent
        )}
        {action}
      </View>
    </View>
  );
}

export function CircleTransactionDetailsView({
  transaction,
  retrying = false,
  retryError = null,
  onRetry,
  onCopyHash,
  onOpenExplorer,
  onPressCircle,
}: CircleTransactionDetailsViewProps) {
  const isContribution = transaction.type === "contribution";
  const typeLabel = isContribution ? "Contribution" : "Payout";
  const amountPrefix = isContribution ? "+" : "−";
  const heroColor = isContribution ? "#15803D" : COLORS.primary;
  const heroBg = isContribution ? "#DCFCE7" : "#E6F4F1";

  const backendMeta = getBackendStatusMeta(transaction.backendStatus);
  const onChainMeta = getOnChainStatusMeta(transaction.onChainStatus);

  const sender = formatTransactionParty(
    "sender",
    transaction.sender,
    transaction.permissions
  );
  const recipient = formatTransactionParty(
    "recipient",
    transaction.recipient,
    transaction.permissions
  );

  const hasTxHash =
    typeof transaction.txHash === "string" &&
    transaction.txHash.trim().length > 0;
  const explorerUrl = getStellarExplorerTxUrl(
    transaction.txHash,
    transaction.network,
    transaction.onChainStatus
  );
  const horizonUrl = getHorizonTxUrl(
    transaction.txHash,
    transaction.network,
    transaction.onChainStatus
  );

  const isFailed =
    transaction.backendStatus === "failed" ||
    transaction.onChainStatus === "failed";
  const canShowRetry = Boolean(
    isFailed && transaction.canRetry !== false && onRetry
  );

  const formattedTimestamp = formatDate(transaction.timestamp, {
    year: "numeric",
    month: "long",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

  const handleOpenUrl = (url: string) => {
    if (onOpenExplorer) {
      onOpenExplorer(url);
      return;
    }
    Linking.openURL(url).catch(() => {});
  };

  return (
    <ScrollView
      contentContainerStyle={styles.scrollContent}
      showsVerticalScrollIndicator={false}
    >
      {/* Hero Summary */}
      <View style={styles.heroCard}>
        <View style={[styles.typeIconCircle, { backgroundColor: heroBg }]}>
          <Ionicons
            name={isContribution ? "arrow-down-circle" : "arrow-up-circle"}
            size={30}
            color={heroColor}
          />
        </View>
        <View style={styles.typePill}>
          <Text style={[styles.typePillText, { color: heroColor }]}>
            {typeLabel}
          </Text>
        </View>
        <Text
          style={[styles.amountHero, { color: heroColor }]}
          testID="tx-amount"
        >
          {amountPrefix}
          {transaction.amount} {transaction.asset}
        </Text>
        {transaction.fiatValue && transaction.fiatCurrency ? (
          <Text style={styles.fiatHero}>
            ≈ {transaction.fiatValue} {transaction.fiatCurrency}
          </Text>
        ) : null}
        <Text style={styles.timestampHero}>{formattedTimestamp}</Text>
      </View>

      {/* Failure & Retry Banner */}
      {isFailed ? (
        <View style={styles.failureCard} testID="tx-failure-banner">
          <View style={styles.failureHeader}>
            <Ionicons name="alert-circle" size={20} color="#DC2626" />
            <Text style={styles.failureTitle}>Transaction Failed</Text>
          </View>
          <Text style={styles.failureReason}>
            {transaction.failureReason?.trim() ||
              "This transaction could not be completed. Please review the details and try again."}
          </Text>
          {transaction.failureCode ? (
            <Text style={styles.failureCode}>
              Error code: {transaction.failureCode}
            </Text>
          ) : null}
          {retryError ? (
            <Text style={styles.retryErrorText}>{retryError}</Text>
          ) : null}
          {canShowRetry ? (
            <TouchableOpacity
              style={[styles.retryBtn, retrying && styles.retryBtnDisabled]}
              onPress={onRetry}
              disabled={retrying}
              accessibilityRole="button"
              accessibilityLabel="Retry transaction"
              testID="tx-retry-button"
            >
              {retrying ? (
                <ActivityIndicator size="small" color={COLORS.white} />
              ) : (
                <>
                  <Ionicons
                    name="refresh"
                    size={16}
                    color={COLORS.white}
                    style={styles.btnIcon}
                  />
                  <Text style={styles.retryBtnText}>Retry Transaction</Text>
                </>
              )}
            </TouchableOpacity>
          ) : null}
        </View>
      ) : null}

      {/* Separated Backend vs. On-Chain Status */}
      <View style={styles.card}>
        <Text style={styles.sectionTitle}>Processing & Confirmation</Text>
        <View style={styles.statusGrid}>
          <StatusCard
            heading="Backend Status"
            label={backendMeta.label}
            description={backendMeta.description}
            color={backendMeta.color}
            backgroundColor={backendMeta.backgroundColor}
            icon={backendMeta.icon}
            testID="backend-status-card"
          />
          <View style={styles.statusDivider} />
          <StatusCard
            heading="On-Chain Status"
            label={onChainMeta.label}
            description={onChainMeta.description}
            color={onChainMeta.color}
            backgroundColor={onChainMeta.backgroundColor}
            icon={onChainMeta.icon}
            testID="onchain-status-card"
          />
        </View>
      </View>

      {/* Core Details */}
      <View style={styles.card}>
        <Text style={styles.sectionTitle}>Transaction Details</Text>
        <DetailRow label="Type" value={typeLabel} />
        <DetailRow
          label="Amount"
          value={`${transaction.amount} ${transaction.asset}`}
        />
        <DetailRow
          label="Circle"
          value={transaction.circle.name}
          secondary={transaction.circle.id}
          onPressValue={
            onPressCircle ? () => onPressCircle(transaction.circle.id) : undefined
          }
        />
        <DetailRow
          label="Sender"
          value={sender.label}
          secondary={sender.secondary}
          muted={sender.isRedacted || sender.isOmitted}
        />
        <DetailRow
          label="Recipient"
          value={recipient.label}
          secondary={recipient.secondary}
          muted={recipient.isRedacted || recipient.isOmitted}
        />
        <DetailRow label="Timestamp" value={formattedTimestamp} />
        {transaction.memo ? (
          <DetailRow label="Memo" value={transaction.memo} />
        ) : null}
        {transaction.fee ? (
          <DetailRow
            label="Network Fee"
            value={`${transaction.fee}${transaction.feeAsset ? ` ${transaction.feeAsset}` : ""}`}
          />
        ) : null}
        <DetailRow
          label="Network"
          value={getNetworkLabel(transaction.network)}
        />
      </View>

      {/* Blockchain Details */}
      <View style={styles.card}>
        <Text style={styles.sectionTitle}>Blockchain Confirmation</Text>
        <DetailRow
          label="Transaction Hash"
          value={truncateTxHash(transaction.txHash)}
          mono={hasTxHash}
          muted={!hasTxHash}
          action={
            hasTxHash && onCopyHash ? (
              <TouchableOpacity
                onPress={() => onCopyHash(transaction.txHash!.trim())}
                style={styles.copyBtn}
                accessibilityRole="button"
                accessibilityLabel="Copy transaction hash"
                testID="copy-tx-hash-button"
              >
                <Ionicons name="copy-outline" size={16} color={COLORS.primary} />
              </TouchableOpacity>
            ) : undefined
          }
        />

        {explorerUrl ? (
          <View style={styles.explorerActions}>
            <TouchableOpacity
              style={styles.explorerBtn}
              onPress={() => handleOpenUrl(explorerUrl)}
              accessibilityRole="link"
              accessibilityLabel="View on Stellar Explorer"
              testID="stellar-explorer-link"
            >
              <Ionicons
                name="open-outline"
                size={16}
                color={COLORS.primary}
                style={styles.btnIcon}
              />
              <Text style={styles.explorerBtnText}>
                View on Stellar Explorer
              </Text>
            </TouchableOpacity>
            {horizonUrl ? (
              <TouchableOpacity
                style={styles.horizonBtn}
                onPress={() => handleOpenUrl(horizonUrl)}
                accessibilityRole="link"
                accessibilityLabel="Inspect on Horizon"
              >
                <Text style={styles.horizonBtnText}>Horizon API</Text>
              </TouchableOpacity>
            ) : null}
          </View>
        ) : (
          <Text style={styles.explorerUnavailableText}>
            {hasTxHash
              ? "Explorer link will be available once the transaction is confirmed on-chain."
              : "No blockchain transaction hash has been issued yet."}
          </Text>
        )}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scrollContent: {
    paddingHorizontal: 20,
    paddingBottom: Platform.OS === "ios" ? 40 : 24,
    gap: 16,
  },
  heroCard: {
    backgroundColor: "#FAFAFA",
    borderRadius: 24,
    padding: 24,
    alignItems: "center",
    borderWidth: 1,
    borderColor: "#EFEFEF",
  },
  typeIconCircle: {
    width: 60,
    height: 60,
    borderRadius: 30,
    justifyContent: "center",
    alignItems: "center",
    marginBottom: 12,
  },
  typePill: {
    paddingHorizontal: 12,
    paddingVertical: 4,
    borderRadius: 100,
    backgroundColor: COLORS.white,
    borderWidth: 1,
    borderColor: "#E5E7EB",
    marginBottom: 8,
  },
  typePillText: {
    fontSize: 12,
    fontFamily: "Outfit_600SemiBold",
    textTransform: "uppercase",
    letterSpacing: 0.4,
  },
  amountHero: {
    fontSize: 30,
    fontFamily: "Outfit_700Bold",
    marginBottom: 4,
  },
  fiatHero: {
    fontSize: 15,
    fontFamily: "Outfit_400Regular",
    color: "#6B7280",
    marginBottom: 6,
  },
  timestampHero: {
    fontSize: 13,
    fontFamily: "Outfit_400Regular",
    color: "#6B7280",
  },
  failureCard: {
    backgroundColor: "#FEF2F2",
    borderRadius: 18,
    padding: 16,
    borderWidth: 1,
    borderColor: "#FECACA",
    gap: 8,
  },
  failureHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  failureTitle: {
    fontSize: 15,
    fontFamily: "Outfit_700Bold",
    color: "#991B1B",
  },
  failureReason: {
    fontSize: 14,
    fontFamily: "Outfit_400Regular",
    color: "#7F1D1D",
    lineHeight: 20,
  },
  failureCode: {
    fontSize: 12,
    fontFamily: "Outfit_500Medium",
    color: "#B91C1C",
  },
  retryErrorText: {
    fontSize: 12,
    fontFamily: "Outfit_500Medium",
    color: "#DC2626",
  },
  retryBtn: {
    marginTop: 4,
    backgroundColor: "#DC2626",
    borderRadius: 100,
    paddingVertical: 11,
    paddingHorizontal: 18,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    alignSelf: "flex-start",
  },
  retryBtnDisabled: {
    opacity: 0.7,
  },
  retryBtnText: {
    fontSize: 14,
    fontFamily: "Outfit_600SemiBold",
    color: COLORS.white,
  },
  btnIcon: {
    marginRight: 6,
  },
  card: {
    backgroundColor: COLORS.white,
    borderRadius: 20,
    padding: 18,
    borderWidth: 1,
    borderColor: "#EFEFEF",
    gap: 6,
  },
  sectionTitle: {
    fontSize: 12,
    fontFamily: "Outfit_600SemiBold",
    color: "#6B7280",
    marginBottom: 8,
    textTransform: "uppercase",
    letterSpacing: 0.6,
  },
  statusGrid: {
    gap: 12,
  },
  statusItem: {
    gap: 6,
  },
  statusHeading: {
    fontSize: 13,
    fontFamily: "Outfit_600SemiBold",
    color: COLORS.darkGray,
  },
  statusBadge: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 100,
    gap: 5,
  },
  statusBadgeText: {
    fontSize: 13,
    fontFamily: "Outfit_600SemiBold",
  },
  statusDescription: {
    fontSize: 12,
    fontFamily: "Outfit_400Regular",
    color: "#6B7280",
    lineHeight: 18,
  },
  statusDivider: {
    height: 1,
    backgroundColor: "#F3F4F6",
  },
  detailRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: "#F5F5F5",
  },
  detailLabel: {
    fontSize: 14,
    fontFamily: "Outfit_400Regular",
    color: "#6B7280",
    flex: 1,
  },
  detailRight: {
    flex: 1.8,
    flexDirection: "row",
    justifyContent: "flex-end",
    alignItems: "center",
    gap: 8,
  },
  detailLinkTouch: {
    flexShrink: 1,
  },
  detailValueStack: {
    alignItems: "flex-end",
    flexShrink: 1,
  },
  detailValue: {
    fontSize: 14,
    fontFamily: "Outfit_600SemiBold",
    color: COLORS.black,
    textAlign: "right",
  },
  detailValueMono: {
    fontSize: 12,
    fontFamily: "Outfit_500Medium",
  },
  detailValueMuted: {
    color: "#9CA3AF",
    fontFamily: "Outfit_400Regular",
    fontStyle: "italic",
  },
  detailValueLink: {
    color: COLORS.primary,
    textDecorationLine: "underline",
  },
  detailSecondary: {
    fontSize: 12,
    fontFamily: "Outfit_400Regular",
    color: "#6B7280",
    marginTop: 2,
    textAlign: "right",
  },
  copyBtn: {
    padding: 4,
  },
  explorerActions: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 10,
    marginTop: 10,
  },
  explorerBtn: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: 100,
    borderWidth: 1.5,
    borderColor: COLORS.primary,
  },
  explorerBtnText: {
    fontSize: 13,
    fontFamily: "Outfit_600SemiBold",
    color: COLORS.primary,
  },
  horizonBtn: {
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 100,
    backgroundColor: "#F3F4F6",
  },
  horizonBtnText: {
    fontSize: 13,
    fontFamily: "Outfit_500Medium",
    color: COLORS.darkGray,
  },
  explorerUnavailableText: {
    fontSize: 12,
    fontFamily: "Outfit_400Regular",
    color: "#6B7280",
    marginTop: 8,
    lineHeight: 18,
  },
});
