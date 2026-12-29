import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { TutorAngebot } from "../../../../typen/TutorAngebot";
import type { TutorAufgabe } from "../../../../typen/TutorAufgabe";
import type { TutorKnotenZeile } from "../../../../typen/TutorKnotenZeile";
import type { TutorMaterial } from "../../../../typen/TutorMaterial";
import { PdfFenster, type PdfSprung } from "../../ansichten/PdfFenster";
import { Abbildung } from "../../bild/Abbildung";
import { useNotizNavigation } from "../../layout/navigation";
import { Denkfeld } from "../../lernen/Denkfeld";
import { Markdown } from "../../markdown/Markdown";
import { ModellZeile } from "../ModellZeile";
import { AntwortKopierKnopf } from "../TutorAntwort";
import { TutorApplet } from "../TutorPanel";
import { DiagnoseFeedback } from "../DiagnoseFeedback";
import { AbschlussCheck, ErwartungsHinweis } from "../AbschlussCheck";
import type { SitzungsAnsicht, TutorGehirnbild } from "./api";
import { artVon } from "./arten";
import { BudgetLink } from "./BudgetLink";
import { kosten, naechsterSchritt, type GefuehrtSteuerung, type GefuehrtZustand } from "./steuerung";

const STAND_TEXT = { besucht: "erledigt", aktuell: "jetzt", kommend: "kommt noch" } as const;
const LEERE_ANGEBOTE: TutorAngebot[] = [];

/** Label of the thinking field in the part of the session. */
export function feldTitel(a: SitzungsAnsicht): string {
  if (a.phase === "plan") return "Änderungswunsch oder Rückfrage";
  if (a.phase === "frage") return "Deine Frage";
  if (a.teil === "vorhersagen") return "Deine Vorhersage";
  return "Deine Antwort";
}

/** What the one button says when the tutor is due. It never fires by itself. */
export function zugKnopf(a: SitzungsAnsicht, fehlgeschlagen: boolean): string {
  if (fehlgeschlagen) return "Noch einmal versuchen";
  if (a.nachrichten.length === 0) return "Erste Frage holen";
  return "Antwort des Tutors holen";
}

/** "Claude-Abo · Opus 5.5": what the last turn ran on, before the first one what the next will. */
export function verbindungText(z: Pick<GefuehrtZustand, "verbindung" | "stand">, a: Pick<SitzungsAnsicht, "modell" | "verbindung">): string | null {
  if (z.verbindung) return z.verbindung;
  if (!z.stand?.verbindung) return null;
  // Avoid flashing the previous/default connection before the session's own stand finishes loading.
  if (a.verbindung && z.stand.verbindung_id && z.stand.verbindung_id !== a.verbindung) return null;
  const modell = z.stand.modelle.find((m) => m.id === a.modell)?.name.replace(/^Claude /, "") ?? a.modell;
  return `${z.stand.verbindung} · ${modell}`;
}

interface Props {
  steuerung: GefuehrtSteuerung;
  z: GefuehrtZustand;
  ansicht: SitzungsAnsicht;
  onZurueck: () => void;
}

