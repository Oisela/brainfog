import {
  formatiereDatum,
  formatiereZahl,
  leseAppSprache,
  uebersetze,
  type AppSprache,
} from "./appSprache";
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

/** "heute 35 von 60 min" / "today 35 of 60 min", without a limit "heute 35 min" / "today 35 min". */
export function lernzeitText(l: LernzeitHeute, sprache: AppSprache = leseAppSprache()): string {
  if (l.grenze_min === null) return uebersetze(sprache, `heute ${l.minuten} min`, `today ${l.minuten} min`);
  return uebersetze(sprache, `heute ${l.minuten} von ${l.grenze_min} min`, `today ${l.minuten} of ${l.grenze_min} min`);
}

/** Share of the limit for the quiet bar, 0..1; `null` without a limit. */
export function lernzeitAnteil(l: LernzeitHeute): number | null {
  if (l.grenze_min === null || l.grenze_min <= 0) return null;
  return Math.min(1, Math.max(0, l.minuten / l.grenze_min));
}

/** The field for the daily limit: empty means no limit, otherwise whole minutes 1 … 1440. */
export function grenzeAusEingabe(
  text: string,
  sprache: AppSprache = leseAppSprache(),
): { minuten: number | null } | { fehler: string } {
  const t = text.trim();
  if (t === "") return { minuten: null };
  if (!/^\d+$/.test(t)) {
    return {
      fehler: uebersetze(
        sprache,
        "Bitte ganze Minuten eingeben, zum Beispiel 60.",
        "Please enter whole minutes, for example 60.",
      ),
    };
  }
  const n = Number(t);
  if (n < 1 || n > GRENZE_MAX) {
    return {
      fehler: uebersetze(
        sprache,
        `Zwischen 1 und ${GRENZE_MAX} Minuten, leer für keine Grenze.`,
        `Between 1 and ${GRENZE_MAX} minutes, leave empty for no limit.`,
      ),
    };
  }
  return { minuten: n };
}

