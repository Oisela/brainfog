import { lazy, Suspense, useEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent } from "react";
import { faecherUebersicht, type FachZeile } from "../api";
import { SeiteFeedback } from "../bau/SeiteFeedback";
import { BrettProbe } from "../brett/BrettProbe";
import { formelWahl, type FormelDetail, type FormelStil } from "../brett/formel/wahl";
import { Hilfe } from "../design/Hilfe";
import { Schalter } from "../design/Schalter";
import { SymbolBild } from "../design/SymbolBild";
import {
  APP_WOERTERBUCH,
  EINSTELLUNGEN_EN,
  GRUPPEN_TITEL,
  uebersetze,
  useAppSprache,
  type AppSprache,
} from "../einstellungen/appSprache";
import {
  AKZENTE,
  akzentHex,
  APPLET_BREITE_MAX,
  APPLET_BREITE_MIN,
  aufAkzent,
  aufgeloestesThema,
  GRUND_DUNKEL,
  GRUND_HELL,
  kontrastFarbe,
  LESEABSTAND_MAX,
  LESEABSTAND_MIN,
  LESETEXT_MAX,
  LESETEXT_MIN,
  OPTIK_THEMA,
  STANDARD,
  useDarstellung,
  ZEILENBREITE_MAX,
  ZEILENBREITE_MIN,
  type Darstellung,
} from "../einstellungen/darstellung";
import { GespeichertKopf, GespeichertRahmen, useGespeichert } from "../einstellungen/gespeichert";
import { lies, schreib } from "../einstellungen/speicher";
import { SeiteDaten } from "../einstellungen/SeiteDaten";
import { SeiteDateien } from "../einstellungen/SeiteDateien";
import { GeraetEinstellung } from "../einstellungen/GeraetEinstellung";
import { SeiteMcp } from "../einstellungen/SeiteMcp";
import { SeiteSchreiben } from "../einstellungen/SeiteSchreiben";
import { SeiteSprache } from "../einstellungen/SeiteSprache";
import { SuchmaschineEinstellung } from "../einstellungen/SuchmaschineEinstellung";
import { Zeile } from "../einstellungen/Zeile";
import { KalenderEinstellung, WetterEinstellung } from "../einstellungen/SeiteHeute";
import { KartenGrenzenEinstellung, PausenEinstellung, Tagesgrenze } from "../einstellungen/SeiteLernen";
import { LernstandZuruecksetzen } from "../einstellungen/Zuruecksetzen";
import { LernzeitJeTag, StufenZahlen } from "../cortex/CortexEinstellungen";
import { NachrichtenEinstellung } from "../nachrichten/NachrichtenEinstellung";
import { gemerkteSeite, merkeSeite, SEITEN, seiteAusHash, seiteFuerTaste, vergissHash, type Seite, type SeiteId } from "../einstellungen/seiten";
import { setzeKontext } from "../feedback/kontext";
import { enthaelt, normalisiere } from "../lernen/liste";
import { WasIstNeu } from "../neu/WasIstNeu";
import { ChatGptAnmeldung } from "./ChatGptAnmeldung";
import { BudgetEinstellung } from "../tutor/BudgetEinstellung";
import { RedemengeEinstellung } from "../tutor/RedemengeEinstellung";
import { TutorStandard } from "../tutor/gefuehrt/TutorStandard";
import { TutorModelle } from "../tutor/TutorModelle";
import { VerbindungenEinstellung } from "../tutor/VerbindungenEinstellung";
import { BeispielTutorialEinstieg } from "../tutorial/BeispielTutorialEinstieg";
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
  testIdPrefix,
}: {
  name: string;
  wert: T;
  optionen: readonly Option<T>[];
  onWahl: (wert: T) => void;
  testIdPrefix?: string;
}) {
  return (
    <span className="auswahl" role="group" aria-label={name}>
      {optionen.map((o) => (
        <button
          key={String(o.wert)}
          aria-pressed={o.wert === wert}
          data-testid={testIdPrefix ? `${testIdPrefix}-${String(o.wert)}` : undefined}
          title={`${name}: ${o.titel}`}
          onClick={() => onWahl(o.wert)}
        >
          {o.titel}
        </button>
      ))}
    </span>
  );
}

/** How calculations play (Testfeld „Umformung“): style and detail, per device. */
function RechnungWahl({ t }: { t: (de: string, en: string) => string }) {
  const stil = useSyncExternalStore(formelWahl.abonniere, formelWahl.stil);
  const detail = useSyncExternalStore(formelWahl.abonniere, formelWahl.detail);
  return (
    <>
      <Zeile
        name={t("Rechnungen: Stil", "Calculations: style")}
        hilfe={t("Passend: Cursor beim Rüberbringen, Einfügen und Ausklammern, sonst Einblenden (Wegfallendes rot weg, Neues blau an derselben Stelle).", "Fitting: cursor when moving a term over, inserting or factoring out, else fading.")}
      >
        <Wahl<FormelStil>
          name={t("Stil der Rechnungen", "Calculation style")}
          wert={stil}
          optionen={[
            { wert: "auto", titel: t("Passend", "Fitting") },
            { wert: "cursor", titel: t("Cursor", "Cursor") },
            { wert: "blend", titel: t("Einblenden", "Fade") },
          ]}
          onWahl={(s) => formelWahl.setzeStil(s)}
        />
      </Zeile>
      <Zeile name={t("Rechnungen: Detail", "Calculations: detail")} hilfe={t("Kurz lässt Zwischenschritte weg.", "Short leaves out in-between steps.")}>
        <Wahl<FormelDetail>
          name={t("Detail der Rechnungen", "Calculation detail")}
          wert={detail}
          optionen={[
            { wert: "voll", titel: t("Ausführlich", "Detailed") },
            { wert: "kurz", titel: t("Kurz", "Short") },
          ]}
          onWahl={(d) => formelWahl.setzeDetail(d)}
        />
      </Zeile>
    </>
  );
}

