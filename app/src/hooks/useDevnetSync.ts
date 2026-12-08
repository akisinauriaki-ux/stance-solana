import { useCallback, useEffect, useRef, useState } from "react";
import { fetchDevnetSnapshot } from "../lib/devnet";
import type { DevnetSnapshot } from "../types";

type SyncStatus = "idle" | "syncing";

export function useDevnetSync() {
  const [devnet, setDevnet] = useState<DevnetSnapshot | null>(null);
  const [syncStatus, setSyncStatus] = useState<SyncStatus>("idle");
  const syncSeqRef = useRef(0);
  const syncAbortRef = useRef<AbortController | null>(null);

  const syncDevnet = useCallback(async () => {
    syncAbortRef.current?.abort();
    const ctrl = new AbortController();
    syncAbortRef.current = ctrl;
    const seq = ++syncSeqRef.current;
    setSyncStatus("syncing");
    try {
      const snap = await fetchDevnetSnapshot(ctrl.signal);
      if (seq === syncSeqRef.current && !ctrl.signal.aborted) {
        setDevnet(snap);
      }
    } catch {
      // Ignored if aborted by a newer refresh or component unmount.
    } finally {
      if (seq === syncSeqRef.current) {
        setSyncStatus("idle");
      }
    }
  }, []);

  useEffect(() => {
    void syncDevnet();
    return () => {
      syncAbortRef.current?.abort();
    };
  }, [syncDevnet]);

  const liveSpotE6 = useCallback(
    (pair: "SOL-USD" | "BTC-USD", fallback: bigint) => {
      if (pair === "SOL-USD" && devnet?.solUsdE6) return devnet.solUsdE6;
      if (pair === "BTC-USD" && devnet?.btcUsdE6) return devnet.btcUsdE6;
      return fallback;
    },
    [devnet],
  );

  return {
    devnet,
    syncing: syncStatus === "syncing",
    syncDevnet,
    liveSpotE6,
  };
}
