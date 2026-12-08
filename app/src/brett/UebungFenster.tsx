import { useEffect, useMemo, useRef, useState } from "react";
import { lektionApi, type LektionVorbereitet, type LektionWo } from "./lektion";
import { alleDateien, art, geplant, name, Schritt, useVorbereiten, Wahl } from "./LektionFenster";
import { KettenZeichen } from "./KettenZeichen";
import { uebungApi } from "./uebung";
import { ketteApi, ketteStore, OHNE_BRETT, type KettenThema } from "./uebung-kette";
import { Dialog } from "../design/Dialog";
import { spiel } from "../dev/spiel/spiel";
import { useVariante } from "../dev/Variante";
import { LektionModellwahl, type LektionModell } from "../tutor/frei/modellwahl.platz";
import type { LektionQuelle } from "../../../typen/LektionQuelle";
import type { UebungWunsch } from "../../../typen/UebungWunsch";
import "./lektion.css";
import { SymbolBild, type SymbolName } from "../design/SymbolBild";
import "./uebung-kette.css";

const SEITEN = ["Blatt", "Aufgaben", "Start"] as const;

type Welche = "alle" | "diese";
const WELCHE: [Welche, string][] = [
  ["alle", "Alle"],
  ["diese", "Nur einzelne"],
];
const DAVOR: ["nein" | "ja", string][] = [
  ["nein", "Gleich rechnen"],
  ["ja", "Erst die Theorie"],
];
// Dev variant "teil: 2" (8. 12.): the same choices said more plainly, with a sign each.
const DAVOR_NEU: ["nein" | "ja", string][] = [
  ["nein", "▶ Direkt zur Aufgabe"],
  ["ja", "📖 Erst kurz die Theorie dazu"],
];
const RECHNEN_NEU: ["ja" | "nein", string][] = [
  ["ja", "✍ Ich rechne, der Tutor hilft"],
  ["nein", "👁 Der Tutor rechnet vor"],
];
const RECHNEN: ["ja" | "nein", string][] = [
  ["ja", "Ich rechne selbst"],
  ["nein", "Nur den Weg zeigen"],
];

/** What the two kinds of exercise are, in a line under the head. */
const ERKLAERT = {
  blatt: "Du rechnest die Aufgaben eines Blatts, der Tutor begleitet dich.",
  kette: "Ohne Blatt: Du übst ein Thema in drei Stufen, der Tutor stellt die Aufgaben.",
};

/** 7. 12.: the way of each kind as three small pictures with arrows, so it reads at a glance. */
const WEG: Record<"blatt" | "kette", [SymbolName, string][]> = {
  blatt: [
    ["aufgaben", "Blatt wählen"],
    ["stift", "Du rechnest"],
    ["tutor", "Tutor hilft"],
  ],
  kette: [
    ["formel", "1. Formel"],
    ["ziel", "2. Ansatz"],
    ["aufgaben", "3. Neue Aufgabe"],
  ],
};

function Weg({ modus }: { modus: "blatt" | "kette" }) {
  return (
    <ol className="uebung-weg" aria-label="So läuft es">
      {WEG[modus].map(([bild, text]) => (
        <li key={text}>
          <SymbolBild name={bild} groesse={26} />
          <span>{text}</span>
        </li>
      ))}
    </ol>
  );
}

const anzahl = (n: number) => (n === 1 ? "1 Aufgabe" : `${n} Aufgaben`);

/** "1, 3" or "1 und 3" → [1, 3]: the numbers of the tasks on the sheet. */
export const nummern = (text: string): number[] => [...new Set((text.match(/\d+/g) ?? []).map(Number).filter((n) => n > 0))];

/**
 * The window "Übung starten" (0.7, A7; entwuerfe/v0.7/ablaeufe, "Übung"): pages Blatt, Aufgaben,
 * Start, like the lesson's window. Los reads the sheet and plans tasks and parts (K6) until
 * "Bereit"; Go makes the new whiteboard, its dots big a task, small a part, and starts the first.
 */