/** One guided session as a chat: the conversation scrolls, what is due now stays at the bottom. */
export function Sitzung({ steuerung, z, ansicht: a, onZurueck }: Props) {
  const laeuft = z.live !== null;
  const beendbar = a.phase !== "ende";
  const [beenden, setBeenden] = useState(false);
  const [sprung, setSprung] = useState<PdfSprung | null>(null);
  const zeigeEnde = beendbar && (beenden || a.phase === "rueckblick");
  const unten = useRef<HTMLDivElement>(null);
  const zeigeSeite = useCallback((seite: number) => setSprung((s) => ({ seite, nr: (s?.nr ?? 0) + 1 })), []);
  const angeboteNach = useMemo(() => {
    const map = new Map<number, TutorAngebot[]>();
    for (const x of a.angebote) {
      const liste = map.get(x.nach);
      if (liste) liste.push(x);
      else map.set(x.nach, [x]);
    }
    return map;
  }, [a.angebote]);

  // Like any chat: what just arrived is in view, throttled to one scroll per frame during streaming.
  useEffect(() => {
    const scrolle = () => unten.current?.scrollIntoView?.({ block: "nearest" });
    if (typeof requestAnimationFrame !== "function") {
      scrolle();
      return;
    }
    const rahmen = requestAnimationFrame(scrolle);
    return () => cancelAnimationFrame(rahmen);
  }, [a.nachrichten.length, z.live, a.aufgabe?.hinweise.length, a.aufgabe?.loesung]);

  return (
    <section className="ansicht gefuehrt gefuehrt-sitzung" aria-labelledby="gefuehrt-sitzung-titel">
      <nav className="brotkrumen klein" aria-label="Pfad">
        <button className="verweis" onClick={onZurueck}>
          Tutor
        </button>
        <span aria-hidden="true">/</span>
        <span aria-current="page">{artVon(a.modus).name}</span>
      </nav>
      <header className="gefuehrt-kopf">
        <h1 id="gefuehrt-sitzung-titel">{a.thema}</h1>
        <p className="klein gedaempft" data-testid="sitzungskosten">
          {kosten(a.kosten_usd)}
        </p>
        {verbindungText(z, a) && (
          <p className="klein gedaempft" data-testid="sitzung-verbindung">
            {verbindungText(z, a)}
          </p>
        )}
      </header>
      {a.quellen.length > 0 && (
        <p className="klein gedaempft">{`Stützt sich auf: ${a.quellen.map((q) => q.titel).join(", ")}`}</p>
      )}
      {a.pdf && <p className="klein gedaempft">{`Quelle: ${a.pdf.titel}`}</p>}
      {a.modus !== "quelle" && <GehirnAnzeige key={a.id} steuerung={steuerung} />}
      <ErwartungsHinweis />
      {a.plan.length > 0 && (
        <ol className="gefuehrt-plan" aria-label="Plan">
          {a.plan.map((s, i) => (
            <li key={i} data-stand={s.stand}>
              <div className="gefuehrt-plan-titel">
                <Markdown text={s.titel} />
              </div>
              {s.ziel && (
                <div className="gefuehrt-plan-ziel klein gedaempft">
                  <Markdown text={s.ziel} />
                </div>
              )}
              <span className="klein gedaempft"> ({STAND_TEXT[s.stand]})</span>
            </li>
          ))}
        </ol>
      )}

      <ol className="gefuehrt-verlauf">
        {a.nachrichten.map((n, i) => (
          <Nachricht
            key={`sitzung-${a.id}-${i}`}
            n={n}
            nachrichtId={`sitzung-${a.id}-${i}`}
            phase={a.phase}
            modus={a.modus}
            brettId={a.id}
            angebote={angeboteNach.get(i + 1) ?? LEERE_ANGEBOTE}
            onSeite={zeigeSeite}
          />
        ))}
        {laeuft && (
          <li data-rolle="tutor" aria-live="polite" aria-busy="true">
            {z.live ? <Markdown text={z.live} latexKlammern streaming /> : <p className="gedaempft">…</p>}
          </li>
        )}
        {!laeuft && <ModellZeile meldung={z.meldung} />}
      </ol>

      {sprung && a.pdf?.datei && (
        <div className="gefuehrt-pdf">
          <button className="verweis klein" onClick={() => setSprung(null)}>
            PDF schließen
          </button>
          <PdfFenster datei={a.pdf.datei} seite={sprung.seite} sprung={sprung} onFehler={() => setSprung(null)} />
        </div>
      )}

      {a.aufgabe && <Aufgabenkarte key={a.aufgabe.id} aufgabe={a.aufgabe} laeuft={laeuft} steuerung={steuerung} />}
      {a.phase === "ende" && <Abschluss ansicht={a} steuerung={steuerung} laeuft={laeuft} />}
      <div ref={unten} />

      <div className="gefuehrt-eingabe">
        <p className="gefuehrt-naechstes klein" role="status" data-testid="naechstes">
          {naechsterSchritt(a, z)}
        </p>
        {z.zeile && (
          <p className={z.stopp ? "gefuehrt-stopp" : "fehler klein"} role="alert">
            {z.zeile} {z.stopp && <BudgetLink />}
          </p>
        )}

        {laeuft && z.stand?.abbrechbar && (
          <button type="button" onClick={() => steuerung.abbrechen()}>
            Abbrechen
          </button>
        )}

        {a.zug_offen && !laeuft && !z.stopp && (
          <button className="primaer" onClick={() => void steuerung.hole("weiter")}>
            {zugKnopf(a, z.zeile !== null)}
          </button>
        )}

        {a.phase === "plan" && !a.zug_offen && !laeuft && (
          <div className="gefuehrt-knoepfe">
            <button className="primaer" onClick={() => void steuerung.planOk()}>
              Plan passt, los
            </button>
          </div>
        )}

        {a.eingabe_moeglich && !zeigeEnde && <Lehrfeld steuerung={steuerung} ansicht={a} laeuft={laeuft} />}

        {a.phase === "ueben" && !laeuft && (!a.aufgabe || a.aufgabe.abgeschlossen) && (
          <Neue ansicht={a} steuerung={steuerung} />
        )}

        {zeigeEnde && <Ende steuerung={steuerung} laeuft={laeuft} onAbbruch={a.phase === "rueckblick" ? null : () => setBeenden(false)} />}
        {beendbar && !zeigeEnde && !laeuft && (
          <button className="verweis gefuehrt-beenden" onClick={() => setBeenden(true)}>
            Sitzung beenden
          </button>
        )}
      </div>
    </section>
  );
}

