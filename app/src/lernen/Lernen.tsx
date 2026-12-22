import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useNavigation, type LernZiel } from "../layout/navigation";
import { parseMeta } from "../applet/protokoll";
import { testFeder } from "../applet/test-applet";
import { mitFeedbackKontext } from "../feedback/spielerKontext";
import { tauriLernApi, type LernApi } from "./api";
import { laufendeLektion, lektionenZumThema, lernpfadSchritt } from "./lernpfad";
import { faecherUebersicht, titelSetzen, type FachZeile } from "../api";
import { steuerungLage, type SteuerLage, type SteuerZiel } from "../steuerung/api";
import { gemischtQueue } from "../steuerung/gemischt";
import { useZielOeffnen, zielKnopf, zielName } from "../steuerung/ziel";
import { naechstesThema, themaNummer } from "../ansichten/faecher-darstellung";
import { Lektionsliste } from "./Lektionsliste";
import { Spieler, type AppletLage, type Empfehlung } from "./Spieler";
import { StartWahl } from "./StartWahl";
import { Steuerung } from "./steuerung";
import type { Voraussetzung } from "../../../typen/Voraussetzung";
import type { LektionKurz, Stufe, Tiefe, TiefeVorschlag } from "./typen";
import "./lernen.css";

/** "E4, Thema 1.2 in Kristallstruktur": where a lesson sits, for the choice before the start. */
export function ortVon(l: LektionKurz, faecher: readonly FachZeile[] | null): string | null {
  for (const f of faecher ?? []) {
    const t = f.themen.find((t) => t.id === l.thema);
    if (!t) continue;
    const nr = themaNummer(t);
    const kapitel = t.kapitel_titel ?? (t.kapitel !== null ? `Kapitel ${t.kapitel}` : null);
    const thema = t.titel.trim() !== l.titel.trim() ? `${nr} ${t.titel}`.trim() : nr;
    const wo = [thema ? `Thema ${thema}` : null, kapitel ? `in ${kapitel}` : null].filter(Boolean).join(" ");
    return [f.kurz ?? f.titel, wo].filter(Boolean).join(", ");
  }
  return null;
}

/**
 * Applet of the vault (`applets/<key>/`). Without `applet.js` there the built-in synthetic
 * test applet stands in for its own key, so the example lesson works out of the box.
 */
export async function ladeApplet(api: LernApi, key: string): Promise<AppletLage> {
  try {
    const daten = await api.applet(key);
    if (daten) return { art: "da", quelle: { meta: parseMeta(daten.meta), codeUrl: api.codeUrl(daten.code) } };
  } catch {
    // A broken meta.json is reported by `lern pruefe`; the lesson runs without the applet.
  }
  return key === testFeder.meta.key ? { art: "da", quelle: testFeder } : { art: "fehlt" };
}

interface Props {
  api?: LernApi;
}

function passtZuGemischt(aktuell: SteuerZiel, lektionId: string, liste: readonly LektionKurz[] | null): boolean {
  if (aktuell.art === "lektion") return aktuell.lektion === lektionId;
  if (aktuell.art === "thema") return !!liste?.some((l) => l.id === lektionId && l.thema === aktuell.thema);
  return false;
}

/**
 * "Lernen": pick a lesson, choose how to learn it (C, H or A), then play it. A running lesson
 * survives switching views.
 */
