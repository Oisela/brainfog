import type { Einblick } from "../../../typen/Einblick";
import { leseFehler } from "../feedback/konsole";
import { useAppVersion, versionText } from "../update/appVersion";
import { backupStatus, einblickStand, syncStatus } from "../einstellungen/befehle";
import { aktionText } from "../einstellungen/mcp";
import { KopierKnopf } from "../einstellungen/SeiteMcp";
import { zeitpunktText } from "../einstellungen/meldungen";
import { BackupAnzeige, SyncAnzeige, useLaden, Zustand } from "../einstellungen/SeiteDaten";

// "Einblick": what ran and what stands; the only button copies the measured times. Everything comes from what the vault
// and the app hold anyway; keys and addresses are not part of it.

const OBJEKTE: Record<string, string> = {
  fach: "Fächer",
  thema: "Themen",
  pruefung: "Prüfungen",
  knoten: "Knoten",
  notiz: "Notizen",
  quelle: "Quellen",
  lektion: "Lektionen",
  karte: "Karten",
};

const LOGS: Record<string, string> = {
  sitzungen: "Sitzungen",
  reviews: "Wiederholungen",
  fortschritt: "Fortschritt",
  journal: "Journal",
  bruecke: "Brücke",
  ausgaben: "KI-Aufrufe",
};

const ZWECK: Record<string, string> = {
  tutor: "Tutor",
  gefuehrt: "Geführter Tutor",
  probe: "Probeprüfung",
};

export function usdText(usd: number): string {
  return `${usd.toFixed(2).replace(".", ",")} $`;
}

/**
 * An error can quote what it failed on. Addresses and keys stay off this page, whatever a message
 * brings along: a calendar address, say, can hold a token.
 */
export function bereinige(text: string): string {
  return text
    .replace(/\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, "[Adresse]")
    .replace(/\bsk-[A-Za-z0-9_-]{8,}/g, "[Schlüssel]");
}

function Zahl({ name, wert }: { name: string; wert: string | number }) {
  return (
    <>
      <dt>{name}</dt>
      <dd>{wert}</dd>
    </>
  );
}

/** The tutor's table and the end of the app log, as copied: one text to send. */
export function zeitenText(e: Einblick): string {
  const teile = [e.app_log.tutor_zeiten ?? "", e.app_log.zeilen.map(bereinige).join("\n")];
  return teile.filter((t) => t.trim() !== "").join("\n\n");
}

