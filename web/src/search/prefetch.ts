/**
 * Idle-time prefetch of the semantic search model.
 *
 * Once the sky has been up for a few seconds and the browser is idle, the
 * model starts loading in the background, so a typed query can be ranked by
 * meaning without a visible wait. It is skipped when the visitor asked to save
 * data or the connection is slow (the model is ~110 MB); search then loads it
 * on first focus. Browsers without the Network Information API count as fast.
 */
import { useEffect } from "react";
import type { BundleClient } from "../bundle/loader";
import { SETTINGS } from "../settings";
import { loadSemantic } from "./semantic";

/** The parts of navigator.connection the policy reads. */
export interface ConnectionInfo {
  saveData?: boolean;
  effectiveType?: string;
}

export function prefetchAllowed(connection: ConnectionInfo | undefined, slow: readonly string[]): boolean {
  if (!connection) return true;
  if (connection.saveData) return false;
  return !(connection.effectiveType !== undefined && slow.includes(connection.effectiveType));
}

/** Schedule the prefetch for this client once the bundle is in. */
export function usePrefetchSemantic(client: BundleClient | null): void {
  useEffect(() => {
    const { enabled, idleDelayMs, idleTimeoutMs, slowConnections } = SETTINGS.search.prefetch;
    if (!client || !enabled) return;
    const connection = (navigator as Navigator & { connection?: ConnectionInfo }).connection;
    if (!prefetchAllowed(connection, slowConnections)) return;
    let idle = 0;
    const go = () => void loadSemantic(client).catch(() => undefined);
    const timer = setTimeout(() => {
      if (typeof requestIdleCallback === "function") idle = requestIdleCallback(go, { timeout: idleTimeoutMs });
      else go();
    }, idleDelayMs);
    return () => {
      clearTimeout(timer);
      if (idle && typeof cancelIdleCallback === "function") cancelIdleCallback(idle);
    };
  }, [client]);
}
