import { useCallback, useEffect, useState } from "react";
import {
  fetchSplitById,
  fetchSplitPayments,
  type SplitPayment,
} from "../services/splitService";
import { computeSettlement, type Settlement } from "../utils/splitSettlement";

/** Loads a split with its payment records and derives the settlement. */
export function useSplitRecords(id: string | undefined) {
  const [data, setData] = useState<{
    split: SplitPayment;
    settlement: Settlement;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    if (!id) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError("");
    try {
      const [split, records] = await Promise.all([
        fetchSplitById(id),
        fetchSplitPayments(id),
      ]);
      setData({ split, settlement: computeSettlement(split, records) });
    } catch (e) {
      setData(null);
      setError(
        e instanceof Error && /HTTP 40[13]/.test(e.message)
          ? "You don't have access to this split payment."
          : "Could not load payment records. Pull down to retry."
      );
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  return { data, loading, error, reload: load };
}