const Nachricht = memo(function Nachricht({
  n,
  nachrichtId,
  phase,
  modus,
  brettId,
  angebote,
  onSeite,
}: {
  n: SitzungsAnsicht["nachrichten"][number];
  nachrichtId: string;
  phase: string;
  modus: SitzungsAnsicht["modus"];
  brettId: string;
  angebote: TutorAngebot[];
  onSeite: (seite: number) => void;
}) {
  return (
    <li data-rolle={n.rolle}>
      {n.rolle === "lernender" ? (
        <p className="gefuehrt-eigen">
          {n.text}
          {n.sicherheit !== null && <span className="klein gedaempft">{` (Sicherheit ${n.sicherheit} %)`}</span>}
        </p>
      ) : (
        <>
          <Markdown text={n.text} latexKlammern />
          {n.text && <AntwortKopierKnopf text={n.text} />}
          {n.seiten.length > 0 && (
            <div className="gefuehrt-seiten">
              {n.seiten.map((s) => (
                <button key={s} className="gefuehrt-seite" onClick={() => onSeite(s)}>
                  {`Seite ${s}`}
                </button>
              ))}
            </div>
          )}
          {modus === "quelle" && n.seiten.length === 0 && (
            <p className="klein gedaempft">Ohne belegte Seite. Prüf das selbst nach.</p>
          )}
          {angebote.map((x) => (
            <AngebotKnopf key={x.ziel} angebot={x} />
          ))}
          <DiagnoseFeedback
            key={nachrichtId}
            nachrichtId={nachrichtId}
            nachrichtText={n.text}
            phase={phase}
            modus={modus}
            brettId={brettId}
          />
        </>
      )}
    </li>
  );
});

/** Applet or image the tutor offered: from the vault, and opened only by the learner. */
function AngebotKnopf({ angebot: x }: { angebot: TutorAngebot }) {
  const [offen, setOffen] = useState(false);
  const ziel = x.ziel.slice(x.ziel.indexOf(":") + 1);
  const name = x.art === "applet" ? "Applet" : "Bild";
  return (
    <div className="gefuehrt-angebot">
      <button onClick={() => setOffen((o) => !o)}>{offen ? `${name} schließen` : `${name} zeigen: ${x.titel}`}</button>
      {offen &&
        (x.art === "applet" ? (
          <TutorApplet eintrag={{ key: ziel, titel: x.titel }} stufe="C" />
        ) : (
          <Abbildung pfad={ziel} text={x.titel} />
        ))}
    </div>
  );
}

function Liste({ titel, knoten }: { titel: string; knoten: TutorKnotenZeile[] }) {
  if (knoten.length === 0) return null;
  return (
    <p className="klein">
      <span className="gedaempft">{`${titel}: `}</span>
      {knoten.map((k) => k.titel).join(", ")}
    </p>
  );
}

