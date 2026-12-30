import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { TutorAngebot } from "../../../../typen/TutorAngebot";
import type { TutorAufgabe } from "../../../../typen/TutorAufgabe";
import type { TutorKnotenZeile } from "../../../../typen/TutorKnotenZeile";
import type { TutorMaterial } from "../../../../typen/TutorMaterial";
import { PdfFenster, type PdfSprung } from "../../ansichten/PdfFenster";
import { Abbildung } from "../../bild/Abbildung";
import { leseAppSprache, uebersetze, useAppSprache, type AppSprache } from "../../einstellungen/appSprache";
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
const STAND_TEXT_EN = { besucht: "done", aktuell: "now", kommend: "upcoming" } as const;
const LEERE_ANGEBOTE: TutorAngebot[] = [];

function standText(stand: keyof typeof STAND_TEXT, sprache: AppSprache): string {
  return sprache === "en" ? STAND_TEXT_EN[stand] : STAND_TEXT[stand];
}

/** Label of the thinking field in the part of the session. */
export function feldTitel(a: SitzungsAnsicht, sprache: AppSprache = leseAppSprache()): string {
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  if (a.phase === "plan") return t("Änderungswunsch oder Rückfrage", "Change request or follow-up question");
  if (a.phase === "frage") return t("Deine Frage", "Your question");
  if (a.teil === "vorhersagen") return t("Deine Vorhersage", "Your prediction");
  return t("Deine Antwort", "Your answer");
}