/** Local calendar day of a Date as ISO (`2026-10-30`). */
function tagIso(d: Date): string {
  const z = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`;
}

/**
 * When something happened, short: "heute 08:12" / "today 08:12", "gestern 21:03" / "yesterday 21:03",
 * "27. 10. 2026" / "Oct 27, 2026". Works on the ISO text as written (local time of the device that wrote it),
 * so no time zone shifts a day.
 */
export function zeitpunktText(iso: string, jetzt: Date, sprache: AppSprache = leseAppSprache()): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/.exec(iso.trim());
  if (!m) return iso;
  const [, j, mo, t, h, mi] = m;
  const tag = `${j}-${mo}-${t}`;
  const gestern = new Date(jetzt);
  gestern.setDate(gestern.getDate() - 1);
  const uhr = h !== undefined ? ` ${h}:${mi}` : "";
  if (tag === tagIso(jetzt)) return `${uebersetze(sprache, "heute", "today")}${uhr}`;
  if (tag === tagIso(gestern)) return `${uebersetze(sprache, "gestern", "yesterday")}${uhr}`;
  if (sprache === "en") {
    return formatiereDatum(tag, { year: "numeric", month: "short", day: "numeric" }, "en");
  }
  return `${Number(t)}. ${Number(mo)}. ${j}`;
}

/** Bytes as "830 KB" or "1,2 MB" (DE) / "1.2 MB" (EN). */
export function groesseText(bytes: number, sprache: AppSprache = leseAppSprache()): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  const mb = formatiereZahl(
    bytes / (1024 * 1024),
    { minimumFractionDigits: 1, maximumFractionDigits: 1 },
    sprache,
  );
  return `${mb} MB`;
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
export function backupMeldungen(
  s: BackupStatus,
  jetzt: Date,
  sprache: AppSprache = leseAppSprache(),
): Meldung[] {
  const zeilen: Meldung[] = [];
  if (!s.letztes) {
    zeilen.push({
      text: uebersetze(sprache, "Noch kein Backup auf diesem Gerät.", "No backup on this device yet."),
      warnung: true,
    });
  } else {
    const wann = zeitpunktText(s.letztes.zeit ?? s.letztes.datum, jetzt, sprache);
    const groesse = groesseText(s.letztes.groesse, sprache);
    zeilen.push({
      text: uebersetze(
        sprache,
        `Letztes Backup: ${wann} (${groesse}), ${anzahl(s.anzahl, "Backup", "Backups")} insgesamt.`,
        `Last backup: ${wann} (${groesse}), ${anzahl(s.anzahl, "backup", "backups")} total.`,
      ),
      warnung: s.warnung,
    });
    if (s.warnung) {
      zeilen.push({
        text: uebersetze(
          sprache,
          "Das letzte Backup ist älter als drei Tage.",
          "The last backup is older than three days.",
        ),
        warnung: true,
      });
    }
  }
  if (s.uncommitted === null) {
    zeilen.push({
      text: uebersetze(
        sprache,
        "Der Vault ist noch kein Git-Repository. Backups brauchen eins.",
        "The vault is not a Git repository yet. Backups require one.",
      ),
      warnung: true,
    });
  } else if (s.uncommitted > 0) {
    zeilen.push({
      text: uebersetze(
        sprache,
        `${anzahl(s.uncommitted, "Änderung ist", "Änderungen sind")} noch nicht committet. Das nächste Backup enthält sie, auf andere Geräte kommen sie mit einem Sync.`,
        `${anzahl(s.uncommitted, "change is", "changes are")} not committed yet. The next backup includes ${s.uncommitted === 1 ? "it" : "them"}; use Sync to share with other devices.`,
      ),
      warnung: false,
    });
  }
  return zeilen;
}

export function backupNeuText(b: BackupNeu, sprache: AppSprache = leseAppSprache()): string {
  const groesse = groesseText(b.eintrag.groesse, sprache);
  const teile = [uebersetze(sprache, `Backup geschrieben (${groesse}).`, `Backup created (${groesse}).`)];
  if (b.ohne_stand) {
    teile.push(
      uebersetze(
        sprache,
        `Nur der letzte Commit ist darin, ${anzahl(b.uncommitted, "nicht committete Änderung fehlt", "nicht committete Änderungen fehlen")}: ${b.ohne_stand}`,
        `Only the last commit is included, ${anzahl(b.uncommitted, "uncommitted change is missing", "uncommitted changes are missing")}: ${b.ohne_stand}`,
      ),
    );
  } else if (b.uncommitted > 0) {
    teile.push(
      uebersetze(
        sprache,
        `Es enthält ${anzahl(b.uncommitted, "nicht committete Änderung", "nicht committete Änderungen")}.`,
        `Includes ${anzahl(b.uncommitted, "uncommitted change", "uncommitted changes")}.`,
      ),
    );
  }
  if (b.aufgeraeumt > 0) {
    teile.push(
      uebersetze(
        sprache,
        `${anzahl(b.aufgeraeumt, "altes Backup", "alte Backups")} aufgeräumt.`,
        `Cleaned up ${anzahl(b.aufgeraeumt, "old backup", "old backups")}.`,
      ),
    );
  }
  if (b.aufraeumen_fehler) {
    teile.push(
      uebersetze(
        sprache,
        `Aufräumen abgebrochen: ${b.aufraeumen_fehler}`,
        `Cleanup aborted: ${b.aufraeumen_fehler}`,
      ),
    );
  }
  return teile.join(" ");
}

/** What the sync state means; `kannSyncen` says whether "Jetzt abgleichen" makes sense. */
export function syncMeldung(
  s: SyncStand,
  sprache: AppSprache = leseAppSprache(),
): Meldung & { kannSyncen: boolean } {
  if (!s.git) {
    return {
      text: uebersetze(
        sprache,
        "Der Vault ist kein Git-Repository, Sync ist nicht eingerichtet.",
        "The vault is not a Git repository; sync is not set up.",
      ),
      warnung: false,
      kannSyncen: false,
    };
  }
  if (!s.remote) {
    return {
      text: uebersetze(
        sprache,
        "Für den Sync ist kein Ziel (Remote origin) eingerichtet.",
        "No target (remote origin) is configured for sync.",
      ),
      warnung: false,
      kannSyncen: false,
    };
  }
  if (s.konflikte.length > 0) {
    const dateien = s.konflikte.map((k) => k.path).join(", ");
    return {
      text: uebersetze(
        sprache,
        `Ein Abgleich ist noch offen, Konflikte in: ${dateien}. Erst lösen, dann erneut abgleichen.`,
        `A sync is still pending, conflicts in: ${dateien}. Resolve them first, then sync again.`,
      ),
      warnung: true,
      kannSyncen: true,
    };
  }
  const st = s.status;
  const teile: string[] = [];
  if (st) {
    if (st.changed.length > 0) {
      teile.push(
        uebersetze(
          sprache,
          `${anzahl(st.changed.length, "Änderung", "Änderungen")} nicht committet`,
          `${anzahl(st.changed.length, "change", "changes")} not committed`,
        ),
      );
    }
    if (st.ahead) {
      teile.push(
        uebersetze(
          sprache,
          `${anzahl(st.ahead, "Commit", "Commits")} nicht hochgeladen`,
          `${anzahl(st.ahead, "commit", "commits")} not pushed`,
        ),
      );
    }
    if (st.behind) {
      teile.push(
        uebersetze(
          sprache,
          `${anzahl(st.behind, "Commit", "Commits")} vom Server noch nicht geholt`,
          `${anzahl(st.behind, "commit", "commits")} not pulled from server yet`,
        ),
      );
    }
    if (st.ahead === null) {
      teile.push(uebersetze(sprache, "noch nie hochgeladen", "never pushed yet"));
    }
  }
  if (teile.length === 0) {
    return {
      text: uebersetze(
        sprache,
        "Alles abgeglichen (Stand des letzten Abgleichs).",
        "Everything synced (as of the last sync).",
      ),
      warnung: false,
      kannSyncen: true,
    };
  }
  const satz = teile.join(", ");
  return { text: `${satz[0].toUpperCase()}${satz.slice(1)}.`, warnung: false, kannSyncen: true };
}

export function syncErgebnisText(e: SyncErgebnis, sprache: AppSprache = leseAppSprache()): Meldung {
  if (e.geholt.art === "conflicts") {
    const dateien = e.geholt.konflikte.map((k) => k.path).join(", ");
    return {
      text: uebersetze(
        sprache,
        `Konflikt in: ${dateien}. Nichts hochgeladen; erst die Konflikte lösen.`,
        `Conflict in: ${dateien}. Nothing pushed; resolve conflicts first.`,
      ),
      warnung: true,
    };
  }
  const teile = [
    e.geholt.art === "merged"
      ? uebersetze(sprache, "Neues vom Server geholt", "pulled updates from server")
      : uebersetze(sprache, "Vom Server nichts Neues", "nothing new from server"),
  ];
  if (e.committet) {
    teile.push(uebersetze(sprache, "eigene Änderungen committet", "committed local changes"));
  }
  teile.push(
    e.hochgeladen
      ? uebersetze(sprache, "hochgeladen", "pushed")
      : uebersetze(sprache, "nichts hochgeladen", "nothing pushed"),
  );
  return {
    text: uebersetze(sprache, `Abgeglichen: ${teile.join(", ")}.`, `Synced: ${teile.join(", ")}.`),
    warnung: false,
  };
}

/** A failed command: the shell already words it in German (e.g. "Git ist nicht installiert …"). */
export function fehlerText(e: unknown, sprache: AppSprache = leseAppSprache()): string {
  const text = e instanceof Error ? e.message : String(e);
  return text.trim() || uebersetze(sprache, "Unbekannter Fehler.", "Unknown error.");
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

export const STATUS_EN: Record<FeedbackStatus, { name: string; klasse: string }> = {
  neu: { name: "New", klasse: "status-offen" },
  geplant: { name: "Planned", klasse: "status-hilfe" },
  "in-arbeit": { name: "In progress", klasse: "status-laeuft" },
  erledigt: { name: "Done", klasse: "status-geloest" },
  verworfen: { name: "Dropped", klasse: "status-offen" },
};

export function statusEintrag(
  s: FeedbackStatus,
  sprache: AppSprache = leseAppSprache(),
): { name: string; klasse: string } {
  return sprache === "en" ? STATUS_EN[s] : STATUS[s];
}

/** Same words as the feedback dialog. */
export const ART_NAME: Record<string, string> = {
  fehler: "Fehler",
  wunsch: "Wunsch",
  aussehen: "Aussehen",
  inhalt: "Inhalt",
};

export const ART_NAME_EN: Record<string, string> = {
  fehler: "Bug",
  wunsch: "Request",
  aussehen: "Appearance",
  inhalt: "Content",
};

export function artName(art: string, sprache: AppSprache = leseAppSprache()): string {
  return (sprache === "en" ? ART_NAME_EN[art] : ART_NAME[art]) ?? art;
}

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
