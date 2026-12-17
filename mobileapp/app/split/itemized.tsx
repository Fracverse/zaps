import React, { useMemo, useState } from "react";
import { ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Stack, useLocalSearchParams } from "expo-router";
import { COLORS } from "../../src/constants/colors";
import { Button } from "../../src/components/Button";
import { formatCurrency } from "../../src/utils/formatting";
import { BillItem, itemSubtotalCents, splitBill } from "../../src/utils/billSplit";

let nextId = 0;
const newId = () => `${Date.now()}-${nextId++}`;
const parseAmount = (v: string) => (v.trim() === "" ? NaN : Number(v.replace(",", ".")));
const money = (cents: number) => formatCurrency(cents / 100);

export default function ItemizedSplitScreen() {
  const { participants: param } = useLocalSearchParams<{ participants?: string }>();
  const [people, setPeople] = useState<string[]>(() =>
    (param ?? "").split(",").map((p) => p.trim()).filter(Boolean),
  );
  const [newPerson, setNewPerson] = useState("");
  const [items, setItems] = useState<BillItem[]>([]);
  const [adjustment, setAdjustment] = useState("");

  const adjustmentCents = Math.round((parseAmount(adjustment) || 0) * 100);
  const result = useMemo(() => splitBill(items, people, adjustmentCents), [items, people, adjustmentCents]);

  const addPerson = () => {
    const name = newPerson.trim();
    if (name && !people.includes(name)) setPeople([...people, name]);
    setNewPerson("");
  };
  const removePerson = (name: string) => {
    setPeople(people.filter((p) => p !== name));
    setItems(items.map((i) => ({ ...i, participantIds: i.participantIds.filter((p) => p !== name) })));
  };
  const updateItem = (id: string, patch: Partial<BillItem>) =>
    setItems(items.map((i) => (i.id === id ? { ...i, ...patch } : i)));
  const toggleOwner = (item: BillItem, name: string) =>
    updateItem(item.id, {
      participantIds: item.participantIds.includes(name)
        ? item.participantIds.filter((p) => p !== name)
        : [...item.participantIds, name],
    });

  return (
    <SafeAreaView style={styles.safe}>
      <Stack.Screen options={{ title: "Split by item" }} />
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Text style={styles.heading}>Participants</Text>
        <View style={styles.row}>
          <TextInput style={[styles.input, styles.flex]} placeholder="Add a participant" value={newPerson}
            onChangeText={setNewPerson} onSubmitEditing={addPerson} accessibilityLabel="Participant name" />
          <Button title="Add" onPress={addPerson} disabled={!newPerson.trim()} />
        </View>
        <View style={styles.chips}>
          {people.map((p) => (
            <TouchableOpacity key={p} style={styles.chip} onPress={() => removePerson(p)}
              accessibilityLabel={`Remove ${p}`}>
              <Text>{p} x</Text>
            </TouchableOpacity>
          ))}
        </View>

        <Text style={styles.heading}>Items</Text>
        {items.map((item) => (
          <View key={item.id} style={styles.card}>
            <TextInput style={styles.input} placeholder="Item name" value={item.name}
              onChangeText={(name) => updateItem(item.id, { name })} accessibilityLabel="Item name" />
            <View style={styles.row}>
              <TextInput style={[styles.input, styles.flex]} placeholder="Qty" keyboardType="number-pad"
                defaultValue={String(item.quantity)} accessibilityLabel="Quantity"
                onChangeText={(v) => updateItem(item.id, { quantity: parseAmount(v) })} />
              <TextInput style={[styles.input, styles.flex]} placeholder="Unit price" keyboardType="decimal-pad"
                accessibilityLabel="Unit price"
                onChangeText={(v) => updateItem(item.id, { unitPrice: parseAmount(v) })} />
            </View>
            <View style={styles.chips}>
              {people.map((p) => {
                const on = item.participantIds.includes(p);
                return (
                  <TouchableOpacity key={p} style={[styles.chip, on && styles.chipOn]} onPress={() => toggleOwner(item, p)}
                    accessibilityRole="checkbox" accessibilityState={{ checked: on }}>
                    <Text style={on ? styles.chipOnText : undefined}>{p}</Text>
                  </TouchableOpacity>
                );
              })}
            </View>
            <View style={styles.row}>
              <Text style={styles.flex}>Subtotal {money(itemSubtotalCents(item))}</Text>
              <Button title="Remove" variant="ghost" onPress={() => setItems(items.filter((i) => i.id !== item.id))} />
            </View>
          </View>
        ))}
        <Button title="Add item" variant="outline"
          onPress={() => setItems([...items, { id: newId(), name: "", quantity: 1, unitPrice: NaN, participantIds: [...people] }])} />

        <Text style={styles.heading}>Adjustments (tax, tip, fees)</Text>
        <TextInput style={styles.input} placeholder="0.00" keyboardType="numbers-and-punctuation" value={adjustment}
          onChangeText={setAdjustment} accessibilityLabel="Adjustment amount" />

        <Text style={styles.heading}>Summary</Text>
        {people.map((p) => (
          <View key={p} style={styles.row}>
            <Text style={styles.flex}>{p}</Text>
            <Text>{money(result.shares[p] ?? 0)}</Text>
          </View>
        ))}
        {result.unassignedCents > 0 && (
          <Text style={styles.warning}>{money(result.unassignedCents)} of items is not assigned to anyone.</Text>
        )}
        <View style={styles.row}>
          <Text style={[styles.flex, styles.total]}>Bill total</Text>
          <Text style={styles.total}>{money(result.billTotalCents)}</Text>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: COLORS.white },
  content: { padding: 16, gap: 12 },
  heading: { fontSize: 16, fontWeight: "600", color: COLORS.primary, marginTop: 8 },
  row: { flexDirection: "row", alignItems: "center", gap: 8 },
  flex: { flex: 1 },
  input: { borderWidth: 1, borderColor: "#DDD", borderRadius: 8, padding: 10, color: COLORS.darkGray },
  card: { borderWidth: 1, borderColor: "#EEE", borderRadius: 12, padding: 12, gap: 8 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  chip: { borderWidth: 1, borderColor: COLORS.primary, borderRadius: 16, paddingHorizontal: 10, paddingVertical: 4 },
  chipOn: { backgroundColor: COLORS.primary },
  chipOnText: { color: COLORS.white },
  warning: { color: "#B54708" },
  total: { fontWeight: "700", fontSize: 16 },
});