/** What the one button says when the tutor is due. It never fires by itself. */
export function zugKnopf(a: SitzungsAnsicht, fehlgeschlagen: boolean, sprache: AppSprache = leseAppSprache()): string {
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  if (fehlgeschlagen) return t("Noch einmal versuchen", "Try again");
  if (a.nachrichten.length === 0) return t("Erste Frage holen", "Get first question");
  return t("Antwort des Tutors holen", "Get tutor reply");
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
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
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
      <nav className="brotkrumen klein" aria-label={t("Pfad", "Breadcrumb")}>
        <button className="verweis" onClick={onZurueck}>
          Tutor
        </button>
        <span aria-hidden="true">/</span>
        <span aria-current="page">{artVon(a.modus, sprache).name}</span>
      </nav>
      <header className="gefuehrt-kopf">
        <h1 id="gefuehrt-sitzung-titel">{a.thema}</h1>
        <p className="klein gedaempft" data-testid="sitzungskosten">
          {kosten(a.kosten_usd, sprache)}
        </p>
        {verbindungText(z, a) && (
          <p className="klein gedaempft" data-testid="sitzung-verbindung">
            {verbindungText(z, a)}
          </p>
        )}
      </header>
      {a.quellen.length > 0 && (
        <p className="klein gedaempft">
          {t(
            `Stützt sich auf: ${a.quellen.map((q) => q.titel).join(", ")}`,
            `Based on: ${a.quellen.map((q) => q.titel).join(", ")}`,
          )}
        </p>
      )}
      {a.pdf && <p className="klein gedaempft">{t(`Quelle: ${a.pdf.titel}`, `Source: ${a.pdf.titel}`)}</p>}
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
              <span className="klein gedaempft"> ({standText(s.stand, sprache)})</span>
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
            {t("PDF schließen", "Close PDF")}
          </button>
          <PdfFenster datei={a.pdf.datei} seite={sprung.seite} sprung={sprung} onFehler={() => setSprung(null)} />
        </div>
      )}

      {a.aufgabe && <Aufgabenkarte key={a.aufgabe.id} aufgabe={a.aufgabe} laeuft={laeuft} steuerung={steuerung} />}
      {a.phase === "ende" && <Abschluss ansicht={a} steuerung={steuerung} laeuft={laeuft} />}
      <div ref={unten} />

      <div className="gefuehrt-eingabe">
        <p className="gefuehrt-naechstes klein" role="status" data-testid="naechstes">
          {naechsterSchritt(a, z, sprache)}
        </p>
        {z.zeile && (
          <p className={z.stopp ? "gefuehrt-stopp" : "fehler klein"} role="alert">
            {z.zeile} {z.stopp && <BudgetLink />}
          </p>
        )}

        {laeuft && z.stand?.abbrechbar && (
          <button type="button" onClick={() => steuerung.abbrechen()}>
            {t("Abbrechen", "Cancel")}
          </button>
        )}

        {a.zug_offen && !laeuft && !z.stopp && (
          <button className="primaer" onClick={() => void steuerung.hole("weiter")}>
            {zugKnopf(a, z.zeile !== null, sprache)}
          </button>
        )}

        {a.phase === "plan" && !a.zug_offen && !laeuft && (
          <div className="gefuehrt-knoepfe">
            <button className="primaer" onClick={() => void steuerung.planOk()}>
              {t("Plan passt, los", "Plan looks good, let's go")}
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
            {t("Sitzung beenden", "End session")}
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
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  return (
    <li data-rolle={n.rolle}>
      {n.rolle === "lernender" ? (
        <p className="gefuehrt-eigen">
          {n.text}
          {n.sicherheit !== null && (
            <span className="klein gedaempft">
              {t(` (Sicherheit ${n.sicherheit} %)`, ` (confidence ${n.sicherheit}%)`)}
            </span>
          )}
        </p>
      ) : (
        <>
          <Markdown text={n.text} latexKlammern />
          {n.text && <AntwortKopierKnopf text={n.text} />}
          {n.seiten.length > 0 && (
            <div className="gefuehrt-seiten">
              {n.seiten.map((s) => (
                <button key={s} className="gefuehrt-seite" onClick={() => onSeite(s)}>
                  {t(`Seite ${s}`, `Page ${s}`)}
                </button>
              ))}
            </div>
          )}
          {modus === "quelle" && n.seiten.length === 0 && (
            <p className="klein gedaempft">{t("Ohne belegte Seite. Prüf das selbst nach.", "Without a cited page. Verify this yourself.")}</p>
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
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const [offen, setOffen] = useState(false);
  const ziel = x.ziel.slice(x.ziel.indexOf(":") + 1);
  const nameDe = x.art === "applet" ? "Applet" : "Bild";
  const nameEn = x.art === "applet" ? "applet" : "image";
  return (
    <div className="gefuehrt-angebot">
      <button onClick={() => setOffen((o) => !o)}>
        {offen
          ? t(`${nameDe} schließen`, `Close ${nameEn}`)
          : t(`${nameDe} zeigen: ${x.titel}`, `Show ${nameEn}: ${x.titel}`)}
      </button>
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
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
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
      <summary className="gedaempft">{t("Was der Tutor über dich weiß", "What the tutor knows about you")}</summary>
      {bild === undefined && <p className="gedaempft">{t("Wird gelesen …", "Loading …")}</p>}
      {leer && (
        <p className="gedaempft">
          {t(
            "Dazu steht noch nichts im Gehirn. Er fragt dich direkt.",
            "Nothing in the brain for this yet. It will ask you directly.",
          )}
        </p>
      )}
      {bild && !leer && (
        <div className="stapel">
          <Liste titel={t("Sitzt", "Solid")} knoten={bild.sitzt} />
          <Liste titel={t("Wackelt", "Shaky")} knoten={bild.wackelig} />
          <Liste titel={t("Fehlt noch", "Missing")} knoten={bild.fehlt} />
          <Liste titel={t("Voraussetzungen, die nicht sitzen", "Prerequisites not yet solid")} knoten={bild.voraussetzungen} />
          {bild.hakt.map((h) => (
            <p key={h.titel}>
              <span className="gedaempft">{t(`Hakt bei ${h.titel}: `, `Stuck on ${h.titel}: `)}</span>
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
  const [sprache] = useAppSprache();
  if (material.length === 0) return null;
  return (
    <p className="gedaempft">
      {uebersetze(
        sprache,
        `Passt dazu im Vault: ${material.map((m) => m.titel).join(", ")}`,
        `Matching in vault: ${material.map((m) => m.titel).join(", ")}`,
      )}
    </p>
  );
}

function Lehrfeld({ steuerung, ansicht, laeuft }: { steuerung: GefuehrtSteuerung; ansicht: SitzungsAnsicht; laeuft: boolean }) {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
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
        titel={feldTitel(ansicht, sprache)}
        wert={text}
        onWert={setText}
        onAbschicken={() => void sende(false)}
        sicherheit={sicherheit}
        onSicherheit={quelle ? undefined : setSicherheit}
        deaktiviert={laeuft}
        feldRef={feld}
        enterSendet
        knopf={t("Senden", "Send")}
      />
      {ansicht.phase !== "plan" && !quelle && (
        <button disabled={laeuft} onClick={() => void sende(true)}>
          {t("Weiß ich nicht", "I don't know")}
        </button>
      )}
    </div>
  );
}

/** A task with its ladder. Hint and solution stay greyed out until an attempt was made. */
export function Aufgabenkarte({
  aufgabe: a,
  laeuft,
  steuerung,
}: {
  aufgabe: TutorAufgabe;
  laeuft: boolean;
  steuerung: GefuehrtSteuerung;
}) {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const [text, setText] = useState("");
  const [sicherheit, setSicherheit] = useState<number | null>(null);

  async function sende(weissNicht: boolean) {
    if (await steuerung.versuch(weissNicht ? "" : text, weissNicht ? null : sicherheit, weissNicht)) {
      setText("");
      setSicherheit(null);
    }
  }

  const naechster = a.hinweise.length + 1;
  const hinweisGeht = a.hinweis_moeglich || a.hinweis_live;
  return (
    <article className="karte stapel gefuehrt-aufgabe" aria-label={t("Aufgabe", "Task")}>
      <p className="etikett">
        {a.quelle === "eigen" ? t("Deine Aufgabe", "Your task") : t("Aufgabe", "Task")}
        {a.quelle === "tutor" && <span className="status status-hilfe gefuehrt-ungeprueft">{t("ungeprüft", "unverified")}</span>}
      </p>
      <Markdown text={a.text} />
      {a.hinweise.length > 0 && (
        <ol className="gefuehrt-hinweise" aria-label={t("Geöffnete Hinweise", "Opened hints")}>
          {a.hinweise.map((h, i) => (
            <li key={i}>
              <Markdown text={h} />
            </li>
          ))}
        </ol>
      )}
      {a.loesung !== null && (
        <div className="gefuehrt-loesung">
          <p className="etikett">
            {a.loesung_vom_tutor
              ? t("Lösung vom Tutor (ungeprüft)", "Tutor solution (unverified)")
              : t("Lösung", "Solution")}
          </p>
          <Markdown text={a.loesung} />
        </div>
      )}
      {a.bewertung && (
        <p className="klein gedaempft">{t(`Urteil des Tutors: ${a.bewertung}`, `Tutor's assessment: ${a.bewertung}`)}</p>
      )}
      {!a.abgeschlossen && (
        <div className="gefuehrt-feld">
          <Denkfeld
            titel={t("Dein Versuch", "Your attempt")}
            wert={text}
            onWert={setText}
            onAbschicken={() => void sende(false)}
            sicherheit={sicherheit}
            onSicherheit={setSicherheit}
            deaktiviert={laeuft}
            knopf={t("Versuch abgeben", "Submit attempt")}
          />
        </div>
      )}
      <div className="gefuehrt-knoepfe">
        {!a.abgeschlossen && (
          <button disabled={laeuft} onClick={() => void sende(true)}>
            {t("Weiß ich nicht", "I don't know")}
          </button>
        )}
        {naechster <= a.hinweise_gesamt && !a.abgeschlossen && (
          <button
            disabled={laeuft || !hinweisGeht}
            onClick={() => void (a.hinweis_live ? steuerung.hole("hinweis") : steuerung.aktion({ art: "hinweis" }))}
          >
            {t(`Hinweis ${naechster} von ${a.hinweise_gesamt}`, `Hint ${naechster} of ${a.hinweise_gesamt}`)}
          </button>
        )}
        {a.loesung === null && (
          <button
            disabled={laeuft || !a.loesung_moeglich}
            onClick={() => void (a.loesung_live ? steuerung.hole("loesung") : steuerung.aktion({ art: "loesung" }))}
          >
            {a.loesung_live
              ? t("Lösung vom Tutor (ungeprüft)", "Tutor solution (unverified)")
              : t("Lösung zeigen", "Show solution")}
          </button>
        )}
      </div>
      {a.versuche === 0 && (
        <p className="klein gedaempft">
          {t("Hinweise und Lösung gibt es nach deinem ersten Versuch.", "Hints and solution unlock after your first attempt.")}
        </p>
      )}
    </article>
  );
}

/** Where the next task comes from. Asking the tutor is a paid call, so it says so by its label. */
function Neue({ ansicht, steuerung }: { ansicht: SitzungsAnsicht; steuerung: GefuehrtSteuerung }) {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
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
            {ansicht.vault_aufgaben > 0
              ? t(`Aufgabe aus dem Vault (${ansicht.vault_aufgaben})`, `Task from vault (${ansicht.vault_aufgaben})`)
              : t("Keine Aufgabe im Vault", "No task in vault")}
          </button>
        )}
        {!begleiten && (
          <button onClick={() => void steuerung.hole("neue_aufgabe")}>
            {t("Neue Aufgabe vom Tutor (ungeprüft)", "New task from tutor (unverified)")}
          </button>
        )}
      </div>
    </div>
  );
}

/** The task as it stands on the sheet; a solution, if there is one, stays hidden until the attempt. */
function EigeneAufgabe({ steuerung }: { steuerung: GefuehrtSteuerung }) {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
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
      <Denkfeld
        titel={t("Die Aufgabe, wie sie auf dem Blatt steht", "The task as written on the sheet")}
        wert={text}
        onWert={setText}
        onAbschicken={() => void legeAn()}
        knopf={t("Aufgabe übernehmen", "Use task")}
      />
      <details className="klein">
        <summary className="gedaempft">
          {t(
            "Du hast die Lösung? Sie bleibt bis nach deinem Versuch verdeckt.",
            "Have the solution? It stays hidden until after your attempt.",
          )}
        </summary>
        <textarea
          className="denkfeld-eingabe"
          aria-label={t("Lösung der Aufgabe", "Task solution")}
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
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const [text, setText] = useState("");
  return (
    <div className="gefuehrt-feld">
      <Denkfeld
        titel={t("Die Kernaussage in deinen eigenen Worten", "The key takeaway in your own words")}
        wert={text}
        onWert={setText}
        onAbschicken={() => void steuerung.aktion({ art: "beenden", kernaussage: text })}
        deaktiviert={laeuft}
        knopf={t("Sitzung beenden", "End session")}
      />
      {onAbbruch && (
        <button className="verweis" onClick={onAbbruch}>
          {t("Doch weitermachen", "Keep going")}
        </button>
      )}
    </div>
  );
}

function Abschluss({ ansicht: a, steuerung, laeuft }: { ansicht: SitzungsAnsicht; steuerung: GefuehrtSteuerung; laeuft: boolean }) {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const { oeffneNotiz } = useNotizNavigation();
  return (
    <div className="karte stapel" data-testid="abschluss">
      <p className="etikett">
        {a.modus === "extern" ? t("Zusammenfassung (Claude)", "Summary (Claude)") : t("Deine Kernaussage", "Your key takeaway")}
      </p>
      <Markdown text={a.kernaussage ?? ""} />
      <AbschlussCheck key={a.id} brettId={a.id} titel={a.thema} kern={a.kernaussage} modus="sitzung" />
      {a.seite ? (
        <button onClick={() => oeffneNotiz(a.seite!.id)}>{t("Seite in den Notizen öffnen", "Open page in notes")}</button>
      ) : (
        a.seite_moeglich && (
          <>
            <button disabled={laeuft} onClick={() => void steuerung.hole("seite")}>
              {t("Seite für die Notizen schreiben lassen", "Generate page for notes")}
            </button>
            <p className="klein gedaempft">
              {t(
                "Der Tutor fasst die Sitzung zusammen, mit Formeln und verknüpft mit Fach, Themen und Knoten. Deine Kernaussage bleibt wörtlich stehen.",
                "The tutor summarizes the session with formulas and links to subject, topics, and nodes. Your key takeaway stays verbatim.",
              )}
            </p>
          </>
        )
      )}
      {a.vorschlaege.length > 0 && (
        <>
          <p className="etikett">{t("Knoten-Vorschläge im Eingang", "Node suggestions in inbox")}</p>
          <ul className="gefuehrt-pfade">
            {a.vorschlaege.map((v) => (
              <li key={v.pfad}>{v.titel}</li>
            ))}
          </ul>
          <p className="klein gedaempft">
            {t(
              `Sie zählen erst, wenn du sie bestätigst, und die Kernaussage schreibst du dort selbst. Alle zusammen wären etwa ${a.last_vorschlaege_min} Minuten mehr Wiederholung im ersten Monat.`,
              `They only count once you confirm them, and you write the key takeaway yourself. Together they add about ${a.last_vorschlaege_min} minutes of review in the first month.`,
            )}
          </p>
        </>
      )}
      {a.vorschlaege_moeglich && (
        <>
          <button disabled={laeuft} onClick={() => void steuerung.hole("vorschlaege")}>
            {t("Knoten vorschlagen lassen", "Suggest nodes")}
          </button>
          <p className="klein gedaempft">
            {t(
              `Höchstens 7 Vorschläge landen im Eingang, nichts geht ohne dich ins Gehirn. Bestätigst du alle, sind das etwa ${a.last_moeglich_min} Minuten mehr Wiederholung im ersten Monat.`,
              `At most 7 suggestions go to the inbox; nothing enters the brain without you. Confirming all adds about ${a.last_moeglich_min} minutes of review in the first month.`,
            )}
          </p>
        </>
      )}
    </div>
  );
}
