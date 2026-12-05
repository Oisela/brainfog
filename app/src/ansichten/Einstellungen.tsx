import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { faecherUebersicht, type FachZeile } from "../api";
import { BrettProbe } from "../brett/BrettProbe";
import { Hilfe } from "../design/Hilfe";
import { Schalter } from "../design/Schalter";
import { SymbolBild } from "../design/SymbolBild";
import {
  AKZENTE,
  akzentHex,
  APPLET_BREITE_MAX,
  APPLET_BREITE_MIN,
  aufgeloestesThema,
  GRUND_DUNKEL,
  GRUND_HELL,
  LESETEXT_MAX,
  LESETEXT_MIN,
  STANDARD,
  useDarstellung,
  type Darstellung,
} from "../einstellungen/darstellung";
import { GespeichertKopf, GespeichertRahmen, useGespeichert } from "../einstellungen/gespeichert";
import { SeiteDaten } from "../einstellungen/SeiteDaten";
import { SeiteDateien } from "../einstellungen/SeiteDateien";
import { GeraetEinstellung } from "../einstellungen/GeraetEinstellung";
import { SeiteMcp } from "../einstellungen/SeiteMcp";
import { SeiteSchreiben } from "../einstellungen/SeiteSchreiben";
import { SeiteSprache } from "../einstellungen/SeiteSprache";
import { Zeile } from "../einstellungen/Zeile";
import { KalenderEinstellung, WetterEinstellung } from "../einstellungen/SeiteHeute";
import { KartenGrenzenEinstellung, PausenEinstellung, Tagesgrenze } from "../einstellungen/SeiteLernen";
import { LernstandZuruecksetzen } from "../einstellungen/Zuruecksetzen";
import { LernzeitJeTag, StufenZahlen } from "../cortex/CortexEinstellungen";
import { NachrichtenEinstellung } from "../nachrichten/NachrichtenEinstellung";
import { gemerkteSeite, merkeSeite, SEITEN, seiteAusHash, seiteFuerTaste, vergissHash, type SeiteId } from "../einstellungen/seiten";
import { setzeKontext } from "../feedback/kontext";
import { WasIstNeu } from "../neu/WasIstNeu";
import { ChatGptAnmeldung } from "./ChatGptAnmeldung";
import { BudgetEinstellung } from "../tutor/BudgetEinstellung";
import { RedemengeEinstellung } from "../tutor/RedemengeEinstellung";
import { TutorStandard } from "../tutor/gefuehrt/TutorStandard";
import { TutorModelle } from "../tutor/TutorModelle";
import { VerbindungenEinstellung } from "../tutor/VerbindungenEinstellung";
import UpdateBereich from "../update/UpdateBereich";
import VersionInfo from "../update/VersionInfo";
import { useVault } from "../vault";
import { datumText } from "./faecher-darstellung";
import "./einstellungen.css";

interface Option<T extends string | boolean> {
  wert: T;
  titel: string;
}

/** Segmented choice: every option visible, the chosen one filled. */
function Wahl<T extends string | boolean>({
  name,
  wert,
  optionen,
  onWahl,
}: {
  name: string;
  wert: T;
  optionen: readonly Option<T>[];
  onWahl: (wert: T) => void;
}) {
  return (
    <span className="auswahl" role="group" aria-label={name}>
      {optionen.map((o) => (
        <button key={String(o.wert)} aria-pressed={o.wert === wert} onClick={() => onWahl(o.wert)}>
          {o.titel}
        </button>
      ))}
    </span>
  );
}

/** Little picture of the lesson player, drawn from the current choices. */
function SpielerSkizze({ d }: { d: Darstellung }) {
  const applet = <div className="skizze-applet">Applet</div>;
  const text = <div className="skizze-text">Schritte</div>;
  const feld = <div className="skizze-feld">Denkfeld</div>;
  const breite = `${d.appletBreite}fr`;
  if (d.denkfeld === "unten") {
    const links = d.appletLage === "links";
    return (
      <div
        className="spieler-skizze unten"
        style={{ gridTemplateColumns: links ? `${breite} 1fr` : `1fr ${breite}` }}
        aria-hidden="true"
      >
        {links ? applet : null}
        <div className="skizze-stapel">
          {text}
          {feld}
        </div>
        {links ? null : applet}
      </div>
    );
  }
  const reihe =
    d.appletLage === "links" ? [applet, text, feld] : d.appletLage === "rechts" ? [text, feld, applet] : [text, applet, feld];
  const spalten = reihe.map((el) => (el === applet ? breite : el === feld ? "0.8fr" : "1fr")).join(" ");
  return (
    <div className="spieler-skizze" style={{ gridTemplateColumns: spalten }} aria-hidden="true">
      {reihe.map((el, i) => (
        <div key={i} className="skizze-zelle">
          {el}
        </div>
      ))}
    </div>
  );
}

