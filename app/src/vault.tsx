import { createContext, useContext } from "react";
import type { VaultSummary } from "./api";

export interface VaultKontext {
  vault: VaultSummary;
  wechsle: () => void;
  /** Last failed open; the previous vault stays open in that case. */
  fehler: string | null;
  setVault?: (vault: VaultSummary) => void;
}

export const VaultContext = createContext<VaultKontext | null>(null);

/** Views below the shell always have an open vault. */
export function useVault(): VaultKontext {
  const ctx = useContext(VaultContext);
  if (!ctx) throw new Error("useVault outside of an open vault");
  return ctx;
}
