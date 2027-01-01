import type { Einblick } from "../../../typen/Einblick";
import { bereinige, leseFehler } from "../feedback/konsole";
export { bereinige };
import { useAppVersion, versionText } from "../update/appVersion";
import { formatiereUsd, leseAppSprache, uebersetze, useAppSprache, type AppSprache } from "../einstellungen/appSprache";
import { backupStatus, einblickStand, syncStatus } from "../einstellungen/befehle";
import { aktionText } from "../einstellungen/mcp";
import { KopierKnopf } from "../einstellungen/SeiteMcp";
import { zeitpunktText } from "../einstellungen/meldungen";
import { BackupAnzeige, SyncAnzeige, useLaden, Zustand } from "../einstellungen/SeiteDaten";

// "Einblick": what ran and what stands; the only button copies the measured times. Everything comes from what the vault
// and the app hold anyway; keys and addresses are not part of it.

const OBJEKTE: Record<string, { de: string; en: string }> = {
  fach: { de: "Fächer", en: "Subjects" },
  thema: { de: "Themen", en: "Topics" },
  pruefung: { de: "Prüfungen", en: "Exams" },
  knoten: { de: "Knoten", en: "Nodes" },
  notiz: { de: "Notizen", en: "Notes" },
  quelle: { de: "Quellen", en: "Sources" },
  lektion: { de: "Lektionen", en: "Lessons" },
  karte: { de: "Karten", en: "Cards" },
};

const LOGS: Record<string, { de: string; en: string }> = {
  sitzungen: { de: "Sitzungen", en: "Sessions" },
  reviews: { de: "Wiederholungen", en: "Reviews" },
  fortschritt: { de: "Fortschritt", en: "Progress" },
  journal: { de: "Journal", en: "Journal" },
  bruecke: { de: "Brücke", en: "Bridge" },
  ausgaben: { de: "KI-Aufrufe", en: "AI calls" },
};

const ZWECK: Record<string, { de: string; en: string }> = {
  tutor: { de: "Tutor", en: "Tutor" },
  gefuehrt: { de: "Geführter Tutor", en: "Guided tutor" },
  probe: { de: "Probeprüfung", en: "Mock exam" },
};

function nachschlagen(map: Record<string, { de: string; en: string }>, key: string, sprache: AppSprache): string {
  const e = map[key];
  return e ? uebersetze(sprache, e.de, e.en) : key;
}

