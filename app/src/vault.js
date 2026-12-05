import { createContext, useContext } from "react";
export const VaultContext = createContext(null);
/** Views below the shell always have an open vault. */
export function useVault() {
    const ctx = useContext(VaultContext);
    if (!ctx)
        throw new Error("useVault outside of an open vault");
    return ctx;
}
