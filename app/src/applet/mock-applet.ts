import { Bruecke, type Ziel } from "./bruecke";
import { PROTOKOLL, type Meta } from "./protokoll";

export interface MockOptionen {
  /** Never answers anything. */
  stumm?: boolean;
  /** Report this instead of the real `bereit` fields. */
  bereit?: Partial<{ key: string; version: number; parameter: string[]; presets: string[]; messgroessen: string[] }>;
  /** Presets that are not applied (no `wert` answer). */
  ignoriertePresets?: string[];
  /** Messwerte as a function of the current parameters; default: first parameter. */
  messwert?: (name: string, parameter: Record<string, number>) => number;
}

/**
 * Stand-in for the applet side of the protocol, written from the spec, not from the kit:
 * the host classes are tested against it without any iframe. The "window" is a `Ziel`
 * that routes `postMessage` to the fake applet, whose answers go back through `annehmen`.
 */
export function baueMock(meta: Meta, optionen: MockOptionen = {}) {
  const parameter: Record<string, number> = {};
  for (const [n, p] of Object.entries(meta.parameter)) parameter[n] = p.standard;
  let nr: number | undefined;
  const empfangen: Record<string, unknown>[] = [];
  const antworten: Record<string, unknown>[] = [];

  const ziel: Ziel = {
    postMessage(nachricht) {
      const n = nachricht as Record<string, unknown>;
      empfangen.push(n);
      if (optionen.stumm || n.protokoll !== PROTOKOLL) return;
      queueMicrotask(() => verarbeite(n));
    },
  };
  const bruecke = new Bruecke(ziel);

  function sende(daten: Record<string, unknown>) {
    antworten.push(daten);
    bruecke.annehmen(ziel, { protokoll: PROTOKOLL, ...daten });
  }
  function sendeWerte() {
    for (const name of Object.keys(meta.messgroessen)) {
      const wert = optionen.messwert ? optionen.messwert(name, parameter) : Object.values(parameter)[0];
      sende(nr === undefined ? { typ: "wert", name, wert } : { typ: "wert", name, wert, nr });
    }
  }
  function verarbeite(n: Record<string, unknown>) {
    if (n.typ === "init") {
      sende({
        typ: "bereit",
        key: meta.key,
        version: meta.version,
        parameter: Object.keys(meta.parameter),
        presets: Object.keys(meta.presets),
        messgroessen: Object.keys(meta.messgroessen),
        ...optionen.bereit,
      });
      sendeWerte();
    } else if (n.typ === "preset" || n.typ === "szene") {
      const name = (n.typ === "preset" ? n.name : n.preset) as string | undefined;
      if (name !== undefined && optionen.ignoriertePresets?.includes(name)) return;
      if (name !== undefined) Object.assign(parameter, meta.presets[name]?.parameter);
      nr = n.nr as number;
      sendeWerte();
    }
  }
  return { bruecke, ziel, empfangen, antworten, sende, parameter };
}
