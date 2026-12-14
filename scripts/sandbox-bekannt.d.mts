// Types for sandbox-bekannt.mjs, so the app's tsc accepts the import in
// app/src/applet/sandboxBekannt.test.ts (the app does not compile plain JS).
export const OK: 0;
export const BEKANNT: 10;
export const FEHLER: 1;
export const PRAEFIX_RAHMEN: string;
export const PRAEFIX_TAFEL: string;
export const PRAEFIX_KACHEL: string;
export const PRAEFIX_VERSCHACHTELT: string;
export const PRAEFIX_VERSCHACHTELT_TAFEL: string;
export const PRAEFIX_VERSCHACHTELT_KACHEL: string;
export const PRAEFIX_EINBRUCH: string;
export const TRENNER: string;

export type Liste = Record<
  string,
  { einbruch?: string[]; erreichbar?: string[] } | null | undefined
>;

export function urteil(n: unknown, plattform: string, liste: Liste): [number, string];
