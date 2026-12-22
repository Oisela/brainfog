/** Words in a streamed text so far: runs of non-space characters. */
export function zaehleWoerter(text: string): number {
  const t = text.trim();
  return t ? t.split(/\s+/).length : 0;
}

/** What the tutor does while a tool call runs, by its name (SH-Folge: not just „schreibt“). */
const TAETIGKEIT: Record<string, string> = {
  suche: "sucht im Skriptum",
  datei_lesen: "liest im Skriptum",
  datei_finden: "sucht eine Datei",
  datei_bearbeiten: "bearbeitet die Datei",
  datei_oeffnen: "öffnet die Datei",
  lies: "liest nach",
  zeige_pdf: "öffnet das Skriptum",
  zeige_tafel: "baut eine Tafel",
  zeige_lektion: "öffnet die Lektion",
  zeige_applet: "öffnet ein Applet",
  brett_lege: "legt Kacheln aufs Brett",
  brett_block: "baut Schritte aufs Brett",
  brett_lesen: "schaut aufs Brett",
  frage_stellen: "stellt eine Frage",
  schritt_vorrechnen: "rechnet den Schritt vor",
  loesung_zeigen: "schreibt die Lösung",
  loesungsblatt_schreiben: "schreibt die Lösung",
  hinweis_geben: "schreibt einen Hinweis",
  aufgabe_stellen: "stellt die Aufgabe",
  erklaer_bauen: "baut die Erklärung",
  kachel_bauen: "baut eine Kachel",
  lektion_starten: "bereitet die Lektion vor",
  uebung_starten: "bereitet die Übung vor",
  rechnen: "rechnet nach",
};

/** What the last tool call in a streamed answer says the tutor does now, `null` without one. */
export function taetigkeit(live: string | null | undefined): string | null {
  const text = live ?? "";
  const letzte = [...text.matchAll(/^\*Werkzeug(?: schreibt)?: `([A-Za-z0-9_]+)`\*$/gm)].at(-1);
  // Text after the last call means the tool is done and the tutor writes the answer.
  if (!letzte || text.slice((letzte.index ?? 0) + letzte[0].length).trim()) return null;
  return TAETIGKEIT[letzte[1]] ?? null;
}

/**
 * The progress line while the tutor writes (SW1): the count grows with the stream, also where the
 * text itself is not shown (tool calls, building a board or a lesson). `null` before a word came.
 */
export function schreibtZeile(live: string | null | undefined, wer = ""): string | null {
  // The tool lines are no words of the answer.
  const text = (live ?? "").replace(/^\*Werkzeug(?: schreibt)?: `[A-Za-z0-9_]+`\*$/gm, "");
  const n = zaehleWoerter(text);
  const tun = taetigkeit(live);
  // A tool runs: say which one; its words count when there are any.
  if (!n && !tun) return null;
  const vor = wer ? `${wer} ` : "";
  return `${vor}${tun ?? "schreibt"} …${n ? ` ${n} ${n === 1 ? "Wort" : "Wörter"}` : ""}`;
}