/** Says what the tutor was told, in words and without numbers. Nothing is read before it opens. */
function GehirnAnzeige({ steuerung }: { steuerung: GefuehrtSteuerung }) {
  const [bild, setBild] = useState<TutorGehirnbild | null | undefined>(undefined);

  function auf(offen: boolean) {
    if (offen && bild === undefined) void steuerung.gehirnbild().then(setBild);
  }

  const leer =
    bild !== undefined &&
    (bild === null ||
      (bild.sitzt.length === 0 &&
        bild.wackelig.length === 0 &&
        bild.fehlt.length === 0 &&
        bild.voraussetzungen.length === 0 &&
        bild.hakt.length === 0 &&
        bild.muster.length === 0));

  return (
    <details className="gefuehrt-gehirn klein" onToggle={(e) => auf(e.currentTarget.open)}>
      <summary className="gedaempft">Was der Tutor über dich weiß</summary>
      {bild === undefined && <p className="gedaempft">Wird gelesen …</p>}
      {leer && <p className="gedaempft">Dazu steht noch nichts im Gehirn. Er fragt dich direkt.</p>}
      {bild && !leer && (
        <div className="stapel">
          <Liste titel="Sitzt" knoten={bild.sitzt} />
          <Liste titel="Wackelt" knoten={bild.wackelig} />
          <Liste titel="Fehlt noch" knoten={bild.fehlt} />
          <Liste titel="Voraussetzungen, die nicht sitzen" knoten={bild.voraussetzungen} />
          {bild.hakt.map((h) => (
            <p key={h.titel}>
              <span className="gedaempft">{`Hakt bei ${h.titel}: `}</span>
              {h.gruende.join(" ")}
            </p>
          ))}
          {bild.muster.map((m) => (
            <p key={m} className="gedaempft">
              {m}
            </p>
          ))}
          <Material material={bild.material} />
        </div>
      )}
    </details>
  );
}

function Material({ material }: { material: TutorMaterial[] }) {
  if (material.length === 0) return null;
  return <p className="gedaempft">{`Passt dazu im Vault: ${material.map((m) => m.titel).join(", ")}`}</p>;
}

function Lehrfeld({ steuerung, ansicht, laeuft }: { steuerung: GefuehrtSteuerung; ansicht: SitzungsAnsicht; laeuft: boolean }) {
  const [text, setText] = useState("");
  const [sicherheit, setSicherheit] = useState<number | null>(null);
  const feld = useRef<HTMLTextAreaElement>(null);
  const quelle = ansicht.phase === "frage";

  // The reply is there: the next word is the learner's.
  useEffect(() => {
    if (!laeuft) feld.current?.focus();
  }, [laeuft]);

  async function sende(weissNicht: boolean) {
    // A refused input keeps its text, so nothing typed is lost.
    if (await steuerung.sende(weissNicht ? "" : text, weissNicht ? null : sicherheit, weissNicht)) {
      setText("");
      setSicherheit(null);
    }
  }

  return (
    <div className="gefuehrt-feld">
      <Denkfeld
        titel={feldTitel(ansicht)}
        wert={text}
        onWert={setText}
        onAbschicken={() => void sende(false)}
        sicherheit={sicherheit}
        onSicherheit={quelle ? undefined : setSicherheit}
        deaktiviert={laeuft}
        feldRef={feld}
        enterSendet
        knopf="Senden"
      />
      {ansicht.phase !== "plan" && !quelle && (
        <button disabled={laeuft} onClick={() => void sende(true)}>
          Weiß ich nicht
        </button>
      )}
    </div>
  );
}

