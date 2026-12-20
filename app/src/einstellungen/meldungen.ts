import type {
  BackupNeu,
  BackupStatus,
  FeedbackEintrag,
  FeedbackStatus,
  LernzeitHeute,
  SyncErgebnis,
  SyncStand,
} from "./befehle";

// Pure texts of the settings pages: what the numbers from the core mean, in plain words.
// Kept apart from the components so they are testable without a webview.

/** Highest daily limit the core accepts (`lern_core::lernzeit::MAX_GRENZE_MIN`). */
export const GRENZE_MAX = 24 * 60;

/** "heute 35 von 60 min", without a limit "heute 35 min". */
export function lernzeitText(l: LernzeitHeute): string {
  if (l.grenze_min === null) return `heute ${l.minuten} min`;
  return `heute ${l.minuten} von ${l.grenze_min} min`;
}

/** Share of the limit for the quiet bar, 0..1; `null` without a limit. */
export function lernzeitAnteil(l: LernzeitHeute): number | null {
  if (l.grenze_min === null || l.grenze_min <= 0) return null;
  return Math.min(1, Math.max(0, l.minuten / l.grenze_min));
}

/** The field for the daily limit: empty means no limit, otherwise whole minutes 1 … 1440. */
export function grenzeAusEingabe(text: string): { minuten: number | null } | { fehler: string } {
  const t = text.trim();
  if (t === "") return { minuten: null };
  if (!/^\d+$/.test(t)) return { fehler: "Bitte ganze Minuten eingeben, zum Beispiel 60." };
  const n = Number(t);
  if (n < 1 || n > GRENZE_MAX) return { fehler: `Zwischen 1 und ${GRENZE_MAX} Minuten, leer für keine Grenze.` };
  return { minuten: n };
}

/** Local calendar day of a Date as ISO (`2026-10-30`). */
function tagIso(d: Date): string {
  const z = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`;
}

/**
 * When something happened, short: "heute 08:12", "gestern 21:03", "27. 10. 2026". Works on the
 * ISO text as written (local time of the device that wrote it), so no time zone shifts a day.
 */
export function zeitpunktText(iso: string, jetzt: Date): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/.exec(iso.trim());
  if (!m) return iso;
  const [, j, mo, t, h, mi] = m;
  const tag = `${j}-${mo}-${t}`;
  const gestern = new Date(jetzt);
  gestern.setDate(gestern.getDate() - 1);
  const uhr = h !== undefined ? ` ${h}:${mi}` : "";
  if (tag === tagIso(jetzt)) return `heute${uhr}`;
  if (tag === tagIso(gestern)) return `gestern${uhr}`;
  return `${Number(t)}. ${Number(mo)}. ${j}`;
}

/** Bytes as "830 KB" or "1,2 MB". */
export function groesseText(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1).replace(".", ",")} MB`;
}

function anzahl(n: number, eins: string, viele: string): string {
  return `${n} ${n === 1 ? eins : viele}`;
}

export interface Meldung {
  text: string;
  /** Something the learner should act on (old backup, conflicts). */
  warnung: boolean;
}

/** One line about the backups, plus what is missing in them. */
export function backupMeldungen(s: BackupStatus, jetzt: Date): Meldung[] {
  const zeilen: Meldung[] = [];
  if (!s.letztes) {
    zeilen.push({ text: "Noch kein Backup auf diesem Gerät.", warnung: true });
  } else {
    const wann = zeitpunktText(s.letztes.zeit ?? s.letztes.datum, jetzt);
    zeilen.push({
      text: `Letztes Backup: ${wann} (${groesseText(s.letztes.groesse)}), ${anzahl(s.anzahl, "Backup", "Backups")} insgesamt.`,
      warnung: s.warnung,
    });
    if (s.warnung) zeilen.push({ text: "Das letzte Backup ist älter als drei Tage.", warnung: true });
  }
  if (s.uncommitted === null) {
    zeilen.push({ text: "Der Vault ist noch kein Git-Repository. Backups brauchen eins.", warnung: true });
  } else if (s.uncommitted > 0) {
    zeilen.push({
      text: `${anzahl(s.uncommitted, "Änderung ist", "Änderungen sind")} noch nicht committet. Das nächste Backup enthält sie, auf andere Geräte kommen sie mit einem Sync.`,
      warnung: false,
    });
  }
  return zeilen;
}

export function backupNeuText(b: BackupNeu): string {
  const teile = [`Backup geschrieben (${groesseText(b.eintrag.groesse)}).`];
  if (b.ohne_stand) {
    teile.push(`Nur der letzte Commit ist darin, ${anzahl(b.uncommitted, "nicht committete Änderung fehlt", "nicht committete Änderungen fehlen")}: ${b.ohne_stand}`);
  } else if (b.uncommitted > 0) {
    teile.push(`Es enthält ${anzahl(b.uncommitted, "nicht committete Änderung", "nicht committete Änderungen")}.`);
  }
  if (b.aufgeraeumt > 0) teile.push(`${anzahl(b.aufgeraeumt, "altes Backup", "alte Backups")} aufgeräumt.`);
  if (b.aufraeumen_fehler) teile.push(`Aufräumen abgebrochen: ${b.aufraeumen_fehler}`);
  return teile.join(" ");
}