export function UebungFenster({ wo, brett = null, schluessel }: { wo: LektionWo; brett?: string | null; schluessel?: string }) {
  const [modus, setModus] = useState<"blatt" | "kette">("blatt");
  const [kettenThemen, setKettenThemen] = useState<KettenThema[] | null>(null);
  const [kettenThema, setKettenThema] = useState<string | null>(null);
  const [startetKette, setStartetKette] = useState(false);
  // A run brought back by the header (VH1) opens on its last page.
  const [seite, setSeite] = useState(wo.wieder ? 2 : 0);
  const [cortex, setCortex] = useState<string | null>(wo.cortex ?? null);
  const [liste, setListe] = useState<LektionQuelle[] | null>(null);
  const [blatt, setBlatt] = useState<string | null>(null);
  const [suche, setSuche] = useState("");
  const [welche, setWelche] = useState<Welche>("alle");
  const [diese, setDiese] = useState("");
  const [theorie, setTheorie] = useState(wo.theorie ?? false);
  const [selbst, setSelbst] = useState(true);
  // T6n: model and thinking level for this exercise only, as the lesson's (MW1).
  const [modell, setModell] = useState<LektionModell | null>(null);
  const { lauf, setLauf, fehler, setFehler, zu, ablegen, klein, abbrechen, los, go, zeilen, gemerkt, setGemerkt } = useVorbereiten<UebungWunsch>(
    { ...uebungApi, vorbereiten: (w, k, s, g, a, v) => uebungApi.vorbereiten(w, k, s, g, a, v, modell) },
    "Übung",
    wo.wieder,
    schluessel,
  );
  useEffect(() => {
    let aus = false;
    (async () => {
      const a = await lektionApi.start(wo);
      const dateien = a.quellen.length ? a.quellen : await alleDateien();
      if (aus) return;
      setCortex(a.cortex);
      setListe(dateien);
      // Started at a sheet, that one; the lesson would tick every source of the Cortex, a sheet is one.
      setBlatt(wo.datei ?? null);
    })().catch((e) => aus || setFehler(String(e)));
    return () => {
      aus = true;
    };
  }, [wo.datei, wo.cortex]);

  useEffect(() => {
    if (modus !== "kette") return;
    let aus = false;
    ketteApi
      .themen(cortex)
      .then((t) => {
        if (aus) return;
        setKettenThemen(t);
        setKettenThema((alt) => (alt && t.some((x) => x.thema === alt) ? alt : (t[0]?.thema ?? null)));
      })
      .catch((e) => aus || setFehler(String(e)));
    return () => {
      aus = true;
    };
  }, [modus, cortex]);

  async function starteKette() {
    if (!kettenThema || startetKette) return;
    // Dev walk-through: nothing real starts, it goes on with its next step.
    if (import.meta.env.DEV && spiel.zustand()) return spiel.weiter();
    setStartetKette(true);
    setFehler(null);
    try {
      await ketteStore.starte(kettenThema, brett);
      zu();
    } catch (e) {
      setFehler(String(e));
    } finally {
      setStartetKette(false);
    }
  }

  const anfrage = suche.trim().toLowerCase();
  const sichtbar = useMemo(() => (liste ?? []).filter((q) => !anfrage || q.pfad.toLowerCase().includes(anfrage)), [liste, anfrage]);
  const neu = useVariante("teil", 2, ["wie bisher", "ohne bei PDF"]) === 1;
  // neu: one field only, empty means all.
  const aufgaben = (neu ? diese.trim() : welche === "diese") ? nummern(diese) : [];
  const wunsch: UebungWunsch | null = blatt ? { cortex, blatt, aufgaben, theorie_zuerst: theorie, selbst } : null;
  const blattName = liste?.find((q) => q.datei === blatt);
  const fehlt = !wunsch || ((neu ? !!diese.trim() : welche === "diese") && !aufgaben.length);

  const liest = lauf?.art === "liest" || lauf?.art === "go";
  const gehe = (i: number) => {
    setSeite(i);
    if (i < 2) {
      setLauf(null);
      setGemerkt(undefined);
    }
  };
  // A run brought back keeps his wish of then (VH1).
  const wunschLos = gemerkt ?? wunsch;
  const haupt =
    seite < 2
      ? { text: "Weiter", aus: seite === 0 ? !wunsch : fehlt, tu: () => gehe(seite + 1) }
      : lauf?.art === "bereit"
        ? { text: "Go", aus: false, tu: () => void go(wunschLos!, lauf.v) }
        : lauf?.art === "liest"
          ? // MN1: while it runs, the button says it may go into the background.
            { text: "Minimieren", aus: false, tu: ablegen }
          : { text: "Los", aus: liest || (fehlt && !gemerkt), tu: () => void los(wunschLos!) };

  const zusammen = [
    blattName ? name(blattName.pfad) : "",
    aufgaben.length ? `Aufgabe ${aufgaben.join(", ")}` : "alle Aufgaben",
    DAVOR[theorie ? 1 : 0][1],
    RECHNEN[selbst ? 0 : 1][1],
  ]
    .filter(Boolean)
    .join(" · ");
  // Go keeps the lines of the preparation in sight; its own line runs below them.
  const bereit = useRef<LektionVorbereitet | null>(null);
  if (lauf?.art === "bereit") bereit.current = lauf.v;
  else if (lauf?.art !== "go") bereit.current = null;
  const v = lauf?.art === "bereit" ? lauf.v : null;
  const fertig = bereit.current;
  const gefunden = lauf?.art === "liest" ? geplant(lauf.text) : 0;
  const teile = fertig?.plan.schritte.reduce((n, s) => n + (s.teile?.length ?? 0), 0) ?? 0;

  return (
    <Dialog className="lektion-fenster" label="Übung starten" groesseMerken="uebung" onSchliessen={ablegen} versteckt={klein} portal>
      <header className="lektion-kopf">
        <h2>Übung starten</h2>
        <div className="auswahl uebung-modus" role="group" aria-label="Art der Übung">
          <button type="button" aria-pressed={modus === "blatt"} disabled={liest || startetKette} onClick={() => setModus("blatt")}>
            Blatt rechnen
          </button>
          <button type="button" aria-pressed={modus === "kette"} disabled={liest || startetKette} onClick={() => setModus("kette")}>
            Thema mit Karten
          </button>
        </div>
        <button type="button" className="mit-symbol" aria-label="Schließen" onClick={ablegen}>
          ×
        </button>
      </header>
      <Weg modus={modus} />
      <p className="lektion-erklaert">{ERKLAERT[modus]}</p>
      {modus === "kette" ? (
        <>
          <div className="lektion-rumpf">
            <div className="lektion-seite">
              <p className="lektion-titel">Deine Themen auf „muss ich wirklich können“</p>
              {kettenThemen === null && !fehler && <p className="gedaempft">Themen werden geladen …</p>}
              {kettenThemen !== null && kettenThemen.length === 0 && (
                <p className="gedaempft">
                  Noch kein Thema da. Stell im Cortex ein Thema auf „muss ich wirklich können“, dann kannst du es hier üben.
                </p>
              )}
              <ul className="lektion-quellen">
                {(kettenThemen ?? []).map((t) => (
                  <li key={t.thema}>
                    <label className={kettenThema === t.thema ? "kette-thema-zeile gewaehlt" : "kette-thema-zeile"}>
                      <input
                        type="radio"
                        name="KettenThema"
                        checked={kettenThema === t.thema}
                        onChange={() => setKettenThema(t.thema)}
                      />
                      <span className="kette-thema-name">
                        {t.titel}
                        <small>
                          {t.fach} · {t.offen === 0 ? "alles geschafft" : `${t.offen} fällig`}
                        </small>
                      </span>
                      <KettenZeichen stand={t.stand} />
                    </label>
                  </li>
                ))}
              </ul>
              {!brett && <p className="gedaempft">{OHNE_BRETT}</p>}
              {fehler && (
                <p className="fehler" role="alert">
                  {fehler}
                </p>
              )}
            </div>
          </div>
          <footer className="lektion-fuss">
            <button type="button" onClick={zu}>
              Abbrechen
            </button>
            <button
              type="button"
              className="primaer"
              disabled={!kettenThema || !brett || startetKette}
              onClick={() => void starteKette()}
            >
              Runde starten
            </button>
          </footer>
        </>
      ) : (
        <>
      <div className="lektion-rumpf">
        <ol className="lektion-schiene" aria-label="Seiten">
          {SEITEN.map((t, i) => (
            <li key={t} aria-current={i === seite ? "step" : undefined}>
              <button type="button" disabled={liest || (i > 0 && !wunsch) || (i > 1 && fehlt)} onClick={() => gehe(i)}>
                {i + 1}&nbsp; {t}
              </button>
            </li>
          ))}
        </ol>
        <div className="lektion-seite">
          {seite === 0 && (
            <>
              {/* 7. 12.: first what is chosen, plain; changing it is optional and comes below. */}
              {blatt && (
                <div className="uebung-gewaehlt" aria-label="Ausgewählt">
                  <p className="lektion-titel">Ausgewählt</p>
                  <p className="uebung-gewaehlt-name" title={blattName?.pfad ?? blatt}>
                    {blattName ? name(blattName.pfad) : blatt}
                    {blattName && <small> {art(blattName.pfad)}</small>}
                  </p>
                </div>
              )}
              <p className="lektion-titel">
                {blatt ? "Anderes Blatt wählen (optional)" : cortex ? `Blatt wählen, in diesem Cortex: ${cortex}` : "Blatt wählen"}
              </p>
              <input
                type="search"
                className="lektion-suche"
                placeholder="⌕  Blatt suchen"
                aria-label="Blatt suchen"
                autoFocus={!blatt}
                value={suche}
                onChange={(e) => setSuche(e.target.value)}
              />
              {liste === null && !fehler && <p className="gedaempft">Blätter werden gesucht …</p>}
              {liste !== null && sichtbar.length === 0 && <p className="gedaempft">{anfrage ? "Keine passende Datei." : "Kein Blatt gefunden."}</p>}
              <ul className="lektion-quellen">
                {sichtbar
                  .filter((q) => q.datei !== blatt)
                  .map((q) => (
                    <li key={q.datei}>
                      <label className="lektion-quelle">
                        <input type="radio" name="Blatt" checked={false} onChange={() => setBlatt(q.datei)} />
                        <span title={q.pfad}>{name(q.pfad)}</span>
                        <small>{art(q.pfad)}</small>
                      </label>
                    </li>
                  ))}
              </ul>
            </>
          )}
          {seite === 1 && (
            <>
              {neu ? (
                <label className="lektion-titel" htmlFor="uebung-diese">
                  Welche Aufgaben? (leer = alle)
                </label>
              ) : (
                <Wahl titel="Welche Aufgaben?" werte={WELCHE} wert={welche} onWahl={setWelche} />
              )}
              {(neu || welche === "diese") && (
                <input id="uebung-diese" type="text" aria-label="Nummern der Aufgaben" autoFocus value={diese} placeholder="1, 3" onChange={(e) => setDiese(e.target.value)} />
              )}
              <Wahl titel={neu ? "Theorie davor?" : "Womit anfangen?"} werte={neu ? DAVOR_NEU : DAVOR} wert={theorie ? "ja" : "nein"} onWahl={(w) => setTheorie(w === "ja")} />
              <Wahl titel="Wer rechnet?" werte={neu ? RECHNEN_NEU : RECHNEN} wert={selbst ? "ja" : "nein"} onWahl={(w) => setSelbst(w === "ja")} />
              <fieldset className="lektion-wahl">
                <legend>{neu ? "Übungsmodell" : "Modell"}</legend>
                <LektionModellwahl wert={modell} onWahl={setModell} was="Übung" />
              </fieldset>
            </>
          )}
          {seite === 2 && (
            <>
              <p>{zusammen}</p>
              {lauf && (
                <ol className="lektion-schritte" role="status" aria-label="Vorbereiten">
                  {/* VH1: the core's fixed steps; the guessed lines only where the core has none. */}
                  {zeilen.length > 0 &&
                    zeilen
                      .filter((z) => z.stand !== "offen")
                      .map((z) =>
                        z.stand === "fertig" ? (
                          <Schritt key={z.schritt} fertig>
                            {z.text}
                          </Schritt>
                        ) : (
                          <Schritt key={z.schritt}>{gefunden && z.schritt === "planen" ? `${z.text}: ${anzahl(gefunden)} gefunden …` : `${z.text} …`}</Schritt>
                        ),
                      )}
                  {!zeilen.length &&
                    (fertig?.gelesen ?? (lauf.art === "liest" ? lauf.gelesen : [])).map((g) => (
                      <Schritt key={g} fertig>
                        {g}
                      </Schritt>
                    ))}
                  {lauf.art === "liest" && !zeilen.length && (
                    <Schritt>
                      {lauf.aktion
                        ? `${lauf.aktion} …`
                        : gefunden
                          ? `${anzahl(gefunden)} gefunden, er plant weiter …`
                          : lauf.gelesen.length
                            ? "Aufgaben werden gesucht …"
                            : "Das Blatt wird gelesen …"}
                    </Schritt>
                  )}
                  {fertig && (
                    <Schritt fertig>
                      „{fertig.plan.titel}“ geplant: {anzahl(fertig.plan.schritte.length)}
                      {teile ? `, ${teile} Teilaufgaben` : ""}
                    </Schritt>
                  )}
                  {v && (
                    <Schritt fertig>
                      <b className="lektion-bereit">Bereit.</b>
                    </Schritt>
                  )}
                  {lauf.art === "go" && <Schritt>Das Whiteboard wird angelegt …</Schritt>}
                </ol>
              )}
              {lauf?.art === "liest" && (
                <p className="lektion-weiter">Läuft weiter, ich sage Bescheid. Mit „Minimieren“ geht das Fenster weg, oben in der Leiste holst du es zurück.</p>
              )}
            </>
          )}
          {fehler && (
            <p className="fehler" role="alert">
              {fehler}
            </p>
          )}
        </div>
      </div>
      <footer className="lektion-fuss">
        {/* The cross only puts the window away while he prepares; this stops it. */}
        {lauf && (
          <button type="button" className="lektion-abbrechen" disabled={lauf.art === "go"} onClick={lauf.art === "liest" ? abbrechen : zu}>
            Abbrechen
          </button>
        )}
        <button type="button" disabled={seite === 0 || liest} onClick={() => gehe(seite - 1)}>
          Zurück
        </button>
        <button type="button" className="primaer" disabled={haupt.aus} onClick={haupt.tu}>
          {haupt.text}
        </button>
      </footer>
        </>
      )}
    </Dialog>
  );
}