/** A task with its ladder. Hint and solution stay greyed out until an attempt was made. */
export function Aufgabenkarte({
  aufgabe: t,
  laeuft,
  steuerung,
}: {
  aufgabe: TutorAufgabe;
  laeuft: boolean;
  steuerung: GefuehrtSteuerung;
}) {
  const [text, setText] = useState("");
  const [sicherheit, setSicherheit] = useState<number | null>(null);

  async function sende(weissNicht: boolean) {
    if (await steuerung.versuch(weissNicht ? "" : text, weissNicht ? null : sicherheit, weissNicht)) {
      setText("");
      setSicherheit(null);
    }
  }

  const naechster = t.hinweise.length + 1;
  const hinweisGeht = t.hinweis_moeglich || t.hinweis_live;
  return (
    <article className="karte stapel gefuehrt-aufgabe" aria-label="Aufgabe">
      <p className="etikett">
        {t.quelle === "eigen" ? "Deine Aufgabe" : "Aufgabe"}
        {t.quelle === "tutor" && <span className="status status-hilfe gefuehrt-ungeprueft">ungeprüft</span>}
      </p>
      <Markdown text={t.text} />
      {t.hinweise.length > 0 && (
        <ol className="gefuehrt-hinweise" aria-label="Geöffnete Hinweise">
          {t.hinweise.map((h, i) => (
            <li key={i}>
              <Markdown text={h} />
            </li>
          ))}
        </ol>
      )}
      {t.loesung !== null && (
        <div className="gefuehrt-loesung">
          <p className="etikett">{t.loesung_vom_tutor ? "Lösung vom Tutor (ungeprüft)" : "Lösung"}</p>
          <Markdown text={t.loesung} />
        </div>
      )}
      {t.bewertung && <p className="klein gedaempft">{`Urteil des Tutors: ${t.bewertung}`}</p>}
      {!t.abgeschlossen && (
        <div className="gefuehrt-feld">
          <Denkfeld
            titel="Dein Versuch"
            wert={text}
            onWert={setText}
            onAbschicken={() => void sende(false)}
            sicherheit={sicherheit}
            onSicherheit={setSicherheit}
            deaktiviert={laeuft}
            knopf="Versuch abgeben"
          />
        </div>
      )}
      <div className="gefuehrt-knoepfe">
        {!t.abgeschlossen && (
          <button disabled={laeuft} onClick={() => void sende(true)}>
            Weiß ich nicht
          </button>
        )}
        {naechster <= t.hinweise_gesamt && !t.abgeschlossen && (
          <button
            disabled={laeuft || !hinweisGeht}
            onClick={() => void (t.hinweis_live ? steuerung.hole("hinweis") : steuerung.aktion({ art: "hinweis" }))}
          >
            {`Hinweis ${naechster} von ${t.hinweise_gesamt}`}
          </button>
        )}
        {t.loesung === null && (
          <button
            disabled={laeuft || !t.loesung_moeglich}
            onClick={() => void (t.loesung_live ? steuerung.hole("loesung") : steuerung.aktion({ art: "loesung" }))}
          >
            {t.loesung_live ? "Lösung vom Tutor (ungeprüft)" : "Lösung zeigen"}
          </button>
        )}
      </div>
      {t.versuche === 0 && <p className="klein gedaempft">Hinweise und Lösung gibt es nach deinem ersten Versuch.</p>}
    </article>
  );
}

/** Where the next task comes from. Asking the tutor is a paid call, so it says so by its label. */
function Neue({ ansicht, steuerung }: { ansicht: SitzungsAnsicht; steuerung: GefuehrtSteuerung }) {
  const begleiten = ansicht.modus === "begleiten";
  return (
    <div className="stapel">
      {begleiten && <EigeneAufgabe steuerung={steuerung} />}
      <div className="gefuehrt-knoepfe">
        {(!begleiten || ansicht.vault_aufgaben > 0) && (
          <button
            className={ansicht.vault_aufgaben > 0 && !begleiten ? "primaer" : undefined}
            disabled={ansicht.vault_aufgaben === 0}
            onClick={() => void steuerung.aktion({ art: "vault_aufgabe" })}
          >
            {ansicht.vault_aufgaben > 0 ? `Aufgabe aus dem Vault (${ansicht.vault_aufgaben})` : "Keine Aufgabe im Vault"}
          </button>
        )}
        {!begleiten && <button onClick={() => void steuerung.hole("neue_aufgabe")}>Neue Aufgabe vom Tutor (ungeprüft)</button>}
      </div>
    </div>
  );
}