/** „in 12 Tagen“, „heute“ or „vorbei“ for the day of an exam. */
export function terminStand(iso: string, heute: Date = new Date()): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) return "offen";
  const tag = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const jetzt = Date.UTC(heute.getFullYear(), heute.getMonth(), heute.getDate());
  const tage = Math.round((tag - jetzt) / 86_400_000);
  if (tage < 0) return "vorbei";
  if (tage === 0) return "heute";
  return tage === 1 ? "morgen" : `in ${tage} Tagen`;
}

function Pruefungstermine() {
  const [faecher, setFaecher] = useState<FachZeile[] | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  useEffect(() => {
    faecherUebersicht().then(
      (u) => setFaecher(u.faecher),
      (e) => setFehler(String(e)),
    );
  }, []);
  if (fehler) return <p className="fehler klein">Termine konnten nicht gelesen werden: {fehler}</p>;
  if (!faecher) return <p className="gedaempft klein">Termine werden gelesen …</p>;
  if (faecher.length === 0) return <p className="gedaempft klein">Noch keine Fächer im Vault.</p>;
  return (
    <table className="termin-tabelle ausblick-tabelle">
      <thead>
        <tr>
          <th scope="col">Fach</th>
          <th scope="col">Termin</th>
          <th scope="col">Stand</th>
        </tr>
      </thead>
      <tbody>
        {faecher.map((f) => (
          <tr key={f.id}>
            <td>{f.titel}</td>
            <td className={f.datum ? "termin" : "termin gedaempft"}>{f.datum ? datumText(f.datum) : "kein Termin"}</td>
            <td>
              <SymbolBild name="uhr" groesse={14} /> {f.datum ? terminStand(f.datum) : "offen"}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function SeiteDarstellung() {
  const [d, setzeDarstellung] = useDarstellung();
  const { melde } = useGespeichert();
  const [bearbeiteModus, setBearbeiteModus] = useState<"hell" | "dunkel">(() => aufgeloestesThema(d.thema));
  const aendere = (teil: Partial<Darstellung>) => {
    setzeDarstellung(teil);
    melde("darstellung");
  };
  const akzentWert = bearbeiteModus === "dunkel" ? d.akzentDunkel : d.akzentHell;
  const akzentFarbe = akzentHex(akzentWert, bearbeiteModus);
  const istEigenAkzent = !AKZENTE.some((a) => a.id === akzentWert);
  const grundListe = bearbeiteModus === "dunkel" ? GRUND_DUNKEL : GRUND_HELL;
  const grundWert = bearbeiteModus === "dunkel" ? d.grundDunkel : d.grundHell;
  const grundAktiv = grundListe.find((g) => g.id === grundWert) ?? grundListe[0];

  return (
    <>
      <section id="e-aussehen" aria-labelledby="h-aussehen">
        <h2 id="h-aussehen">Aussehen</h2>
        <Zeile name="Farbschema" hilfe="System folgt hell oder dunkel dem Betriebssystem.">
          <Wahl
            name="Farbschema"
            wert={d.thema}
            optionen={[
              { wert: "system", titel: "System" },
              { wert: "hell", titel: "Hell" },
              { wert: "dunkel", titel: "Dunkel" },
            ]}
            onWahl={(thema) => {
              aendere({ thema });
              if (thema === "hell" || thema === "dunkel") setBearbeiteModus(thema);
            }}
          />
        </Zeile>

        <Zeile
          name="Farben bearbeiten für"
          hilfe="Hell und Dunkel merken sich Hintergrund und Akzentfarbe getrennt."
        >
          <Wahl
            name="Modus für Farben"
            wert={bearbeiteModus}
            optionen={[
              { wert: "hell", titel: "Hell" },
              { wert: "dunkel", titel: "Dunkel" },
            ]}
            onWahl={setBearbeiteModus}
          />
        </Zeile>

        <Zeile name={`Hintergrund (${bearbeiteModus === "dunkel" ? "Dunkel" : "Hell"})`}>
          <div className="farbwahl-reihe" role="group" aria-label="Hintergrund">
            {grundListe.map((g) => (
              <button
                key={g.id}
                type="button"
                className="grund-knopf"
                aria-pressed={grundWert === g.id}
                onClick={() =>
                  aendere(bearbeiteModus === "dunkel" ? { grundDunkel: g.id as Darstellung["grundDunkel"] } : { grundHell: g.id as Darstellung["grundHell"] })
                }
              >
                <span className="grund-muster" style={{ background: g.farbe }} aria-hidden="true">
                  <i style={{ background: g.flaeche }} />
                </span>
                {g.titel}
              </button>
            ))}
          </div>
        </Zeile>

        <Zeile name={`Akzentfarbe (${bearbeiteModus === "dunkel" ? "Dunkel" : "Hell"})`}>
          <div className="farbwahl-reihe" role="group" aria-label="Akzentfarbe">
            {AKZENTE.map((a) => {
              const hex = a[bearbeiteModus];
              return (
                <button
                  key={a.id}
                  type="button"
                  className="akzent-punkt"
                  aria-label={a.titel}
                  title={a.titel}
                  aria-pressed={akzentWert === a.id}
                  style={{ background: hex }}
                  onClick={() => aendere(bearbeiteModus === "dunkel" ? { akzentDunkel: a.id } : { akzentHell: a.id })}
                />
              );
            })}
            <label
              className={`akzent-eigen${istEigenAkzent ? " an" : ""}`}
              title="Eigene Akzentfarbe wählen"
            >
              <input
                type="color"
                aria-label="Eigene Akzentfarbe"
                value={akzentFarbe}
                onChange={(e) =>
                  aendere(bearbeiteModus === "dunkel" ? { akzentDunkel: e.target.value } : { akzentHell: e.target.value })
                }
              />
              <span className="akzent-eigen-punkt" style={{ background: akzentFarbe }} aria-hidden="true" />
              Eigene
            </label>
          </div>
        </Zeile>

        <div
          className="farben-vorschau"
          style={{
            background: grundAktiv.farbe,
            color: bearbeiteModus === "dunkel" ? "#e6e8ea" : "#1a1d23",
            borderColor: bearbeiteModus === "dunkel" ? "#3b4147" : "#cdd1d5",
          }}
        >
          <span
            className="farben-vorschau-karte"
            style={{
              background: grundAktiv.flaeche,
              borderColor: bearbeiteModus === "dunkel" ? "#2d3238" : "#dce0e3",
            }}
          >
            <span>Vorschau ({bearbeiteModus === "dunkel" ? "Dunkel" : "Hell"})</span>
            <span className="farben-vorschau-knopf" style={{ background: akzentFarbe, color: bearbeiteModus === "dunkel" ? "#16181a" : "#fff" }}>
              Akzent
            </span>
          </span>
        </div>

        <Zeile name="Dichte" hilfe="Kompakt rückt alles enger zusammen, die Schrift bleibt gleich.">
          <Wahl
            name="Dichte"
            wert={d.dichte}
            optionen={[
              { wert: "normal", titel: "Normal" },
              { wert: "kompakt", titel: "Kompakt" },
            ]}
            onWahl={(dichte) => aendere({ dichte })}
          />
        </Zeile>
        <Zeile name="Weniger Bewegung" hilfe="Ohne Start-Animation und ohne Bewegung auf den Seiten. Die App fragt dafür nicht das Betriebssystem, nur diesen Schalter.">
          <Schalter an={d.wenigerBewegung} onWechsel={(wenigerBewegung) => aendere({ wenigerBewegung })}>
            Weniger Bewegung
          </Schalter>
        </Zeile>
      </section>

      <section id="e-schrift" aria-labelledby="h-schrift">
        <h2 id="h-schrift">Schrift</h2>
        <Zeile name="Textschrift" hilfe="Für Lesetext und Lektionen. Die Bedienung bleibt in Inter.">
          <Wahl
            name="Textschrift"
            wert={d.schrift}
            optionen={[
              { wert: "sans", titel: "Inter" },
              { wert: "atkinson", titel: "Atkinson" },
              { wert: "serif", titel: "Mit Serifen" },
            ]}
            onWahl={(schrift) => aendere({ schrift })}
          />
        </Zeile>
        <Zeile name="Lesemodus" hilfe="Ohne Serifen und zwei Pixel größer, für müde Augen.">
          <Schalter an={d.lesemodus} onWechsel={(lesemodus) => aendere({ lesemodus })}>
            Lesemodus
          </Schalter>
        </Zeile>
        <Zeile name="Schriftgröße">
          <label className="regler">
            <input
              type="range"
              min={LESETEXT_MIN}
              max={LESETEXT_MAX}
              step={1}
              value={d.lesetext}
              aria-label="Schriftgröße"
              onChange={(e) => aendere({ lesetext: Number(e.target.value) })}
            />
            <span className="regler-wert">{d.lesetext} px</span>
          </label>
        </Zeile>
        <p className="schrift-probe">
          Im reziproken Gitter liegt zu jeder Netzebenenschar ein Gittervektor senkrecht auf ihr, seine Länge ist 2π
          durch den Ebenenabstand.
        </p>
      </section>

      <section id="e-anordnung" aria-labelledby="h-anordnung">
        <h2 id="h-anordnung">Anordnung</h2>
        <Zeile name="Breite der Seiten" hilfe="Wie weit Seiten mit dem Fenster mitwachsen. Fließtext behält immer eine lesbare Breite.">
          <Wahl
            name="Breite der Seiten"
            wert={d.breite}
            optionen={[
              { wert: "voll", titel: "Ganzes Fenster" },
              { wert: "breit", titel: "Breit" },
              { wert: "mittel", titel: "Mittel" },
            ]}
            onWahl={(breite) => aendere({ breite })}
          />
        </Zeile>
        <details className="einst-alt">
          <summary className="klein gedaempft">Alter Lektionsspieler (veraltet – nur noch für frühere Lektionen)</summary>
          <Zeile name="Applet in der Lektion" hilfe="Das Applet ist die Bühne; hier steht es.">
            <Wahl
              name="Lage des Applets"
              wert={d.appletLage}
              optionen={[
                { wert: "links", titel: "Links" },
                { wert: "mitte", titel: "Mitte" },
                { wert: "rechts", titel: "Rechts" },
              ]}
              onWahl={(appletLage) => aendere({ appletLage })}
            />
          </Zeile>
          <Zeile name="Denkfeld" hilfe="Unten: Schritte und Denkfeld teilen sich eine Spalte, das Applet wird größer.">
            <Wahl
              name="Lage des Denkfelds"
              wert={d.denkfeld}
              optionen={[
                { wert: "rechts", titel: "Eigene Spalte" },
                { wert: "unten", titel: "Unter den Schritten" },
              ]}
              onWahl={(denkfeld) => aendere({ denkfeld })}
            />
          </Zeile>
          <Zeile name="Breite des Applets" hilfe="Im Verhältnis zur Spalte mit den Schritten.">
            <label className="regler">
              <input
                type="range"
                min={APPLET_BREITE_MIN}
                max={APPLET_BREITE_MAX}
                step={0.1}
                value={d.appletBreite}
                aria-label="Breite des Applets"
                onChange={(e) => aendere({ appletBreite: Number(e.target.value) })}
              />
              <span className="regler-wert">{d.appletBreite.toFixed(1).replace(".", ",")} : 1</span>
            </label>
          </Zeile>
          <SpielerSkizze d={d} />
        </details>
        <p className="zuruecksetzen">
          <button onClick={() => aendere({ ...STANDARD })}>Darstellung zurücksetzen</button>
        </p>
      </section>
    </>
  );
}

function SeiteLernen() {
  return (
    <>
      <section id="e-lernen" aria-labelledby="h-lernzeit">
        <h2 id="h-lernzeit">Lernzeit & Tagesziel</h2>
        <Tagesgrenze />
        <LernzeitJeTag />
      </section>
      <section id="e-pausen" aria-labelledby="h-pausen">
        <h2 id="h-pausen">Timer & Pausen</h2>
        <PausenEinstellung />
      </section>
      <section id="e-karten" aria-labelledby="h-karten">
        <h2 id="h-karten">Karten (Wiederholen)</h2>
        <KartenGrenzenEinstellung />
      </section>
      <section id="e-stufen" aria-labelledby="h-stufen">
        <h2 id="h-stufen">
          <Hilfe name="Stufen" text="Wie sicher du ein Thema auf dieser Stufe noch weißt, wenn es wiederkommt (Ziel-Behaltensrate). Höher heißt öfter. In den letzten drei Wochen vor der Prüfung gilt mindestens 0,92.">
            Stufen
          </Hilfe>
        </h2>
        <StufenZahlen />
      </section>
      <section id="e-termine" aria-labelledby="h-termine">
        <h2 id="h-termine">
          <Hilfe name="Prüfungstermine" text="Kommen aus dem Feld datum im Fach. Ändern geht im Fach selbst.">
            Prüfungstermine
          </Hilfe>
        </h2>
        <Pruefungstermine />
      </section>
      <section id="e-heute" aria-labelledby="h-auf-heute">
        <details className="einst-alt">
          <summary id="h-auf-heute" className="klein gedaempft">
            Wetter, Kalender & Nachrichten (derzeit auf Home ausgeblendet)
          </summary>
          <WetterEinstellung />
          <KalenderEinstellung />
          <NachrichtenEinstellung />
        </details>
      </section>
      <section id="e-zuruecksetzen" aria-labelledby="h-zuruecksetzen">
        <h2 id="h-zuruecksetzen">Lernstand zurücksetzen</h2>
        <LernstandZuruecksetzen />
      </section>
    </>
  );
}

function SeiteVerbindungen() {
  return (
    <>
      <VerbindungenEinstellung />
      <ChatGptAnmeldung />
      <section id="e-budget" aria-labelledby="h-budget">
        <h2 id="h-budget">
          <Hilfe name="Budget" text="Gesamtgrenze für alle Verbindungen, die je Aufruf kosten. Jede davon kann unter Verbindungen zusätzlich eine eigene Obergrenze haben. Verbindungen ohne Kosten je Aufruf zählen hier nicht.">
            Budget
          </Hilfe>
        </h2>
        <BudgetEinstellung />
      </section>
    </>
  );
}

function SeiteTutor({ onSeite }: { onSeite: (s: SeiteId) => void }) {
  return (
    <>
      <TutorModelle
        onVerbindungen={() => onSeite("verbindungen")}
        onLiveModus={() => {
          onSeite("sprache");
          setTimeout(() => document.getElementById("e-sprache-live")?.scrollIntoView?.(), 0);
        }}
      />
      <section id="e-tutor" aria-labelledby="h-tutor">
        <h2 id="h-tutor">Sitzungen</h2>
        <TutorStandard />
        <RedemengeEinstellung />
        <Zeile name="Verbindung" hilfe="Schlüssel, Abos und welche Verbindung ein Tutor nutzt.">
          <button type="button" className="verweis" onClick={() => onSeite("verbindungen")}>
            Unter Verbindungen
          </button>
        </Zeile>
      </section>
    </>
  );
}

function SeiteUeber({ onSeite }: { onSeite: (s: SeiteId) => void }) {
  const { vault } = useVault();
  function geheZuDatenUpdate() {
    onSeite("daten");
    setTimeout(() => {
      const ziel = document.getElementById("e-update");
      if (ziel) {
        ziel.scrollIntoView?.();
        ziel.focus?.();
      }
    }, 0);
  }
  return (
    <>
      <section id="e-ueber" aria-labelledby="h-ueber">
        <h2 id="h-ueber">Über die App</h2>
        <VersionInfo />
        <WasIstNeu onSeite={onSeite} />
        <UpdateBereich mitStaenden={false} onSeiteDaten={geheZuDatenUpdate} />
      </section>
      <section id="e-geraet" aria-labelledby="h-geraet">
        <h2 id="h-geraet">Vault und Gerät</h2>
        <Zeile name="Vault-Ordner" hilfe="Alles, was du lernst, liegt in diesem Ordner.">
          <button type="button" className="verweis" onClick={() => onSeite("daten")}>
            Wechseln unter Daten
          </button>
        </Zeile>
        <p className="mono pfad" data-testid="vault-pfad">
          {vault.root}
        </p>
        <GeraetEinstellung />
        <Zeile name="Format" hilfe="Version des Datenformats im Vault.">
          <span className="gedaempft">Schema {vault.schema}</span>
        </Zeile>
      </section>
      {vault.test && <BrettProbe />}
    </>
  );
}

function SeitenInhalt({ seite, onSeite }: { seite: SeiteId; onSeite: (s: SeiteId) => void }) {
  switch (seite) {
    case "darstellung":
      return <SeiteDarstellung />;
    case "lernen":
      return <SeiteLernen />;
    case "verbindungen":
      return <SeiteVerbindungen />;
    case "tutor":
      return <SeiteTutor onSeite={onSeite} />;
    case "sprache":
      return <SeiteSprache />;
    case "schreiben":
      return <SeiteSchreiben />;
    case "dateien":
      return <SeiteDateien />;
    case "daten":
      return <SeiteDaten />;
    case "mcp":
      return <SeiteMcp />;
    case "ueber":
      return <SeiteUeber onSeite={onSeite} />;
  }
}

/**
 * The sub-navigation of the settings: a vertical tab list (WAI-ARIA). Only the chosen page is
 * in the tab order; arrows, Home and End move between pages and open them at once.
 */
export function SeitenNavigation({
  seite,
  onSeite,
  filter = "",
  onFilter = () => {},
}: {
  seite: SeiteId;
  onSeite: (s: SeiteId) => void;
  filter?: string;
  onFilter?: (f: string) => void;
}) {
  const knoepfe = useRef(new Map<SeiteId, HTMLButtonElement>());
  const treffer = filter.trim()
    ? SEITEN.filter(
        (s) =>
          s.titel.toLowerCase().includes(filter.toLowerCase()) ||
          s.kurz.toLowerCase().includes(filter.toLowerCase()),
      )
    : SEITEN;

  const seiten = SEITEN.filter((s) => s.id === seite || treffer.includes(s));

  function onKey(e: KeyboardEvent<HTMLDivElement>) {
    const ziel = seiteFuerTaste(seite, e.key, seiten);
    if (!ziel) return;
    e.preventDefault();
    onSeite(ziel);
    knoepfe.current.get(ziel)?.focus();
  }
  return (
    <aside className="einstellungen-index" aria-label="Einstellungsgruppen">
      <h1 className="einstellungen-titel">Einstellungen</h1>
      <label htmlFor="esuche" className="visuell-verborgen">
        Einstellungen durchsuchen
      </label>
      <div className="einstellungen-suche">
        <span className="einstellungen-suche-symbol" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <circle cx="11" cy="11" r="7" />
            <path d="M20 20l-4-4" />
          </svg>
        </span>
        <input
          id="esuche"
          type="search"
          placeholder="Suchen"
          value={filter}
          onChange={(e) => onFilter(e.target.value)}
        />
      </div>
      <div role="tablist" aria-orientation="vertical" aria-label="Einstellungen" onKeyDown={onKey}>
        {seiten.map((s) => (
          <button
            key={s.id}
            ref={(el) => {
              if (el) knoepfe.current.set(s.id, el);
              else knoepfe.current.delete(s.id);
            }}
            type="button"
            role="tab"
            id={`tab-${s.id}`}
            aria-selected={s.id === seite}
            aria-controls="einstellungen-seite"
            tabIndex={s.id === seite ? 0 : -1}
            data-testid={`einstellungen-${s.id}`}
            onClick={() => onSeite(s.id)}
          >
            <span className={`einstellungen-symbol-huelle symbol-${s.id}`} aria-hidden="true">
              <SymbolBild name={s.symbol} groesse={18} />
            </span>
            {s.titel}
          </button>
        ))}
      </div>
      {filter.trim() && treffer.length === 0 && (
        <p className="klein gedaempft" role="status">
          Keine Treffer
        </p>
      )}
    </aside>
  );
}

export function Einstellungen() {
  const [seite, setSeite] = useState<SeiteId>(gemerkteSeite);
  const [filter, setFilter] = useState("");
  const aktuell = SEITEN.find((s) => s.id === seite) ?? SEITEN[0];

  useEffect(() => {
    merkeSeite(seite);
    // A feedback written here says which page it was about.
    setzeKontext({ ansicht: `einstellungen/${seite}` });
  }, [seite]);
  useEffect(() => vergissHash, []);
  // A link that sets `#einstellungen/<seite>` while the settings are open switches the page.
  useEffect(() => {
    function onHash() {
      const ziel = seiteAusHash(location.hash);
      if (ziel) setSeite(ziel);
    }
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  return (
    <section className="ansicht einstellungen">
      <div className="einstellungen-raster">
        <SeitenNavigation seite={seite} onSeite={setSeite} filter={filter} onFilter={setFilter} />
        <div
          className="einstellungen-inhalt"
          role="tabpanel"
          id="einstellungen-seite"
          aria-labelledby={`tab-${seite}`}
          data-seite={seite}
        >
          <GespeichertRahmen>
            <header className="einstellungen-seite-kopf">
              <div className="einstellungen-seite-titel">
                <h2>{aktuell.titel}</h2>
                <GespeichertKopf />
              </div>
              <p className="einstellungen-untertitel">{aktuell.kurz}</p>
            </header>
            <div className="einstellungen-spalten">
              <SeitenInhalt seite={seite} onSeite={setSeite} />
            </div>
          </GespeichertRahmen>
        </div>
      </div>
    </section>
  );
}
