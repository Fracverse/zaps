/** Split Payment Settlement Summary (#1307) */
import React from "react";
import {
  RefreshControl,
  ScrollView,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useLocalSearchParams, useRouter } from "expo-router";
import { COLORS } from "../../src/constants/colors";
import { useSplitRecords } from "../../src/hooks/useSplitRecords";
import { formatStroops } from "../../src/utils/splitSettlement";
import { participantLabel } from "../../src/utils/splitReceipt";
import {
  recordStyles as styles,
  Row,
  TransactionRecord,
} from "../../src/components/SplitRecordViews";

const STATE_LABEL = {
  paid: "Fully paid",
  partial: "Partially paid",
  unpaid: "Unpaid",
  overpaid: "Overpaid",
};

export default function SplitSettlementScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { data, loading, error, reload } = useSplitRecords(id);

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView
        contentContainerStyle={styles.scroll}
        refreshControl={
          <RefreshControl
            refreshing={loading}
            onRefresh={reload}
            tintColor={COLORS.primary}
          />
        }
      >
        <Text style={styles.title}>Settlement summary</Text>
        {!!error && <Text style={styles.error}>{error}</Text>}
        {data &&
          (() => {
            const { split, settlement } = data;
            const fmt = (v: bigint) => formatStroops(v, split.asset);
            return (
              <>
                <Text style={styles.sub}>{split.title}</Text>
                <Text
                  style={settlement.complete ? styles.success : styles.warn}
                >
                  {settlement.complete
                    ? "✓ Settlement complete"
                    : split.status === "cancelled"
                      ? "Split cancelled"
                      : "Settlement in progress"}
                </Text>
                {!settlement.reconciled && (
                  <Text style={styles.error}>
                    Verified transactions do not match the recorded balances.
                    Pull to refresh.
                  </Text>
                )}
                <View style={styles.card}>
                  <Row label="Total" value={fmt(settlement.total)} />
                  <Row label="Paid" value={fmt(settlement.paid)} />
                  <Row label="Remaining" value={fmt(settlement.outstanding)} />
                  {split.is_creator && (
                    <Row label="Overpaid" value={fmt(settlement.overpaid)} />
                  )}
                </View>
                {settlement.rows.map((row, i) => (
                  <View key={row.participant.address} style={styles.card}>
                    <Row
                      label={participantLabel(split, row, i)}
                      value={row.visible ? STATE_LABEL[row.state] : "Private"}
                    />
                    {row.visible && (
                      <>
                        <Row label="Allocated" value={fmt(row.assigned)} />
                        <Row label="Paid" value={fmt(row.paid)} />
                        <Row label="Outstanding" value={fmt(row.outstanding)} />
                        {row.state === "overpaid" && (
                          <Row label="Overpayment" value={fmt(row.overpaid)} />
                        )}
                        {row.records.map((r) => (
                          <TransactionRecord key={r.id} record={r} />
                        ))}
                      </>
                    )}
                  </View>
                ))}
                {settlement.complete && (
                  <TouchableOpacity
                    style={styles.button}
                    onPress={() =>
                      router.push({
                        pathname: "/splits/receipt",
                        params: { id: split.id },
                      })
                    }
                  >
                    <Text style={styles.buttonText}>View receipt</Text>
                  </TouchableOpacity>
                )}
              </>
            );
          })()}
      </ScrollView>
    </SafeAreaView>
  );
}
