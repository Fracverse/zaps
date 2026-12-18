import React, { useState } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  Modal,
  StyleSheet,
  ActivityIndicator,
} from 'react-native';
import { useBiometric } from '../hooks/useBiometric';

interface PaymentConfirmProps {
  amount: string;
  recipient: string;
  onConfirm: () => Promise<void>;
  onCancel: () => void;
  visible: boolean;
}

import React from 'react';
import './ExpenseProgress.css';

export interface ExpenseProgressProps {
  /** Amount paid so far, in the same unit as `total` (use minor units or a consistent decimal). */
  paid: number;
  /** Total amount of the shared expense. */
  total: number;
  /** Optional currency/asset label, e.g. "USDC" or "XLM". */
  unit?: string;
  /** Optional per-participant breakdown; shown as segments when provided. */
  contributions?: { id: string; label: string; amount: number }[];
}

const clamp = (n: number, min: number, max: number) => Math.min(Math.max(n, min), max);

export function ExpenseProgress({ paid, total, unit = '', contributions }: ExpenseProgressProps) {
  const safeTotal = total > 0 ? total : 0;
  const safePaid = clamp(paid, 0, safeTotal || Infinity);
  const percent = safeTotal === 0 ? 0 : Math.round((safePaid / safeTotal) * 100);
  const remaining = Math.max(safeTotal - safePaid, 0);
  const isComplete = safeTotal > 0 && safePaid >= safeTotal;

  return (
    <div className="expense-progress">
      <div className="expense-progress__header">
        <span className="expense-progress__percent">{percent}% paid</span>
        <span className="expense-progress__status">
          {isComplete ? 'Fully paid' : `${remaining} ${unit} remaining`}
        </span>
      </div>

      <div
        className={`expense-progress__track${isComplete ? ' is-complete' : ''}`}
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        aria-label={`Expense ${percent}% paid`}
      >
        {contributions && safeTotal > 0 ? (
          contributions.map((c, i) => (
            <div
              key={c.id}
              className={`expense-progress__segment seg-${i % 5}`}
              style={{ width: `${clamp((c.amount / safeTotal) * 100, 0, 100)}%` }}
              title={`${c.label}: ${c.amount} ${unit}`}
            />
          ))
        ) : (
          <div className="expense-progress__fill" style={{ width: `${percent}%` }} />
        )}
      </div>

      <div className="expense-progress__footer">
        {safePaid} / {safeTotal} {unit}
      </div>
    </div>
  );
}

export default ExpenseProgress;

export default function PaymentConfirm({
  amount,
  recipient,
  onConfirm,
  onCancel,
  visible,
}: PaymentConfirmProps) {
  const biometric = useBiometric();
  const [isProcessing, setIsProcessing] = useState(false);

  const handleConfirm = async () => {
    if (!biometric.enabled) {
      // No biometric required — confirm directly
      await executePayment();
      return;
    }

    // Prompt for biometric auth
    const success = await biometric.authenticate('paymentConfirm');
    
    if (success) {
      await executePayment();
    }
  };

  const executePayment = async () => {
    setIsProcessing(true);
    try {
      await onConfirm();
    } finally {
      setIsProcessing(false);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="slide">
      <View style={styles.overlay}>
        <View style={styles.content}>
          <Text style={styles.title}>Confirm Payment</Text>
          
          <View style={styles.detailRow}>
            <Text style={styles.detailLabel}>Amount</Text>
            <Text style={styles.detailValue}>{amount}</Text>
          </View>
          
          <View style={styles.detailRow}>
            <Text style={styles.detailLabel}>To</Text>
            <Text style={styles.detailValue}>{recipient}</Text>
          </View>

          {isProcessing ? (
            <ActivityIndicator size="large" color="#6366f1" style={styles.spinner} />
          ) : (
            <View style={styles.buttonRow}>
              <TouchableOpacity style={styles.cancelButton} onPress={onCancel}>
                <Text style={styles.cancelText}>Cancel</Text>
              </TouchableOpacity>
              
              <TouchableOpacity style={styles.confirmButton} onPress={handleConfirm}>
                <Text style={styles.confirmText}>
                  {biometric.enabled ? 'Authenticate & Pay' : 'Confirm Payment'}
                </Text>
              </TouchableOpacity>
            </View>
          )}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'flex-end',
  },
  content: {
    backgroundColor: '#fff',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 24,
  },
  title: {
    fontSize: 20,
    fontWeight: '700',
    color: '#111827',
    marginBottom: 20,
  },
  detailRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#f3f4f6',
  },
  detailLabel: {
    fontSize: 14,
    color: '#6b7280',
  },
  detailValue: {
    fontSize: 14,
    fontWeight: '600',
    color: '#111827',
  },
  buttonRow: {
    flexDirection: 'row',
    gap: 12,
    marginTop: 24,
  },
  cancelButton: {
    flex: 1,
    padding: 16,
    borderRadius: 12,
    backgroundColor: '#f3f4f6',
    alignItems: 'center',
  },
  cancelText: {
    color: '#374151',
    fontWeight: '600',
  },
  confirmButton: {
    flex: 2,
    padding: 16,
    borderRadius: 12,
    backgroundColor: '#6366f1',
    alignItems: 'center',
  },
  confirmText: {
    color: '#fff',
    fontWeight: '600',
  },
  spinner: {
    marginVertical: 24,
  },
});
