import type { ChronikEintrag } from "../../../typen/ChronikEintrag";

// What the core lists as facts, in words. Kept apart from the component so it is testable alone.

function anzahl(n: number, eins: string, viele: string): string {
  return n === 1 ? eins : `${n} ${viele}`;
}

function bruecke(e: ChronikEintrag): string {
  const was = e.aktion === "neu" ? "neu" : e.aktion === "geantwortet" ? "beantwortet" : "erneuert";
  const wer = e.wer ? ` (${e.wer})` : "";
  return `Über die Brücke ${e.anzahl === 1 ? "" : `${e.anzahl} `}${was}${wer}`;
}

/** The sentence of an entry; the title stands beside it. */
export function chronikSatz(e: ChronikEintrag): string {
  switch (e.art) {
    case "lektion":
      return "Lektion gelernt";
    case "aufgabe":
      return "Aufgabe gerechnet";
    case "tutor":
      return "Mit dem Tutor gelernt";
    case "karten":
      return `${anzahl(e.anzahl, "Eine Karte", "Karten")} wiederholt`;
    case "probe":
      return e.aktion === "abgegeben" ? "Probeprüfung abgegeben" : "Probeprüfung begonnen";
    case "notiz":
      return "Neue Notiz";
    case "bruecke":
      return bruecke(e);
    case "bestaetigt":
      return "Vorschlag bestätigt";
  }
}

/** `2026-10-31T18:04:11+01:00` → `2026-10-31`: the day as the device that wrote it saw it. */
export function tagVonZeit(iso: string): string {
  return iso.slice(0, 10);
}

export function uhrzeit(iso: string): string {
  return iso.slice(11, 16);
}

function tagIso(d: Date): string {
  const z = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`;
}

/** The heading of a day. */
export function tagTitel(tag: string, jetzt: Date): string {
  const gestern = new Date(jetzt);
  gestern.setDate(gestern.getDate() - 1);
  if (tag === tagIso(jetzt)) return "Heute";
  if (tag === tagIso(gestern)) return "Gestern";
  const [j, m, t] = tag.split("-").map(Number);
  return `${t}. ${m}. ${j}`;
}

/** Keeps the order: the list comes newest first, so do the days. */
export function nachTagen(liste: readonly ChronikEintrag[]): { tag: string; eintraege: ChronikEintrag[] }[] {
  const tage: { tag: string; eintraege: ChronikEintrag[] }[] = [];
  for (const e of liste) {
    const tag = tagVonZeit(e.t);
    const letzter = tage[tage.length - 1];
    if (letzter?.tag === tag) letzter.eintraege.push(e);
    else tage.push({ tag, eintraege: [e] });
  }
  return tage;
}