export function Lernen({ api = tauriLernApi }: Props) {
  const steuerung = useMemo(() => new Steuerung(mitFeedbackKontext(api)), [api]);
  const z = useSyncExternalStore(steuerung.abonniere, steuerung.zustand, steuerung.zustand);
  const gemischt = useSyncExternalStore(gemischtQueue.abonniere, gemischtQueue.zustand, gemischtQueue.zustand);
  const [liste, setListe] = useState<LektionKurz[] | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [waehlen, setWaehlen] = useState(false);
  const [applet, setApplet] = useState<AppletLage>({ art: "laedt" });
  const { lernZiel, alleLektionen, lernpfad, oeffneKnoten } = useNavigation();
  const { weiterGemischt } = useZielOeffnen();
  const [empfehlung, setEmpfehlung] = useState<Empfehlung | null>(null);
  // Set once the core said whether a lesson is running; only then a topic may start one.
  const [fortgesetzt, setFortgesetzt] = useState(false);
  const [zielErledigt, setZielErledigt] = useState<LernZiel | null>(null);
  // The lesson whose start choice is open (C, H or A).
  const [wahl, setWahl] = useState<LektionKurz | null>(null);
  const [faecher, setFaecher] = useState<FachZeile[] | null>(null);
  const [lage, setLage] = useState<SteuerLage | null>(null);
  const [voraus, setVoraus] = useState<Voraussetzung[]>([]);
  // What the plan suggests for the depth, asked when a start choice opens.
  const [tiefeVorschlag, setTiefeVorschlag] = useState<TiefeVorschlag | null>(null);
  const montiertRef = useRef(true);
  const wechselSeqRef = useRef(0);
  const listeSeqRef = useRef(0);

  useEffect(() => {
    montiertRef.current = true;
    return () => {
      montiertRef.current = false;
    };
  }, []);

  useEffect(() => {
    let aktiv = true;
    setFortgesetzt(false);
    void steuerung.fortsetzen().then(() => {
      if (aktiv) setFortgesetzt(true);
    });
    return () => {
      aktiv = false;
      steuerung.beende();
    };
  }, [steuerung]);

  // Opened from a topic in "Fächer": its only lesson asks for the level, several are listed.
  useEffect(() => {
    if (!lernZiel || !liste || !fortgesetzt || zielErledigt === lernZiel) return;
    setZielErledigt(lernZiel);
    const schritt = lernpfadSchritt(lektionenZumThema(liste, lernZiel.thema, lernZiel.lektion), steuerung.zustand().stand, lernZiel.stufe);
    if (schritt.art === "starte") void starteOderWaehle(liste, schritt.id, schritt.stufe);
    else if (schritt.art === "waehle") {
      wechselSeqRef.current += 1;
      setWahl(liste.find((l) => l.id === schritt.id) ?? null);
      setWaehlen(true);
    } else if (schritt.art === "liste") {
      wechselSeqRef.current += 1;
      setWahl(null);
      setWaehlen(true);
    } else {
      // The running lesson itself: back to its player, also from the choice of another lesson.
      weiter();
    }
  }, [lernZiel, liste, fortgesetzt, zielErledigt]);

  // Before the choice of the level: what the path takes for granted and does not sit yet.
  useEffect(() => {
    setVoraus([]);
    if (!wahl || !api.voraussetzungen) return;
    let aktuell = true;
    api.voraussetzungen(wahl.id).then(
      (v) => aktuell && setVoraus(v),
      () => {},
    );
    return () => {
      aktuell = false;
    };
  }, [api, wahl]);

  useEffect(() => {
    setTiefeVorschlag(null);
    if (!wahl || !api.tiefeVorschlag) return;
    let aktuell = true;
    api.tiefeVorschlag().then(
      (v) => aktuell && setTiefeVorschlag(v),
      () => {},
    );
    return () => {
      aktuell = false;
    };
  }, [api, wahl]);

  useEffect(() => {
    let aktuell = true;
    const seq = ++listeSeqRef.current;
    api.lektionen().then(
      (l) => {
        if (aktuell && listeSeqRef.current === seq) setListe(l);
      },
      (e) => {
        if (aktuell && listeSeqRef.current === seq) setFehler(String(e));
      },
    );
    // Chapters are a convenience: without them the list is one plain list.
    faecherUebersicht().then(
      (u) => aktuell && setFaecher(u.faecher),
      () => aktuell && setFaecher([]),
    );
    return () => {
      aktuell = false;
    };
  }, [api]);

  const key = z.stand?.applet ?? null;
  useEffect(() => {
    let aktuell = true;
    setApplet({ art: "laedt" });
    if (key) void ladeApplet(api, key).then((l) => aktuell && setApplet(l));
    return () => {
      aktuell = false;
    };
  }, [api, key, z.stand?.sitzung]);

  // At the end of a lesson: what a result moved up, otherwise the next open topic of the same
  // subject (U10).
  const beendet = z.stand?.ansicht.phase === "beendet";
  const lektionId = z.stand?.lektion;

  useEffect(() => {
    let aktuell = true;
    // Only the block above the list and a better next step hang on it.
    steuerungLage(null).then(
      (l) => aktuell && setLage(l),
      () => {},
    );
    return () => {
      aktuell = false;
    };
  }, [beendet]);

  useEffect(() => {
    setEmpfehlung(null);
    if (!beendet || !lektionId) return;
    if (gemischt && gemischt.rest.length > 0 && passtZuGemischt(gemischt.aktuell, lektionId, liste)) {
      const naechstes = gemischt.rest[0];
      setEmpfehlung({
        titel: zielName(naechstes) ?? zielKnopf(naechstes),
        onStart: () => {
          const seq = ++wechselSeqRef.current;
          void weiterGemischt().then(async (schrittOffen) => {
            if (!montiertRef.current || wechselSeqRef.current !== seq || !schrittOffen) return;
            if (await steuerung.fortsetzen()) {
              if (montiertRef.current && wechselSeqRef.current === seq) weiter();
            }
          });
        },
      });
      return;
    }
    if (!liste) return;
    const thema = liste.find((l) => l.id === lektionId)?.thema;
    if (!thema) return;
    let aktuell = true;
    faecherUebersicht()
      .then((u) => {
        const fach = u.faecher.find((f) => f.themen.some((t) => t.id === thema));
        if (!fach || !aktuell) return;
        const vorn = lage?.uebungen.find((a) => a.vorn && a.lektion !== lektionId && liste.some((l) => l.id === a.lektion));
        if (vorn) {
          setEmpfehlung({
            titel: vorn.titel,
            onStart: () => lernpfad({ thema: vorn.thema ?? "", titel: vorn.titel, lektion: vorn.lektion }),
          });
          return;
        }
        const i = fach.themen.findIndex((t) => t.id === thema);
        // Only recommend a topic that actually has at least one lesson (avoids empty-topic dead end, #1728).
        const mitLektionen = fach.themen.slice(i + 1).filter((t) => lektionenZumThema(liste, t.id).length > 0);
        const naechstes = naechstesThema(mitLektionen);
        if (naechstes) {
          setEmpfehlung({
            titel: `${themaNummer(naechstes)} ${naechstes.titel}`.trim(),
            onStart: () => lernpfad({ thema: naechstes.id, titel: naechstes.titel }),
          });
          return;
        }
        const fallbackAufgabe = lage?.uebungen.find(
          (a) =>
            a.lektion !== lektionId &&
            (!a.thema || fach.themen.some((t) => t.id === a.thema)) &&
            liste.some((l) => l.id === a.lektion),
        );
        if (fallbackAufgabe) {
          setEmpfehlung({
            titel: fallbackAufgabe.titel,
            onStart: () =>
              lernpfad({
                thema: fallbackAufgabe.thema ?? "",
                titel: fallbackAufgabe.titel,
                lektion: fallbackAufgabe.lektion,
              }),
          });
        }
      })
      .catch(() => {});
    return () => {
      aktuell = false;
    };
  }, [beendet, liste, lektionId, lage, gemischt, weiterGemischt, steuerung, lernpfad]);

  // On a refusal the picker stays and shows the core's reason as the one quiet line.
  async function starte(id: string, stufe: Stufe, tiefe?: Tiefe, seq = ++wechselSeqRef.current) {
    if (!montiertRef.current || wechselSeqRef.current !== seq) return;
    if (await steuerung.starte(id, stufe, tiefe)) {
      if (!montiertRef.current || wechselSeqRef.current !== seq) return;
      setWahl(null);
      setWaehlen(false);
    }
  }

  // A topic that starts at a known level still stops at the choice while a prerequisite is shaky.
  async function starteOderWaehle(alle: readonly LektionKurz[], id: string, stufe: Stufe) {
    const seq = ++wechselSeqRef.current;
    const offen = api.voraussetzungen ? await api.voraussetzungen(id).catch(() => []) : [];
    if (!montiertRef.current || wechselSeqRef.current !== seq) return;
    if (offen.length === 0) return starte(id, stufe, undefined, seq);
    setWahl(alle.find((l) => l.id === id) ?? null);
    setWaehlen(true);
  }

  function weiter() {
    wechselSeqRef.current += 1;
    setWahl(null);
    setWaehlen(false);
  }

  const laufend = laufendeLektion(z.stand);
  if (wahl) {
    return (
      <StartWahl
        lektion={wahl}
        ort={ortVon(wahl, faecher)}
        laufend={laufend}
        zeile={z.zeile}
        voraussetzungen={voraus}
        onKnoten={oeffneKnoten}
        tiefeVorschlag={tiefeVorschlag}
        onStart={(stufe, tiefe) => void starte(wahl.id, stufe, tiefe)}
        onWeiter={weiter}
        onZurueck={() => {
          wechselSeqRef.current += 1;
          setWahl(null);
        }}
      />
    );
  }

  // Until the topic is handled, an empty view instead of a list that flashes up and goes.
  // Checked before the player: `fortsetzen()` may report another running lesson before the
  // list is loaded, and its player must not flash up before the topic's list replaces it.
  if (lernZiel && zielErledigt !== lernZiel && !fehler) {
    return (
      <section className="ansicht">
        <h1>Lernen</h1>
        <p className="gedaempft">Lernpfad zu „{lernZiel.titel}“ wird geöffnet …</p>
      </section>
    );
  }
  const laeuft = z.stand && z.stand.ansicht.phase !== "bereit" && !waehlen;
  if (laeuft) {
    return (
      <Spieler
        steuerung={steuerung}
        applet={applet}
        onZurueck={() => {
          wechselSeqRef.current += 1;
          gemischtQueue.leere();
          setWaehlen(true);
        }}
        empfehlung={empfehlung}
      />
    );
  }

  const gezeigt = lernZiel && liste ? lektionenZumThema(liste, lernZiel.thema, lernZiel.lektion) : liste;

  return (
    <section className="ansicht lernen-ansicht">
      <header className="ansicht-kopf">
        <h1>Lernen</h1>
      </header>
      {lernZiel && (
        <p className="lernpfad-filter klein">
          <span>Lektionen zu „{lernZiel.titel}“</span>
          <button
            className="verweis"
            onClick={() => {
              wechselSeqRef.current += 1;
              gemischtQueue.leere();
              alleLektionen();
            }}
          >
            Alle Lektionen
          </button>
        </p>
      )}
      {fehler && <p className="fehler">{fehler}</p>}
      {z.zeile && <p className="gedaempft">{z.zeile}</p>}
      {lernZiel && gezeigt?.length === 0 ? (
        <p className="gedaempft">Zu diesem Thema gibt es noch keine Lektion.</p>
      ) : (
        !fehler && (
          <Lektionsliste
            liste={faecher === null ? null : gezeigt}
            faecher={faecher}
            laufend={laufend}
            onWaehle={(l) => {
              wechselSeqRef.current += 1;
              gemischtQueue.leere();
              setWahl(l);
            }}
            onWeiter={weiter}
            zuerst={lernZiel ? [] : lage?.uebungen.filter((u) => u.vorn)}
            onUmbenennen={async (l, titel) => {
              await titelSetzen("lektion", l.id, titel);
              const seq = ++listeSeqRef.current;
              // Read the lessons again so the new title (and its sort place) shows.
              const neu = await api.lektionen();
              if (montiertRef.current && listeSeqRef.current === seq) setListe(neu);
            }}
          />
        )
      )}
    </section>
  );
}