/** What the sync state means; `kannSyncen` says whether "Jetzt abgleichen" makes sense. */
export function syncMeldung(s: SyncStand): Meldung & { kannSyncen: boolean } {
  if (!s.git) {
    return { text: "Der Vault ist kein Git-Repository, Sync ist nicht eingerichtet.", warnung: false, kannSyncen: false };
  }
  if (!s.remote) {
    return { text: "Für den Sync ist kein Ziel (Remote origin) eingerichtet.", warnung: false, kannSyncen: false };
  }
  if (s.konflikte.length > 0) {
    const dateien = s.konflikte.map((k) => k.path).join(", ");
    return {
      text: `Ein Abgleich ist noch offen, Konflikte in: ${dateien}. Erst lösen, dann erneut abgleichen.`,
      warnung: true,
      kannSyncen: true,
    };
  }
  const st = s.status;
  const teile: string[] = [];
  if (st) {
    if (st.changed.length > 0) teile.push(`${anzahl(st.changed.length, "Änderung", "Änderungen")} nicht committet`);
    if (st.ahead) teile.push(`${anzahl(st.ahead, "Commit", "Commits")} nicht hochgeladen`);
    if (st.behind) teile.push(`${anzahl(st.behind, "Commit", "Commits")} vom Server noch nicht geholt`);
    if (st.ahead === null) teile.push("noch nie hochgeladen");
  }
  if (teile.length === 0) return { text: "Alles abgeglichen (Stand des letzten Abgleichs).", warnung: false, kannSyncen: true };
  const satz = teile.join(", ");
  return { text: `${satz[0].toUpperCase()}${satz.slice(1)}.`, warnung: false, kannSyncen: true };
}

export function syncErgebnisText(e: SyncErgebnis): Meldung {
  if (e.geholt.art === "conflicts") {
    const dateien = e.geholt.konflikte.map((k) => k.path).join(", ");
    return { text: `Konflikt in: ${dateien}. Nichts hochgeladen; erst die Konflikte lösen.`, warnung: true };
  }
  const teile = [e.geholt.art === "merged" ? "Neues vom Server geholt" : "Vom Server nichts Neues"];
  if (e.committet) teile.push("eigene Änderungen committet");
  teile.push(e.hochgeladen ? "hochgeladen" : "nichts hochgeladen");
  return { text: `Abgeglichen: ${teile.join(", ")}.`, warnung: false };
}

/** A failed command: the shell already words it in German (e.g. "Git ist nicht installiert …"). */
export function fehlerText(e: unknown): string {
  const text = e instanceof Error ? e.message : String(e);
  return text.trim() || "Unbekannter Fehler.";
}

/** Removes Windows `\\?\` verbatim prefixes (`\\?\G:\…`, `\\?\UNC\…`) for display. */
export function ohneVerbatim(pfad: string): string {
  if (/^\\\\\?\\UNC\\/i.test(pfad)) return `\\\\${pfad.slice(8)}`;
  if (pfad.startsWith("\\\\?\\")) return pfad.slice(4);
  return pfad;
}

// ---- Meine Feedbacks ----

export const STATUS: Record<FeedbackStatus, { name: string; klasse: string }> = {
  neu: { name: "Neu", klasse: "status-offen" },
  geplant: { name: "Geplant", klasse: "status-hilfe" },
  "in-arbeit": { name: "In Arbeit", klasse: "status-laeuft" },
  erledigt: { name: "Erledigt", klasse: "status-geloest" },
  verworfen: { name: "Verworfen", klasse: "status-offen" },
};

/** Same words as the feedback dialog. */
export const ART_NAME: Record<string, string> = {
  fehler: "Fehler",
  wunsch: "Wunsch",
  aussehen: "Aussehen",
  inhalt: "Inhalt",
};

export function abgeschlossen(s: FeedbackStatus): boolean {
  return s === "erledigt" || s === "verworfen";
}

/** Open ones on the page, done and dropped ones in the archive; order as delivered. */
export function teileFeedbacks(liste: readonly FeedbackEintrag[]): {
  offen: FeedbackEintrag[];
  archiv: FeedbackEintrag[];
} {
  return {
    offen: liste.filter((f) => !abgeschlossen(f.status)),
    archiv: liste.filter((f) => abgeschlossen(f.status)),
  };
}

/** `einstellungen/feedback` → "Einstellungen / Feedback"; unknown words stay as they are. */
export function ansichtText(ansicht: string, titel: (id: string) => string | undefined): string {
  return ansicht
    .split("/")
    .filter((t) => t !== "")
    .map((t) => titel(t) ?? t)
    .join(" / ");
}
