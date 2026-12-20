/** Split Payment Receipt (#1306) */
import React from "react";
import {
  Alert,
  RefreshControl,
  ScrollView,
  Share,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useLocalSearchParams } from "expo-router";
import { COLORS } from "../../src/constants/colors";
import { useSplitRecords } from "../../src/hooks/useSplitRecords";
import { formatStroops } from "../../src/utils/splitSettlement";
import {
  buildReceiptText,
  completionDate,
  participantLabel,
} from "../../src/utils/splitReceipt";
import {
  recordStyles as styles,
  Row,
  TransactionRecord,
} from "../../src/components/SplitRecordViews";

export default function SplitReceiptScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data, loading, error, reload } = useSplitRecords(id);

  async function share() {
    if (!data) return;
    try {
      await Share.share({
        title: `Receipt: ${data.split.title}`,
        message: buildReceiptText(data.split, data.settlement),
      });
    } catch {
      Alert.alert(
        "Could not share",
        "The receipt could not be shared. Please try again."
      );
    }
  }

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
        <Text style={styles.title}>Receipt</Text>
        {!!error && <Text style={styles.error}>{error}</Text>}
        {data && !data.settlement.complete && (
          <Text style={styles.warn}>
            A receipt is available once the split is complete and its payments
            are verified.
          </Text>
        )}
        {data &&
          data.settlement.complete &&
          (() => {
            const { split, settlement } = data;
            const fmt = (v: bigint) => formatStroops(v, split.asset);
            const date = completionDate(split, settlement);
            return (
              <>
                <View style={styles.card}>
                  <Row label="Expense" value={split.title} />
                  <Row
                    label="Creator"
                    value={split.creator_username || split.creator_address}
                  />
                  <Row label="Total" value={fmt(settlement.total)} />
                  <Row label="Amount paid" value={fmt(settlement.paid)} />
                  <Row
                    label="Completed"
                    value={
                      date
                        ? new Date(date).toLocaleDateString()
                        : "Date unavailable"
                    }
                  />
                </View>
                {settlement.rows.map((row, i) => (
                  <View key={row.participant.address} style={styles.card}>
                    <Text style={styles.name}>
                      {participantLabel(split, row, i)}
                    </Text>
                    {row.visible ? (
                      <>
                        <Row label="Allocated" value={fmt(row.assigned)} />
                        <Row label="Paid" value={fmt(row.paid)} />
                        {row.records.map((r) => (
                          <TransactionRecord key={r.id} record={r} />
                        ))}
                      </>
                    ) : (
                      <Text style={styles.sub}>Amounts are private.</Text>
                    )}
                  </View>
                ))}
                <TouchableOpacity style={styles.button} onPress={share}>
                  <Text style={styles.buttonText}>Share or export receipt</Text>
                </TouchableOpacity>
              </>
            );
          })()}
      </ScrollView>
    </SafeAreaView>
  );
}