/** Little picture of the lesson player, drawn from the current choices. */
function SpielerSkizze({ d, t }: { d: Darstellung; t: (de: string, en: string) => string }) {
  const applet = <div className="skizze-applet">Applet</div>;
  const text = <div className="skizze-text">{t("Schritte", "Steps")}</div>;
  const feld = <div className="skizze-feld">{t("Denkfeld", "Scratchpad")}</div>;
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
export function terminStand(iso: string, heute: Date = new Date(), sprache: AppSprache = "de"): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) return uebersetze(sprache, "offen", "open");
  const tag = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const jetzt = Date.UTC(heute.getFullYear(), heute.getMonth(), heute.getDate());
  const tage = Math.round((tag - jetzt) / 86_400_000);
  if (tage < 0) return uebersetze(sprache, "vorbei", "past");
  if (tage === 0) return uebersetze(sprache, "heute", "today");
  if (tage === 1) return uebersetze(sprache, "morgen", "tomorrow");
  return uebersetze(sprache, `in ${tage} Tagen`, `in ${tage} days`);
}

function Pruefungstermine() {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const [faecher, setFaecher] = useState<FachZeile[] | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  useEffect(() => {
    faecherUebersicht().then(
      (u) => setFaecher(u.faecher),
      (e) => setFehler(String(e)),
    );
  }, []);
  if (fehler) {
    return (
      <p className="fehler klein">
        {t("Termine konnten nicht gelesen werden:", "Could not load exam dates:")} {fehler}
      </p>
    );
  }
  if (!faecher) return <p className="gedaempft klein">{t("Termine werden gelesen …", "Loading exam dates …")}</p>;
  if (faecher.length === 0) return <p className="gedaempft klein">{t("Noch keine Fächer im Vault.", "No subjects in the vault yet.")}</p>;
  return (
    <table className="termin-tabelle ausblick-tabelle">
      <thead>
        <tr>
          <th scope="col">{t("Fach", "Subject")}</th>
          <th scope="col">{t("Termin", "Date")}</th>
          <th scope="col">{t("Stand", "Status")}</th>
        </tr>
      </thead>
      <tbody>
        {faecher.map((f) => (
          <tr key={f.id}>
            <td>{f.titel}</td>
            <td className={f.datum ? "termin" : "termin gedaempft"}>
              {f.datum ? datumText(f.datum, sprache) : t("kein Termin", "no date")}
            </td>
            <td>
              <SymbolBild name="uhr" groesse={14} /> {f.datum ? terminStand(f.datum, new Date(), sprache) : t("offen", "open")}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function seitenText(s: Seite, sprache: AppSprache): { titel: string; kurz: string } {
  return sprache === "en" ? EINSTELLUNGEN_EN[s.id] : { titel: s.titel, kurz: s.kurz };
}

function SeiteDarstellung() {
  const [d, setzeDarstellung] = useDarstellung();
  const [sprache, setzeAppSprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const [tutorBreiteSync, setTutorBreiteSync] = useState(() => lies("lern.hansSpalteBreite.sync") === "ja");
  const { melde } = useGespeichert();
  const [bearbeiteModus, setBearbeiteModus] = useState<"hell" | "dunkel">(() => aufgeloestesThema(d.thema));
  const aendere = (teil: Partial<Darstellung>) => {
    setzeDarstellung(teil);
    melde("darstellung");
  };
  const akzentWert = bearbeiteModus === "dunkel" ? d.akzentDunkel : d.akzentHell;
  const akzentRoh = akzentHex(akzentWert, bearbeiteModus);
  const istEigenAkzent = !AKZENTE.some((a) => a.id === akzentWert);
  const grundListe = bearbeiteModus === "dunkel" ? GRUND_DUNKEL : GRUND_HELL;
  const grundWert = bearbeiteModus === "dunkel" ? d.grundDunkel : d.grundHell;
  const grundAktiv = grundListe.find((g) => g.id === grundWert) ?? grundListe[0];
  const akzentFarbe = istEigenAkzent ? kontrastFarbe(akzentRoh, grundAktiv.farbe, 4.5) : akzentRoh;
  const akzentAngepasst = istEigenAkzent && akzentFarbe !== akzentRoh;
  const standardGrund = GRUND_HELL.find((g) => g.id === STANDARD.grundHell) ?? GRUND_HELL[0];
  const optikGrund = GRUND_DUNKEL.find((g) => g.id === "optik") ?? GRUND_DUNKEL[0];
  const modusLabel = bearbeiteModus === "dunkel" ? t("Dunkel", "Dark") : t("Hell", "Light");

  return (
    <>
      <section id="e-aussehen" aria-labelledby="h-aussehen">
        <h2 id="h-aussehen">{t("Aussehen", "Appearance")}</h2>
        <Zeile
          name={t("App-Sprache", "App language")}
          hilfe={t("Sprache der Benutzeroberfläche. Gilt für dieses Gerät, wirkt sofort.", "Interface language. Applies to this device and takes effect immediately.")}
        >
          <Wahl
            name={t("App-Sprache", "App language")}
            wert={sprache}
            testIdPrefix="darstellung-sprache"
            optionen={[
              { wert: "de", titel: "Deutsch" },
              { wert: "en", titel: "English" },
            ]}
            onWahl={(s) => {
              setzeAppSprache(s);
              melde("darstellung");
            }}
          />
        </Zeile>
        <Zeile name={t("Farbschema", "Color scheme")} hilfe={t("System folgt hell oder dunkel dem Betriebssystem.", "System follows light or dark mode from the operating system.")}>
          <Wahl
            name={t("Farbschema", "Color scheme")}
            wert={d.thema}
            testIdPrefix="darstellung-thema"
            optionen={[
              { wert: "system", titel: t("System", "System") },
              { wert: "hell", titel: t("Hell", "Light") },
              { wert: "dunkel", titel: t("Dunkel", "Dark") },
            ]}
            onWahl={(thema) => {
              aendere({ thema });
              if (thema === "hell" || thema === "dunkel") setBearbeiteModus(thema);
            }}
          />
        </Zeile>

        <Zeile
          name={t("Farbthema", "Color theme")}
          hilfe={t(
            "Standard ist helles Papier mit Salbei, Optik das dunkle Blatt mit Grün der Optik-Seite. Danach lässt sich alles einzeln weiter ändern.",
            "Default is light paper with Sage, Optics is the dark sheet and green of the optics page. Everything can still be changed one by one afterwards.",
          )}
        >
          <div className="farbwahl-reihe" role="group" aria-label={t("Farbthema", "Color theme")}>
            <button
              type="button"
              className="grund-knopf"
              data-testid="darstellung-standard"
              aria-pressed={
                d.thema === STANDARD.thema &&
                d.grundHell === STANDARD.grundHell &&
                d.grundDunkel === STANDARD.grundDunkel &&
                d.akzentHell === STANDARD.akzentHell &&
                d.akzentDunkel === STANDARD.akzentDunkel
              }
              title={t("Farbthema Standard übernehmen", "Apply Default color theme")}
              onClick={() => {
                aendere({
                  thema: STANDARD.thema,
                  grundHell: STANDARD.grundHell,
                  grundDunkel: STANDARD.grundDunkel,
                  akzentHell: STANDARD.akzentHell,
                  akzentDunkel: STANDARD.akzentDunkel,
                });
                setBearbeiteModus(aufgeloestesThema(STANDARD.thema));
              }}
            >
              <span className="grund-muster" style={{ background: standardGrund.farbe }} aria-hidden="true">
                <i style={{ background: akzentHex(STANDARD.akzentHell, "hell") }} />
              </span>
              {t("Standard", "Default")}
            </button>
            <button
              type="button"
              className="grund-knopf"
              data-testid="darstellung-optik"
              aria-pressed={d.grundDunkel === "optik" && d.akzentDunkel === "optik" && d.akzentHell === "optik"}
              title={t("Farbthema Optik übernehmen", "Apply Optics color theme")}
              onClick={() => {
                aendere({ ...OPTIK_THEMA, thema: "dunkel" });
                setBearbeiteModus("dunkel");
              }}
            >
              <span className="grund-muster" style={{ background: optikGrund.farbe }} aria-hidden="true">
                <i style={{ background: akzentHex("optik", "dunkel") }} />
              </span>
              {t("Optik", "Optics")}
            </button>
          </div>
        </Zeile>

        <Zeile
          name={t("Farben bearbeiten für", "Edit colors for")}
          hilfe={t("Hell und Dunkel merken sich Hintergrund und Akzentfarbe getrennt.", "Light and Dark remember background and accent color separately.")}
        >
          <Wahl
            name={t("Modus für Farben", "Color mode")}
            wert={bearbeiteModus}
            testIdPrefix="darstellung-modus"
            optionen={[
              { wert: "hell", titel: t("Hell", "Light") },
              { wert: "dunkel", titel: t("Dunkel", "Dark") },
            ]}
            onWahl={setBearbeiteModus}
          />
        </Zeile>

        <Zeile name={`${t("Hintergrund", "Background")} (${modusLabel})`}>
          <div className="farbwahl-reihe" role="group" aria-label={t("Hintergrund", "Background")}>
            {grundListe.map((g) => (
              <button
                key={g.id}
                type="button"
                className="grund-knopf"
                data-testid={`darstellung-grund-${g.id}`}
                aria-pressed={grundWert === g.id}
                title={`${t("Hintergrund", "Background")}: ${sprache === "en" ? g.titelEn : g.titel}`}
                onClick={() =>
                  aendere(bearbeiteModus === "dunkel" ? { grundDunkel: g.id as Darstellung["grundDunkel"] } : { grundHell: g.id as Darstellung["grundHell"] })
                }
              >
                <span className="grund-muster" style={{ background: g.farbe }} aria-hidden="true">
                  <i style={{ background: g.flaeche }} />
                </span>
                {sprache === "en" ? g.titelEn : g.titel}
              </button>
            ))}
          </div>
        </Zeile>

        <Zeile name={`${t("Akzentfarbe", "Accent color")} (${modusLabel})`}>
          <div className="farbwahl-reihe" role="group" aria-label={t("Akzentfarbe", "Accent color")}>
            {AKZENTE.map((a) => {
              const hex = a[bearbeiteModus];
              const name = sprache === "en" ? a.titelEn : a.titel;
              return (
                <button
                  key={a.id}
                  type="button"
                  className="akzent-punkt"
                  data-testid={`darstellung-akzent-${a.id}`}
                  aria-label={name}
                  title={name}
                  aria-pressed={akzentWert === a.id}
                  style={{ background: hex }}
                  onClick={() => aendere(bearbeiteModus === "dunkel" ? { akzentDunkel: a.id } : { akzentHell: a.id })}
                />
              );
            })}
            <label
              className={`akzent-eigen${istEigenAkzent ? " an" : ""}`}
              title={t("Eigene Akzentfarbe wählen", "Choose custom accent color")}
            >
              <input
                type="color"
                aria-label={t("Eigene Akzentfarbe", "Custom accent color")}
                value={akzentRoh}
                onChange={(e) =>
                  aendere(bearbeiteModus === "dunkel" ? { akzentDunkel: e.target.value } : { akzentHell: e.target.value })
                }
              />
              <span className="akzent-eigen-punkt" style={{ background: akzentFarbe }} aria-hidden="true" />
              {t("Eigene", "Custom")}
            </label>
          </div>
        </Zeile>

        <div
          className="farben-vorschau"
          style={{
            background: grundAktiv.farbe,
            color: grundAktiv.ink,
            borderColor: grundAktiv.rule,
          }}
        >
          <span
            className="farben-vorschau-karte"
            style={{
              background: grundAktiv.flaeche,
              borderColor: grundAktiv.rule,
            }}
          >
            <span>
              {t("Vorschau", "Preview")} ({modusLabel})
              {akzentAngepasst ? ` · ${t("für Lesbarkeit angepasst", "adjusted for readability")}` : ""}
            </span>
            <span className="farben-vorschau-knopf" style={{ background: akzentFarbe, color: aufAkzent(akzentFarbe) }}>
              {t("Akzent", "Accent")}
            </span>
          </span>
        </div>

        <Zeile name={t("Dichte", "Density")} hilfe={t("Kompakt rückt alles enger zusammen, die Schrift bleibt gleich.", "Compact pulls spacing tighter while keeping font sizes unchanged.")}>
          <Wahl
            name={t("Dichte", "Density")}
            wert={d.dichte}
            testIdPrefix="darstellung-dichte"
            optionen={[
              { wert: "normal", titel: t("Normal", "Normal") },
              { wert: "kompakt", titel: t("Kompakt", "Compact") },
            ]}
            onWahl={(dichte) => aendere({ dichte })}
          />
        </Zeile>
        <Zeile
          name={t("Weniger Bewegung", "Reduced motion")}
          hilfe={t("Ohne Start-Animation und ohne Bewegung auf den Seiten. Die App fragt dafür nicht das Betriebssystem, nur diesen Schalter.", "Disables startup and page animations. Controlled only by this switch, not OS settings.")}
        >
          <Schalter an={d.wenigerBewegung} onWechsel={(wenigerBewegung) => aendere({ wenigerBewegung })}>
            {t("Weniger Bewegung", "Reduced motion")}
          </Schalter>
        </Zeile>
        <RechnungWahl t={t} />
      </section>

      <section id="e-schrift" aria-labelledby="h-schrift">
        <h2 id="h-schrift">{t("Schrift", "Typography")}</h2>
        <Zeile name={t("Textschrift", "Reading font")} hilfe={t("Für Lesetext und Lektionen. Die Bedienung bleibt in Inter.", "For reading text and lessons. UI controls stay in Inter.")}>
          <Wahl
            name={t("Textschrift", "Reading font")}
            wert={d.schrift}
            optionen={[
              { wert: "sans", titel: "Inter" },
              { wert: "atkinson", titel: "Atkinson" },
              { wert: "serif", titel: t("Mit Serifen", "Serif") },
            ]}
            onWahl={(schrift) => aendere({ schrift })}
          />
        </Zeile>
        <Zeile name={t("Lesemodus", "Reading mode")} hilfe={t("Ohne Serifen und zwei Pixel größer, für müde Augen.", "Sans-serif and two pixels larger for tired eyes.")}>
          <Schalter an={d.lesemodus} onWechsel={(lesemodus) => aendere({ lesemodus })}>
            {t("Lesemodus", "Reading mode")}
          </Schalter>
        </Zeile>
        <Zeile name={t("Schriftgröße", "Font size")}>
          <label className="regler">
            <input
              type="range"
              min={LESETEXT_MIN}
              max={LESETEXT_MAX}
              step={1}
              value={d.lesetext}
              aria-label={t("Schriftgröße", "Font size")}
              onChange={(e) => aendere({ lesetext: Number(e.target.value) })}
            />
            <span className="regler-wert">{d.lesetext} px</span>
          </label>
        </Zeile>
        <Zeile
          name={t("Zeichen- & Wortabstand", "Letter & word spacing")}
          hilfe={t(
            "Beide Abstände wachsen immer gemeinsam, damit Wörter klar getrennt bleiben.",
            "Both spacings always scale together so words remain clearly separated.",
          )}
        >
          <label className="regler">
            <input
              type="range"
              min={LESEABSTAND_MIN}
              max={LESEABSTAND_MAX}
              step={1}
              value={d.leseabstand}
              aria-label={t("Zeichen- und Wortabstand", "Letter and word spacing")}
              onChange={(e) => aendere({ leseabstand: Number(e.target.value) })}
            />
            <span className="regler-wert">{d.leseabstand === 0 ? t("Normal", "Normal") : `+${d.leseabstand} %`}</span>
          </label>
        </Zeile>
        <Zeile
          name={t("Zeilenbreite", "Line width")}
          hilfe={t("Maximale Breite von Textspalten in Zeichen.", "Maximum width of text columns in characters.")}
        >
          <label className="regler">
            <input
              type="range"
              min={ZEILENBREITE_MIN}
              max={ZEILENBREITE_MAX}
              step={1}
              value={d.zeilenbreite}
              aria-label={t("Zeilenbreite", "Line width")}
              onChange={(e) => aendere({ zeilenbreite: Number(e.target.value) })}
            />
            <span className="regler-wert">{d.zeilenbreite} ch</span>
          </label>
        </Zeile>
        <Zeile name={t("Lese-Regler", "Reading sliders")}>
          <button
            aria-label={t("Lese-Regler auf Standard zurücksetzen", "Reset reading sliders to default")}
            title={t("Lese-Regler auf Standard zurücksetzen", "Reset reading sliders to default")}
            disabled={
              d.lesetext === STANDARD.lesetext &&
              d.leseabstand === STANDARD.leseabstand &&
              d.zeilenbreite === STANDARD.zeilenbreite
            }
            onClick={() =>
              aendere({
                lesetext: STANDARD.lesetext,
                leseabstand: STANDARD.leseabstand,
                zeilenbreite: STANDARD.zeilenbreite,
              })
            }
          >
            {t("Standard", "Default")}
          </button>
        </Zeile>
        <p className="schrift-probe">
          {t(
            "Im reziproken Gitter liegt zu jeder Netzebenenschar ein Gittervektor senkrecht auf ihr, seine Länge ist 2π durch den Ebenenabstand.",
            "In the reciprocal lattice, each family of lattice planes has a perpendicular lattice vector whose length is 2π divided by the plane spacing.",
          )}
        </p>
      </section>

      <section id="e-anordnung" aria-labelledby="h-anordnung">
        <h2 id="h-anordnung">{t("Anordnung", "Layout")}</h2>
        <Zeile name={t("Breite der Seiten", "Page width")} hilfe={t("Wie weit Seiten mit dem Fenster mitwachsen. Fließtext behält immer eine lesbare Breite.", "How wide pages grow with the window. Body text always keeps a readable line length.")}>
          <Wahl
            name={t("Breite der Seiten", "Page width")}
            wert={d.breite}
            optionen={[
              { wert: "voll", titel: t("Ganzes Fenster", "Full window") },
              { wert: "breit", titel: t("Breit", "Wide") },
              { wert: "mittel", titel: t("Mittel", "Medium") },
            ]}
            onWahl={(breite) => aendere({ breite })}
          />
        </Zeile>
        <Zeile
          name={t("Tutor-Breite", "Tutor width")}
          hilfe={t(
            "Getrennt: jede Seite (Home, Tutor, Dateien) merkt sich ihre eigene Tutor-Breite. Synchronisiert: eine gemeinsame Breite für alle Seiten.",
            "Separate: each page remembers its own tutor width. Synced: one shared width across all pages.",
          )}
        >
          <Wahl
            name={t("Tutor-Breite", "Tutor width")}
            wert={tutorBreiteSync ? "sync" : "pro-seite"}
            optionen={[
              { wert: "pro-seite", titel: t("Pro Seite getrennt", "Per page") },
              { wert: "sync", titel: t("Synchronisiert", "Synced") },
            ]}
            onWahl={(wahl) => {
              const sync = wahl === "sync";
              setTutorBreiteSync(sync);
              schreib("lern.hansSpalteBreite.sync", sync ? "ja" : "nein");
              window.dispatchEvent(new Event("brainfog:tutor-breite-sync"));
              melde(t("Tutor-Breite", "Tutor width"));
            }}
          />
        </Zeile>
        <SuchmaschineEinstellung />
        <details className="einst-alt">
          <summary className="klein gedaempft">{t("Alter Lektionsspieler (veraltet – nur noch für frühere Lektionen)", "Legacy lesson player (deprecated — only for older lessons)")}</summary>
          <Zeile name={t("Applet in der Lektion", "Applet in lesson")} hilfe={t("Das Applet ist die Bühne; hier steht es.", "The applet is the stage; choose where it sits.")}>
            <Wahl
              name={t("Lage des Applets", "Applet position")}
              wert={d.appletLage}
              optionen={[
                { wert: "links", titel: t("Links", "Left") },
                { wert: "mitte", titel: t("Mitte", "Center") },
                { wert: "rechts", titel: t("Rechts", "Right") },
              ]}
              onWahl={(appletLage) => aendere({ appletLage })}
            />
          </Zeile>
          <Zeile name={t("Denkfeld", "Scratchpad")} hilfe={t("Unten: Schritte und Denkfeld teilen sich eine Spalte, das Applet wird größer.", "Bottom: steps and scratchpad share one column, giving the applet more space.")}>
            <Wahl
              name={t("Lage des Denkfelds", "Scratchpad position")}
              wert={d.denkfeld}
              optionen={[
                { wert: "rechts", titel: t("Eigene Spalte", "Own column") },
                { wert: "unten", titel: t("Unter den Schritten", "Below steps") },
              ]}
              onWahl={(denkfeld) => aendere({ denkfeld })}
            />
          </Zeile>
          <Zeile name={t("Breite des Applets", "Applet width")} hilfe={t("Im Verhältnis zur Spalte mit den Schritten.", "Relative to the steps column.")}>
            <label className="regler">
              <input
                type="range"
                min={APPLET_BREITE_MIN}
                max={APPLET_BREITE_MAX}
                step={0.1}
                value={d.appletBreite}
                aria-label={t("Breite des Applets", "Applet width")}
                onChange={(e) => aendere({ appletBreite: Number(e.target.value) })}
              />
              <span className="regler-wert">{d.appletBreite.toFixed(1).replace(".", ",")} : 1</span>
            </label>
          </Zeile>
          <SpielerSkizze d={d} t={t} />
        </details>
        <p className="zuruecksetzen">
          <button
            title={t("Alle Darstellungs-Einstellungen auf Standard zurücksetzen", "Reset all appearance settings to defaults")}
            onClick={() => {
              aendere({ ...STANDARD });
              setBearbeiteModus(aufgeloestesThema(STANDARD.thema));
            }}
          >
            {t("Darstellung zurücksetzen", "Reset appearance")}
          </button>
        </p>
      </section>
    </>
  );
}

function SeiteLernen() {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  return (
    <>
      <section id="e-lernen" aria-labelledby="h-lernzeit">
        <h2 id="h-lernzeit">{t("Lernzeit & Tagesziel", "Study time & daily goal")}</h2>
        <Tagesgrenze />
        <LernzeitJeTag />
      </section>
      <section id="e-pausen" aria-labelledby="h-pausen">
        <h2 id="h-pausen">{t("Timer & Pausen", "Timer & breaks")}</h2>
        <PausenEinstellung />
      </section>
      <section id="e-karten" aria-labelledby="h-karten">
        <h2 id="h-karten">{t("Karten (Wiederholen)", "Cards (review)")}</h2>
        <KartenGrenzenEinstellung />
      </section>
      <section id="e-stufen" aria-labelledby="h-stufen">
        <h2 id="h-stufen">
          <Hilfe
            name={t("Stufen", "Levels")}
            text={t(
              "Wie sicher du ein Thema auf dieser Stufe noch weißt, wenn es wiederkommt (Ziel-Behaltensrate). Höher heißt öfter. In den letzten drei Wochen vor der Prüfung gilt mindestens 0,92.",
              "How reliably you should still recall a topic at this level when it returns (target retention). Higher means more frequent reviews. In the last three weeks before an exam, at least 0.92 applies.",
            )}
          >
            {t("Stufen", "Levels")}
          </Hilfe>
        </h2>
        <StufenZahlen />
      </section>
      <section id="e-termine" aria-labelledby="h-termine">
        <h2 id="h-termine">
          <Hilfe
            name={t("Prüfungstermine", "Exam dates")}
            text={t(
              "Kommen aus dem Feld datum im Fach. Ändern geht im Fach selbst.",
              "Taken from the subject's date field. You can edit them inside the subject itself.",
            )}
          >
            {t("Prüfungstermine", "Exam dates")}
          </Hilfe>
        </h2>
        <Pruefungstermine />
      </section>
      <section id="e-heute" aria-labelledby="h-auf-heute">
        <details className="einst-alt">
          <summary id="h-auf-heute" className="klein gedaempft">
            {t(
              "Wetter, Kalender & Nachrichten (derzeit auf Home ausgeblendet)",
              "Weather, calendar & news (currently hidden on Home)",
            )}
          </summary>
          <WetterEinstellung />
          <KalenderEinstellung />
          <NachrichtenEinstellung />
        </details>
      </section>
      <section id="e-zuruecksetzen" aria-labelledby="h-zuruecksetzen">
        <h2 id="h-zuruecksetzen">{t("Lernstand zurücksetzen", "Reset learning progress")}</h2>
        <LernstandZuruecksetzen />
      </section>
    </>
  );
}

function SeiteVerbindungen() {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  return (
    <>
      <VerbindungenEinstellung />
      <ChatGptAnmeldung />
      <section id="e-budget" aria-labelledby="h-budget">
        <h2 id="h-budget">
          <Hilfe
            name={t("Budget", "Budget")}
            text={t(
              "Gesamtgrenze für alle Verbindungen, die je Aufruf kosten. Jede davon kann unter Verbindungen zusätzlich eine eigene Obergrenze haben. Verbindungen ohne Kosten je Aufruf zählen hier nicht.",
              "Overall cap for all pay-per-call connections. Each connection can also have its own limit under Connections. Connections without per-call costs do not count here.",
            )}
          >
            {t("Budget", "Budget")}
          </Hilfe>
        </h2>
        <BudgetEinstellung />
      </section>
    </>
  );
}

function SeiteTutor({ onSeite }: { onSeite: (s: SeiteId) => void }) {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  return (
    <>
      <TutorModelle
        onVerbindungen={() => onSeite("verbindungen")}
        onLiveModus={() => {
          document.getElementById("e-sprache-live")?.scrollIntoView?.();
        }}
      />
      <section id="e-tutor" aria-labelledby="h-tutor">
        <h2 id="h-tutor">{t("Sitzungen", "Sessions")}</h2>
        <TutorStandard />
        <RedemengeEinstellung />
        <Zeile
          name={t("Verbindung", "Connection")}
          hilfe={t(
            "Schlüssel, Abos und welche Verbindung ein Tutor nutzt.",
            "Keys, subscriptions, and which connection a tutor uses.",
          )}
        >
          <button type="button" className="verweis" onClick={() => onSeite("verbindungen")}>
            {t("Unter Verbindungen & MCP", "Under Connections & MCP")}
          </button>
        </Zeile>
      </section>
      <SeiteSprache />
    </>
  );
}

function SeiteUeber({ onSeite, onDatenUpdate }: { onSeite: (s: SeiteId) => void; onDatenUpdate: () => void }) {
  const { vault } = useVault();
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  return (
    <>
      <section id="e-ueber" aria-labelledby="h-ueber">
        <h2 id="h-ueber">{t("Über die App", "About the app")}</h2>
        <VersionInfo />
        <WasIstNeu onSeite={onSeite} />
        <UpdateBereich mitStaenden={false} onSeiteDaten={onDatenUpdate} />
        <BeispielTutorialEinstieg />
      </section>
      <section id="e-geraet" aria-labelledby="h-geraet">
        <h2 id="h-geraet">{t("Vault und Gerät", "Vault and device")}</h2>
        <Zeile
          name={t("Vault-Ordner", "Vault folder")}
          hilfe={t("Alles, was du lernst, liegt in diesem Ordner.", "Everything you study is stored in this folder.")}
        >
          <button type="button" className="verweis" onClick={() => onSeite("dateien")}>
            {t("Wechseln unter Dateien & Daten", "Switch under Files & Data")}
          </button>
        </Zeile>
        <p className="mono pfad" data-testid="vault-pfad">
          {vault.root}
        </p>
        <GeraetEinstellung />
        <Zeile name={t("Format", "Format")} hilfe={t("Version des Datenformats im Vault.", "Version of the vault data format.")}>
          <span className="gedaempft">{t(`Schema ${vault.schema}`, `Schema ${vault.schema}`)}</span>
        </Zeile>
      </section>
      {vault.test && <BrettProbe />}
    </>
  );
}

const CortexWerkstattLazy = lazy(() =>
  import("../gehirn/werkstatt/CortexWerkstatt").then((m) => ({ default: m.CortexWerkstatt })),
);

function SeitenInhalt({
  seite,
  onSeite,
  onDatenUpdate,
  sprache,
}: {
  seite: SeiteId;
  onSeite: (s: SeiteId) => void;
  onDatenUpdate: () => void;
  sprache: AppSprache;
}) {
  switch (seite) {
    case "darstellung":
      return <SeiteDarstellung />;
    case "lernen":
      return (
        <>
          <SeiteLernen />
          <SeiteSchreiben />
        </>
      );
    case "tutor":
      return <SeiteTutor onSeite={onSeite} />;
    case "werkstatt":
      return (
        <Suspense fallback={<p className="klein gedaempft">{uebersetze(sprache, "Lade Tutor-Werkstatt …", "Loading Tutor Workshop …")}</p>}>
          <CortexWerkstattLazy bereich="einstellungen" />
        </Suspense>
      );
    case "verbindungen":
      return (
        <>
          <SeiteVerbindungen />
          <SeiteMcp />
        </>
      );
    case "dateien":
      return (
        <>
          <SeiteDateien />
          <SeiteDaten />
        </>
      );
    case "feedback":
      return <SeiteFeedback />;
    case "ueber":
      return <SeiteUeber onSeite={onSeite} onDatenUpdate={onDatenUpdate} />;
  }
}

export function einstellungenSuche(seite: SeiteId, filter: string, sprache: AppSprache) {
  const nadel = normalisiere(filter.trim());
  const treffer = nadel
    ? SEITEN.filter((s) => {
        const { titel, kurz } = seitenText(s, sprache);
        return (
          enthaelt(normalisiere(titel), nadel) ||
          enthaelt(normalisiere(kurz), nadel) ||
          (s.stichworte?.some((w) => enthaelt(normalisiere(w), nadel)) ?? false)
        );
      })
    : SEITEN;
  // When search yields no hits, never show a non-matching active page above "Keine Treffer" (#1701).
  const seiten = nadel && treffer.length === 0 ? [] : SEITEN.filter((s) => s.id === seite || treffer.includes(s));
  return { nadel, treffer, seiten };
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
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const knoepfe = useRef(new Map<SeiteId, HTMLButtonElement>());
  const sucheRef = useRef<HTMLInputElement>(null);
  const { nadel, treffer, seiten } = einstellungenSuche(seite, filter, sprache);

  function leereSuche() {
    onFilter("");
    sucheRef.current?.focus();
  }

  function onKey(e: KeyboardEvent<HTMLDivElement>) {
    const ziel = seiteFuerTaste(seite, e.key, seiten);
    if (!ziel) return;
    e.preventDefault();
    onSeite(ziel);
    knoepfe.current.get(ziel)?.focus();
  }
  return (
    <aside className="einstellungen-index" aria-label={t("Einstellungsgruppen", "Settings sections")}>
      <h1 className="einstellungen-titel">{APP_WOERTERBUCH.einstellungen[sprache]}</h1>
      <label htmlFor="esuche" className="visuell-verborgen">
        {t("Einstellungen durchsuchen", "Search settings")}
      </label>
      <div className="einstellungen-suche">
        <span className="einstellungen-suche-symbol" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <circle cx="11" cy="11" r="7" />
            <path d="M20 20l-4-4" />
          </svg>
        </span>
        <input
          ref={sucheRef}
          id="esuche"
          type="search"
          placeholder={APP_WOERTERBUCH.suchen[sprache]}
          value={filter}
          onChange={(e) => onFilter(e.target.value)}
          onKeyDown={(e) => {
            // The input method keeps the key (no preventDefault), but its Escape must not close anything around the field.
            if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) {
              if (e.key === "Escape") e.stopPropagation();
              return;
            }
            if (e.key === "Escape" && filter) {
              e.preventDefault();
              e.stopPropagation();
              e.nativeEvent.stopPropagation();
              onFilter("");
            }
          }}
        />
        {filter && (
          <button
            type="button"
            className="einstellungen-suche-leeren"
            aria-label={t("Suche leeren", "Clear search")}
            title={t("Suche leeren", "Clear search")}
            onClick={leereSuche}
          >
            ×
          </button>
        )}
      </div>
      {nadel && treffer.length > 0 && (
        <p className="einstellungen-suche-status" role="status" aria-live="polite">
          {treffer.length === 1
            ? t("1 Abschnitt", "1 section")
            : t(`${treffer.length} Abschnitte`, `${treffer.length} sections`)}
        </p>
      )}
      {seiten.length > 0 && (
        <div role="tablist" aria-orientation="vertical" aria-label={APP_WOERTERBUCH.einstellungen[sprache]} onKeyDown={onKey}>
          {seiten.map((s, idx) => {
            const { titel } = seitenText(s, sprache);
            const vorher = idx > 0 ? seiten[idx - 1].gruppe : undefined;
            const zeigeGruppe = !nadel && s.gruppe && s.gruppe !== vorher;
            return (
              <div key={s.id} className="einstellungen-reiter-eintrag">
                {zeigeGruppe && s.gruppe && (
                  <span className="einstellungen-gruppe-titel" aria-hidden="true">
                    {GRUPPEN_TITEL[s.gruppe][sprache]}
                  </span>
                )}
                <button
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
                    <SymbolBild name={s.symbol} groesse={16} />
                  </span>
                  {titel}
                </button>
              </div>
            );
          })}
        </div>
      )}
      {nadel && treffer.length === 0 && (
        <div className="einstellungen-suche-leer">
          <p className="klein gedaempft" role="status">
            {APP_WOERTERBUCH.keineTreffer[sprache]}
          </p>
          <p className="klein gedaempft">
            {t(`Keine Einstellung für „${filter.trim()}“.`, `No setting for “${filter.trim()}”.`)}
          </p>
          <button type="button" onClick={leereSuche}>
            {t("Suche leeren", "Clear search")}
          </button>
        </div>
      )}
    </aside>
  );
}

export function Einstellungen() {
  const [sprache] = useAppSprache();
  const [seite, setSeite] = useState<SeiteId>(gemerkteSeite);
  const [filter, setFilter] = useState("");
  const [sprungZiel, setSprungZiel] = useState<string | null>(null);
  const spaltenRef = useRef<HTMLDivElement>(null);
  const aktuell = SEITEN.find((s) => s.id === seite) ?? SEITEN[0];
  const aktuellText = seitenText(aktuell, sprache);
  const hatTab = einstellungenSuche(seite, filter, sprache).seiten.some((s) => s.id === seite);

  useEffect(() => {
    merkeSeite(seite);
    // A feedback written here says which page it was about.
    setzeKontext({ ansicht: `einstellungen/${seite}` });
    if (seite !== "dateien") setSprungZiel(null);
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

  // Re-scroll to `#e-update` once asynchronous sections above it (`SeiteDateien`, `SeiteDaten`)
  // finish loading and expand the column, stopping immediately if the user interacts (#1712).
  useEffect(() => {
    if (seite !== "dateien" || !sprungZiel) return;
    let aktiv = true;
    let fokussiert = false;
    let nachlauf = 0;
    const spalten = spaltenRef.current;
    let groesse: ResizeObserver | null = null;
    let dom: MutationObserver | null = null;
    const zumZiel = () => {
      if (!aktiv) return;
      const ziel = document.getElementById(sprungZiel);
      if (!ziel) return;
      ziel.scrollIntoView?.({ block: "start" });
      if (!fokussiert) {
        ziel.focus?.({ preventScroll: true });
        fokussiert = true;
      }
    };
    const nachziehen = () => {
      if (!aktiv) return;
      window.clearTimeout(nachlauf);
      nachlauf = window.setTimeout(zumZiel, 0);
    };
    const beenden = () => {
      aktiv = false;
      window.clearTimeout(nachlauf);
      window.clearTimeout(halt);
      groesse?.disconnect();
      dom?.disconnect();
      setSprungZiel(null);
    };
    zumZiel();
    const halt = window.setTimeout(beenden, 1500);
    groesse = typeof ResizeObserver !== "undefined" && spalten ? new ResizeObserver(nachziehen) : null;
    groesse?.observe(spalten!);
    dom = typeof MutationObserver !== "undefined" && spalten ? new MutationObserver(nachziehen) : null;
    if (spalten) dom?.observe(spalten, { childList: true, subtree: true });
    for (const ev of ["wheel", "pointerdown", "touchstart", "keydown"] as const) {
      window.addEventListener(ev, beenden, { once: true, passive: true });
    }
    return () => {
      aktiv = false;
      window.clearTimeout(nachlauf);
      window.clearTimeout(halt);
      groesse?.disconnect();
      dom?.disconnect();
      for (const ev of ["wheel", "pointerdown", "touchstart", "keydown"] as const) {
        window.removeEventListener(ev, beenden);
      }
    };
  }, [seite, sprungZiel]);

  return (
    <section className="ansicht einstellungen">
      <div className="einstellungen-raster">
        <SeitenNavigation seite={seite} onSeite={setSeite} filter={filter} onFilter={setFilter} />
        <div
          className="einstellungen-inhalt"
          role="tabpanel"
          id="einstellungen-seite"
          aria-labelledby={hatTab ? `tab-${seite}` : undefined}
          aria-label={hatTab ? undefined : aktuellText.titel}
          data-seite={seite}
        >
          <GespeichertRahmen key={seite}>
            <header className="einstellungen-seite-kopf">
              <div className="einstellungen-seite-titel">
                <h2>{aktuellText.titel}</h2>
                <GespeichertKopf />
              </div>
              <p className="einstellungen-untertitel">{aktuellText.kurz}</p>
            </header>
            <div className="einstellungen-spalten" ref={spaltenRef}>
              <SeitenInhalt
                seite={seite}
                onSeite={setSeite}
                onDatenUpdate={() => {
                  setSeite("dateien");
                  setSprungZiel("e-update");
                }}
                sprache={sprache}
              />
            </div>
          </GespeichertRahmen>
        </div>
      </div>
    </section>
  );
}
