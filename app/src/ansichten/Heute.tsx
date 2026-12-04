import { useEffect, useState, type ReactNode } from "react";
import {
  faecherBereit,
  faecherUebersicht,
  heuteLaden,
  type Bereit,
  type Heute as HeuteDaten,
  type Uebersicht,
} from "../api";
import { tauriEingangApi } from "../eingang/api";
import { useUhr } from "../heute-himmel/bewegung";
import { grussText, stundeVon } from "../heute-himmel/szene";
import { useVault } from "../vault";
import { tauriWiederholenApi } from "../wiederholen/api";
import { BisMorgen, Checkout } from "../tag/Checkout";
import { Checkin } from "../tag/Checkin";
import { HomeHeute } from "../tag/Home";
import { PlanSeite } from "../tag/Plan";
import "./heute.css";

const TAGE = ["Sonntag", "Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag"];
const MONATE = [
  "Januar",
  "Februar",
  "März",
  "April",
  "Mai",
  "Juni",
  "Juli",
  "August",
  "September",
  "Oktober",
  "November",
  "Dezember",
];

function heuteText(d: Date): string {
  return `${TAGE[d.getDay()]}, ${d.getDate()}. ${MONATE[d.getMonth()]}`;
}

/**
 * Home, tab "Heute" (0.8.20, S2): check-in while due, then Dein Tag, deadlines, this week and all
 * exams on one page; "Schluss für heute" leads to the check-out and the rest until tomorrow.
 */
export function Heute() {
  const { vault } = useVault();
  const [daten, setDaten] = useState<Uebersicht | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [heute, setHeute] = useState<HeuteDaten | null>(null);
  const [bereit, setBereit] = useState<Record<string, Bereit>>({});
  const [karten, setKarten] = useState(0);
  const [vorschlaege, setVorschlaege] = useState(0);
  const [abendOffen, setAbendOffen] = useState(false);
  const [reiter, setReiter] = useState<"heute" | "plan">("heute");
  const uhr = useUhr();
  const uhrStunde = stundeVon(uhr);

  useEffect(() => {
    let aktuell = true;
    setAbendOffen(false);
    faecherUebersicht().then(
      (u) => aktuell && setDaten(u),
      (e) => aktuell && setFehler(String(e)),
    );
    heuteLaden().then(
      (h) => aktuell && setHeute(h),
      () => {},
    );
    faecherBereit().then(
      (b) => aktuell && setBereit(b),
      () => {},
    );
    tauriWiederholenApi.heute().then(
      (r) => aktuell && setKarten(r.karten.length),
      () => {},
    );
    tauriEingangApi.stand().then(
      (s) => aktuell && setVorschlaege(s.vorschlaege.length),
      () => {},
    );
    return () => {
      aktuell = false;
    };
  }, [vault.root]);

  const inRuhe = Boolean(heute?.ruhe);
  const zeigeSchlussKnopf = Boolean(daten) && !fehler && !inRuhe && !abendOffen;

  const seite = (inhalt: ReactNode) => (
    <section className="ansicht heute">
      <header className="heute-kopf">
        <div className="heute-kopf-zeile">
          <div>
            <p className="heute-tag gedaempft">{heuteText(uhr)}</p>
            <h1>{grussText(uhrStunde)}</h1>
          </div>
          {zeigeSchlussKnopf && (
            <button type="button" data-testid="schluss-fuer-heute" onClick={() => setAbendOffen(true)}>
              Schluss für heute
            </button>
          )}
        </div>
      </header>
      <div className="fach-reiter home-reiter" role="tablist" aria-label="Home">
        {(["heute", "plan"] as const).map((r) => (
          <button key={r} type="button" role="tab" data-testid={`reiter-${r}`} aria-selected={reiter === r} onClick={() => setReiter(r)}>
            {r === "heute" ? "Heute" : "Plan"}
          </button>
        ))}
      </div>
      {inhalt}
    </section>
  );

  if (fehler) return seite(<p className="fehler">Die Cortexe konnten nicht gelesen werden: {fehler}</p>);
  if (!daten) return seite(<p className="gedaempft">Dein Stand wird gelesen …</p>);
  // Check-in, check-out and the rest after it stand on their own sheet, without Home's header.
  if (inRuhe) return <BisMorgen />;
  if (abendOffen) {
    return (
      <Checkout
        datum={heuteText(uhr)}
        faecher={daten.faecher}
        onAbbrechen={() => setAbendOffen(false)}
        onFertig={() => {
          setAbendOffen(false);
          setHeute((alt) => (alt ? { ...alt, ruhe: true } : alt));
        }}
      />
    );
  }
  if (heute?.checkin_faellig) {
    return (
      <Checkin
        datum={heuteText(uhr)}
        faecher={daten.faecher}
        // Read anew: the core now holds the chosen day.
        onFertig={() => void heuteLaden().then(setHeute, () => {})}
      />
    );
  }

  if (reiter === "plan") return seite(<PlanSeite faecher={daten.faecher} fristen={heute?.fristen ?? []} />);
  if (!heute) return seite(<p className="gedaempft">Dein Stand wird gelesen …</p>);

  return seite(
    <HomeHeute
      heute={heute}
      faecher={daten.faecher}
      bereit={bereit}
      karten={karten}
      vorschlaege={vorschlaege}
      onGeaendert={async () => setHeute(await heuteLaden())}
    />,
  );
}