export function usdText(usd: number, sprache: AppSprache = leseAppSprache()): string {
  return formatiereUsd(usd, sprache);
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
  const teile = [bereinige(e.app_log.tutor_zeiten ?? ""), e.app_log.zeilen.map(bereinige).join("\n")];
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
  const [sprache] = useAppSprache();
  const ki = e.ki;
  const fehler = [...e.fehler.map((f) => `${f.ort}: ${f.text}`), ...konsole].map(bereinige);
  return (
    <>
      <section id="e-einblick-programm" aria-labelledby="h-einblick-programm">
        <h2 id="h-einblick-programm">{uebersetze(sprache, "Programm", "App")}</h2>
        <dl className="einblick-zahlen">
          <Zahl name="Version" wert={version ? versionText(version) : uebersetze(sprache, "unbekannt", "unknown")} />
          <Zahl name={uebersetze(sprache, "Gerät", "Device")} wert={e.geraet ?? uebersetze(sprache, "nicht gesetzt", "not set")} />
        </dl>
        <p className="mono pfad" data-testid="einblick-vault">
          {bereinige(e.vault)}
        </p>
      </section>

      <section id="e-einblick-objekte" aria-labelledby="h-einblick-objekte">
        <h2 id="h-einblick-objekte">{uebersetze(sprache, "Im Vault", "In vault")}</h2>
        <dl className="einblick-zahlen" data-testid="einblick-objekte">
          {e.objekte.map((o) => (
            <Zahl key={o.typ} name={nachschlagen(OBJEKTE, o.typ, sprache)} wert={o.anzahl} />
          ))}
        </dl>
        <h3>Logs</h3>
        <ul className="einblick-liste" aria-label="Logs">
          {e.logs.map((l) => (
            <li key={l.ordner}>
              <span>{nachschlagen(LOGS, l.ordner, sprache)}</span>
              <span className="klein gedaempft">
                {l.ereignisse === 0
                  ? uebersetze(sprache, "noch nichts", "nothing yet")
                  : sprache === "en"
                    ? `${l.ereignisse} entries, last ${zeitpunktText(l.zuletzt ?? "", jetzt)}`
                    : `${l.ereignisse} Einträge, zuletzt ${zeitpunktText(l.zuletzt ?? "", jetzt)}`}
              </span>
            </li>
          ))}
        </ul>
      </section>

      <section id="e-einblick-bruecke" aria-labelledby="h-einblick-bruecke">
        <h2 id="h-einblick-bruecke">{uebersetze(sprache, "Brücke", "Bridge")}</h2>
        <p data-testid="einblick-bruecke">
          {e.bruecke.schreiben
            ? uebersetze(sprache, "KIs dürfen schreiben.", "AIs may write.")
            : uebersetze(sprache, "KIs dürfen nur lesen.", "AIs are read-only.")}{" "}
          {e.bruecke.aktionen === 0
            ? uebersetze(sprache, "Bisher hat keine etwas geschrieben.", "None has written anything yet.")
            : sprache === "en"
              ? `${e.bruecke.aktionen} write actions so far.`
              : `${e.bruecke.aktionen} Schreibaktionen bisher.`}
        </p>
        {e.bruecke.letzte.length > 0 && (
          <ul className="einblick-liste" aria-label={uebersetze(sprache, "Letzte Schreibaktionen", "Recent write actions")}>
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
        <h2 id="h-einblick-ki">{uebersetze(sprache, "KI-Aufrufe", "AI calls")}</h2>
        {ki.aufrufe === 0 ? (
          <p className="gedaempft">{uebersetze(sprache, "Noch keine.", "None yet.")}</p>
        ) : (
          <>
            <p data-testid="einblick-ki">
              {sprache === "en"
                ? `${ki.aufrufe} calls, total ${usdText(ki.ausgegeben_usd, sprache)}`
                : `${ki.aufrufe} Aufrufe, zusammen ${usdText(ki.ausgegeben_usd, sprache)}`}
              {ki.budget_usd === null
                ? "."
                : ki.zeitraum
                  ? sprache === "en"
                    ? ` · Budget ${usdText(ki.budget_usd, sprache)} per ${ki.zeitraum === "woche" ? "week" : "month"}.`
                    : ` · Budget ${usdText(ki.budget_usd, sprache)} pro ${ki.zeitraum === "woche" ? "Woche" : "Monat"}.`
                  : sprache === "en"
                    ? ` of ${usdText(ki.budget_usd, sprache)} budget.`
                    : ` von ${usdText(ki.budget_usd, sprache)} Budget.`}
            </p>
            <ul className="einblick-liste" aria-label={uebersetze(sprache, "Kosten nach Zweck", "Cost by purpose")}>
              {ki.posten.map((p) => (
                <li key={`${p.zweck}-${p.modell}`}>
                  <span>{nachschlagen(ZWECK, p.zweck, sprache)}</span>
                  <span className="klein gedaempft">
                    {sprache === "en"
                      ? `${p.aufrufe}×, ${usdText(p.kosten_usd, sprache)}, ${p.modell}`
                      : `${p.aufrufe}-mal, ${usdText(p.kosten_usd, sprache)}, ${p.modell}`}
                  </span>
                </li>
              ))}
            </ul>
            <h3>{uebersetze(sprache, "Zuletzt", "Recent")}</h3>
            <ul className="einblick-liste" aria-label={uebersetze(sprache, "Letzte KI-Aufrufe", "Recent AI calls")}>
              {ki.letzte.map((a, i) => (
                <li key={`${a.t}-${i}`}>
                  <span>{nachschlagen(ZWECK, a.zweck, sprache)}</span>
                  <span className="klein gedaempft">
                    {`${zeitpunktText(a.t, jetzt)}, ${usdText(a.kosten_usd, sprache)}${a.offen ? uebersetze(sprache, ", ohne Abschluss", ", unfinished") : ""}`}
                  </span>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      <section id="e-einblick-fehler" aria-labelledby="h-einblick-fehler">
        <h2 id="h-einblick-fehler">{uebersetze(sprache, "Fehler", "Errors")}</h2>
        {fehler.length === 0 ? (
          <p className="gedaempft">{uebersetze(sprache, "Nichts aufgefallen.", "Nothing unusual.")}</p>
        ) : (
          <ul className="einblick-liste" aria-label={uebersetze(sprache, "Fehler", "Errors")} data-testid="einblick-fehler">
            {fehler.map((f) => (
              <li key={f} className="mono klein">
                {f}
              </li>
            ))}
          </ul>
        )}
        {e.fehler_weitere > 0 && (
          <p className="klein gedaempft">
            {sprache === "en" ? `And ${e.fehler_weitere} more.` : `Und ${e.fehler_weitere} weitere.`}
          </p>
        )}
      </section>

      <section id="e-einblick-zeiten" aria-labelledby="h-einblick-zeiten">
        <h2 id="h-einblick-zeiten">{uebersetze(sprache, "Zeiten und App-Log", "Timings and app log")}</h2>
        <p className="klein gedaempft">
          {uebersetze(
            sprache,
            "Wie lange Tutor, Abgleich und Stimme gebraucht haben. Kopieren und schicken, oder die ganze Datei anhängen:",
            "How long tutor, sync, and voice took. Copy and share, or attach the full file:",
          )}
        </p>
        <p className="mono pfad" data-testid="einblick-applog-datei">
          {bereinige(e.app_log.datei)}
        </p>
        {e.app_log.tutor_zeiten === null && e.app_log.zeilen.length === 0 ? (
          <p className="gedaempft">{uebersetze(sprache, "Noch nichts gemessen.", "Nothing measured yet.")}</p>
        ) : (
          <>
            <KopierKnopf
              text={zeitenText(e)}
              ariaLabel={uebersetze(sprache, "Zeiten und App-Log kopieren", "Copy timings and app log")}
            />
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
  const [sprache] = useAppSprache();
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
              ? sprache === "en"
                ? `Last contacted server: ${zeitpunktText(stand.wert.sync_zuletzt, jetzt)}.`
                : `Zuletzt mit dem Server gesprochen: ${zeitpunktText(stand.wert.sync_zuletzt, jetzt)}.`
              : uebersetze(sprache, "Dieses Gerät hat noch nicht abgeglichen.", "This device has not synced yet.")}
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