/** The page from data; also used by the tests. */
export function EinblickAnzeige({
  e,
  version,
  konsole,
  jetzt,
}: {
  e: Einblick;
  version: string | null;
  konsole: readonly string[];
  jetzt: Date;
}) {
  const ki = e.ki;
  const fehler = [...e.fehler.map((f) => `${f.ort}: ${f.text}`), ...konsole].map(bereinige);
  return (
    <>
      <section id="e-einblick-programm" aria-labelledby="h-einblick-programm">
        <h2 id="h-einblick-programm">Programm</h2>
        <dl className="einblick-zahlen">
          <Zahl name="Version" wert={version ? versionText(version) : "unbekannt"} />
          <Zahl name="Gerät" wert={e.geraet ?? "nicht gesetzt"} />
        </dl>
        <p className="mono pfad" data-testid="einblick-vault">
          {e.vault}
        </p>
      </section>

      <section id="e-einblick-objekte" aria-labelledby="h-einblick-objekte">
        <h2 id="h-einblick-objekte">Im Vault</h2>
        <dl className="einblick-zahlen" data-testid="einblick-objekte">
          {e.objekte.map((o) => (
            <Zahl key={o.typ} name={OBJEKTE[o.typ] ?? o.typ} wert={o.anzahl} />
          ))}
        </dl>
        <h3>Logs</h3>
        <ul className="einblick-liste" aria-label="Logs">
          {e.logs.map((l) => (
            <li key={l.ordner}>
              <span>{LOGS[l.ordner] ?? l.ordner}</span>
              <span className="klein gedaempft">
                {l.ereignisse === 0 ? "noch nichts" : `${l.ereignisse} Einträge, zuletzt ${zeitpunktText(l.zuletzt ?? "", jetzt)}`}
              </span>
            </li>
          ))}
        </ul>
      </section>

      <section id="e-einblick-bruecke" aria-labelledby="h-einblick-bruecke">
        <h2 id="h-einblick-bruecke">Brücke</h2>
        <p data-testid="einblick-bruecke">
          {e.bruecke.schreiben ? "KIs dürfen schreiben." : "KIs dürfen nur lesen."}{" "}
          {e.bruecke.aktionen === 0 ? "Bisher hat keine etwas geschrieben." : `${e.bruecke.aktionen} Schreibaktionen bisher.`}
        </p>
        {e.bruecke.letzte.length > 0 && (
          <ul className="einblick-liste" aria-label="Letzte Schreibaktionen">
            {e.bruecke.letzte.map((s, i) => (
              <li key={`${s.t}-${i}`}>
                <span className="mono">{s.pfad}</span>
                <span className="klein gedaempft">
                  {`${aktionText(s.aktion)}, ${zeitpunktText(s.t, jetzt)}${s.client ? `, ${s.client}` : ""}`}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section id="e-einblick-ki" aria-labelledby="h-einblick-ki">
        <h2 id="h-einblick-ki">KI-Aufrufe</h2>
        {ki.aufrufe === 0 ? (
          <p className="gedaempft">Noch keine.</p>
        ) : (
          <>
            <p data-testid="einblick-ki">
              {`${ki.aufrufe} Aufrufe, zusammen ${usdText(ki.ausgegeben_usd)}`}
              {ki.budget_usd === null
                ? "."
                : ki.zeitraum
                  ? ` · Budget ${usdText(ki.budget_usd)} pro ${ki.zeitraum === "woche" ? "Woche" : "Monat"}.`
                  : ` von ${usdText(ki.budget_usd)} Budget.`}
            </p>
            <ul className="einblick-liste" aria-label="Kosten nach Zweck">
              {ki.posten.map((p) => (
                <li key={`${p.zweck}-${p.modell}`}>
                  <span>{ZWECK[p.zweck] ?? p.zweck}</span>
                  <span className="klein gedaempft">{`${p.aufrufe}-mal, ${usdText(p.kosten_usd)}, ${p.modell}`}</span>
                </li>
              ))}
            </ul>
            <h3>Zuletzt</h3>
            <ul className="einblick-liste" aria-label="Letzte KI-Aufrufe">
              {ki.letzte.map((a, i) => (
                <li key={`${a.t}-${i}`}>
                  <span>{ZWECK[a.zweck] ?? a.zweck}</span>
                  <span className="klein gedaempft">
                    {`${zeitpunktText(a.t, jetzt)}, ${usdText(a.kosten_usd)}${a.offen ? ", ohne Abschluss" : ""}`}
                  </span>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      <section id="e-einblick-fehler" aria-labelledby="h-einblick-fehler">
        <h2 id="h-einblick-fehler">Fehler</h2>
        {fehler.length === 0 ? (
          <p className="gedaempft">Nichts aufgefallen.</p>
        ) : (
          <ul className="einblick-liste" aria-label="Fehler" data-testid="einblick-fehler">
            {fehler.map((f) => (
              <li key={f} className="mono klein">
                {f}
              </li>
            ))}
          </ul>
        )}
        {e.fehler_weitere > 0 && <p className="klein gedaempft">{`Und ${e.fehler_weitere} weitere.`}</p>}
      </section>

      <section id="e-einblick-zeiten" aria-labelledby="h-einblick-zeiten">
        <h2 id="h-einblick-zeiten">Zeiten und App-Log</h2>
        <p className="klein gedaempft">
          Wie lange Tutor, Abgleich und Stimme gebraucht haben. Kopieren und schicken, oder die ganze Datei anhängen:
        </p>
        <p className="mono pfad" data-testid="einblick-applog-datei">
          {e.app_log.datei}
        </p>
        {e.app_log.tutor_zeiten === null && e.app_log.zeilen.length === 0 ? (
          <p className="gedaempft">Noch nichts gemessen.</p>
        ) : (
          <>
            <KopierKnopf text={zeitenText(e)} ariaLabel="Zeiten und App-Log kopieren" />
            <pre className="mono klein" data-testid="einblick-zeiten">
              {zeitenText(e)}
            </pre>
          </>
        )}
      </section>
    </>
  );
}

export function SeiteEinblick() {
  const [stand] = useLaden(einblickStand);
  const [sync] = useLaden(syncStatus);
  const [backup] = useLaden(backupStatus);
  const version = useAppVersion();
  const jetzt = new Date();
  return (
    <>
      <section id="e-einblick-sync" aria-labelledby="h-einblick-sync">
        <h2 id="h-einblick-sync">Sync</h2>
        <Zustand stand={sync} kind={(s) => <SyncAnzeige s={s} />} />
        {stand.art === "da" && (
          <p className="klein gedaempft" data-testid="einblick-sync-zuletzt">
            {stand.wert.sync_zuletzt
              ? `Zuletzt mit dem Server gesprochen: ${zeitpunktText(stand.wert.sync_zuletzt, jetzt)}.`
              : "Dieses Gerät hat noch nicht abgeglichen."}
          </p>
        )}
      </section>
      <section id="e-einblick-backup" aria-labelledby="h-einblick-backup">
        <h2 id="h-einblick-backup">Backups</h2>
        <Zustand stand={backup} kind={(s) => <BackupAnzeige s={s} jetzt={jetzt} />} />
      </section>
      <Zustand stand={stand} kind={(e) => <EinblickAnzeige e={e} version={version} konsole={leseFehler()} jetzt={jetzt} />} />
    </>
  );
}
