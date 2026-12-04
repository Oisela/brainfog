import type { ReactNode } from "react";

// A test vault (vault.json `test: true`, written by `lern testvault`) must never be taken for the
// real one: a stripe above every view says so. Real vaults get the children unchanged.
export function TestvaultRahmen({ test, children }: { test?: boolean; children: ReactNode }) {
  if (!test) return <>{children}</>;
  return (
    <div className="testvault-rahmen">
      <div className="testvault-streifen" role="note">
        Test-Vault – hier wird nichts Echtes gespeichert
      </div>
      {children}
    </div>
  );
}