/** The task as it stands on the sheet; a solution, if there is one, stays hidden until the attempt. */
function EigeneAufgabe({ steuerung }: { steuerung: GefuehrtSteuerung }) {
  const [text, setText] = useState("");
  const [loesung, setLoesung] = useState("");

  async function legeAn() {
    const ok = await steuerung.aktion({ art: "eigene_aufgabe", text, loesung: loesung.trim() || null });
    if (ok) {
      setText("");
      setLoesung("");
    }
  }

  return (
    <div className="gefuehrt-feld">
      <Denkfeld titel="Die Aufgabe, wie sie auf dem Blatt steht" wert={text} onWert={setText} onAbschicken={() => void legeAn()} knopf="Aufgabe übernehmen" />
      <details className="klein">
        <summary className="gedaempft">Du hast die Lösung? Sie bleibt bis nach deinem Versuch verdeckt.</summary>
        <textarea
          className="denkfeld-eingabe"
          aria-label="Lösung der Aufgabe"
          rows={3}
          spellCheck={false}
          value={loesung}
          onChange={(e) => setLoesung(e.target.value)}
        />
      </details>
    </div>
  );
}

function Ende({
  steuerung,
  laeuft,
  onAbbruch,
}: {
  steuerung: GefuehrtSteuerung;
  laeuft: boolean;
  onAbbruch: (() => void) | null;
}) {
  const [text, setText] = useState("");
  return (
    <div className="gefuehrt-feld">
      <Denkfeld
        titel="Die Kernaussage in deinen eigenen Worten"
        wert={text}
        onWert={setText}
        onAbschicken={() => void steuerung.aktion({ art: "beenden", kernaussage: text })}
        deaktiviert={laeuft}
        knopf="Sitzung beenden"
      />
      {onAbbruch && (
        <button className="verweis" onClick={onAbbruch}>
          Doch weitermachen
        </button>
      )}
    </div>
  );
}

function Abschluss({ ansicht: a, steuerung, laeuft }: { ansicht: SitzungsAnsicht; steuerung: GefuehrtSteuerung; laeuft: boolean }) {
  const { oeffneNotiz } = useNotizNavigation();
  return (
    <div className="karte stapel" data-testid="abschluss">
      <p className="etikett">{a.modus === "extern" ? "Zusammenfassung (Claude)" : "Deine Kernaussage"}</p>
      <Markdown text={a.kernaussage ?? ""} />
      <AbschlussCheck key={a.id} brettId={a.id} titel={a.thema} kern={a.kernaussage} modus="sitzung" />
      {a.seite ? (
        <button onClick={() => oeffneNotiz(a.seite!.id)}>Seite in den Notizen öffnen</button>
      ) : (
        a.seite_moeglich && (
          <>
            <button disabled={laeuft} onClick={() => void steuerung.hole("seite")}>
              Seite für die Notizen schreiben lassen
            </button>
            <p className="klein gedaempft">
              Der Tutor fasst die Sitzung zusammen, mit Formeln und verknüpft mit Fach, Themen und Knoten. Deine Kernaussage bleibt wörtlich stehen.
            </p>
          </>
        )
      )}
      {a.vorschlaege.length > 0 && (
        <>
          <p className="etikett">Knoten-Vorschläge im Eingang</p>
          <ul className="gefuehrt-pfade">
            {a.vorschlaege.map((v) => (
              <li key={v.pfad}>{v.titel}</li>
            ))}
          </ul>
          <p className="klein gedaempft">
            {`Sie zählen erst, wenn du sie bestätigst, und die Kernaussage schreibst du dort selbst. Alle zusammen wären etwa ${a.last_vorschlaege_min} Minuten mehr Wiederholung im ersten Monat.`}
          </p>
        </>
      )}
      {a.vorschlaege_moeglich && (
        <>
          <button disabled={laeuft} onClick={() => void steuerung.hole("vorschlaege")}>
            Knoten vorschlagen lassen
          </button>
          <p className="klein gedaempft">
            {`Höchstens 7 Vorschläge landen im Eingang, nichts geht ohne dich ins Gehirn. Bestätigst du alle, sind das etwa ${a.last_moeglich_min} Minuten mehr Wiederholung im ersten Monat.`}
          </p>
        </>
      )}
    </div>
  );
}
