import { useEffect, useState } from "react";
import { KartenListe } from "../ansichten/KartenListe";
import { artText, faelligHeute } from "../ansichten/karten-liste";
import { useNavigation } from "../layout/navigation";
import { Markdown } from "../markdown/Markdown";
import { tauriFreiApi, type FreiApi } from "../tutor/frei/api";
import { wiederholenFach, type KartenZeile } from "../wiederholen/api";
import {
  tauriKartenSeiteApi,
  type KartenSeiteApi,
  type KartenVorschlag,
  type Sortierung,
  type ZumVerbessern,
  type ZumVerbessernSeite,
} from "./fachApi";
import "./fach.css";

// "Karten" (0.8.20, S5; docs/entwurf/v0.8.20/semesterplan/index.html, "Karten"): what is due
// today, the cards he marked to improve with the tutor's new versions, and the list behind three
// buttons. Sorting and the check of a new version are the core's (F3); the tutor only formulates.

const SORTIERT: { wert: Sortierung; text: string }[] = [
  { wert: "faellig", text: "fällig zuerst" },
  { wert: "thema", text: "nach Thema" },
  { wert: "wackelig", text: "wackelig zuerst" },
  { wert: "neueste", text: "neueste zuerst" },
];
const AUF_EINMAL = [15, 30, 0];

/** Today as the list compares it, `YYYY-MM-DD` in local time. */
export function heuteIso(jetzt = new Date()): string {
  const zwei = (n: number) => String(n).padStart(2, "0");
  return `${jetzt.getFullYear()}-${zwei(jetzt.getMonth() + 1)}-${zwei(jetzt.getDate())}`;
}

function Verbessern({
  v,
  vorschlag,
  onEntscheiden,
}: {
  v: ZumVerbessern;
  vorschlag: KartenVorschlag | undefined;
  onEntscheiden: (v: ZumVerbessern, felder: Record<string, string> | null) => void;
}) {
  const geaendert = vorschlag ? v.vorher.felder.filter((f) => vorschlag.felder[f.name] !== undefined && vorschlag.felder[f.name] !== f.wert) : [];
  return (
    <li className="verbessern" data-testid="zum-verbessern">
      <span className="verbessern-kopf">
        <Markdown text={v.karte.frage} />
        <span className="klein gedaempft">„{v.grund}“</span>
      </span>
      {vorschlag &&
        (geaendert.length === 0 ? (
          <p className="klein gedaempft">Der Tutor ändert an dieser Karte nichts.</p>
        ) : (
          geaendert.map((f) => (
            <div key={f.name} className="verbessern-feld">
              <span className="klein gedaempft">{f.titel}</span>
              <div className="verbessern-vorher" aria-label={`${f.titel} vorher`}>
                <Markdown text={f.wert} />
              </div>
              <div className="verbessern-nachher" aria-label={`${f.titel} nachher`}>
                <Markdown text={vorschlag.felder[f.name]} />
              </div>
            </div>
          ))
        ))}
      {vorschlag?.fehler && (
        <p className="klein fehler" role="alert">
          {vorschlag.fehler}
        </p>
      )}
      {v.vorher.gesperrt && <p className="klein gedaempft">{v.vorher.gesperrt}</p>}
      <p className="zeile">
        {vorschlag && !vorschlag.fehler && geaendert.length > 0 && (
          <button className="primaer" onClick={() => onEntscheiden(v, vorschlag.felder)}>
            Übernehmen
          </button>
        )}
        <button onClick={() => onEntscheiden(v, null)}>Lassen</button>
      </p>
    </li>
  );
}

export function FachKarten({
  fachId,
  alle,
  onGeaendert,
  api = tauriKartenSeiteApi,
  frei = tauriFreiApi,
}: {
  fachId: string;
  /** All cards of the subject, unsorted: for "fällig" and the kinds to choose from. */
  alle: readonly KartenZeile[];
  /** After a change: read `alle` again. */
  onGeaendert: () => void;
  api?: KartenSeiteApi;
  frei?: FreiApi;
}) {
  const { geheZu } = useNavigation();
  const [nach, setNach] = useState<Sortierung>("faellig");
  const [art, setArt] = useState("");
  const [stueck, setStueck] = useState(15);
  const [zeilen, setZeilen] = useState<KartenZeile[] | null>(null);
  const [verbessern, setVerbessern] = useState<ZumVerbessernSeite | null>(null);
  const [vorschlaege, setVorschlaege] = useState<KartenVorschlag[]>([]);
  const [denkt, setDenkt] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const heute = heuteIso();

  useEffect(() => {
    let lebt = true;
    api.geordnet(fachId, nach, art || null).then(
      (z) => lebt && setZeilen(z),
      (e) => lebt && setFehler(String(e)),
    );
    return () => {
      lebt = false;
    };
  }, [api, fachId, nach, art, alle]);

  useEffect(() => {
    let lebt = true;
    api.zumVerbessern(fachId).then(
      (v) => lebt && setVerbessern(v),
      (e) => lebt && setFehler(String(e)),
    );
    return () => {
      lebt = false;
    };
  }, [api, fachId, alle]);

  async function alleVerbessern() {
    if (!verbessern?.auftrag || denkt) return;
    setDenkt(true);
    setFehler(null);
    try {
      const r = await frei.frage(verbessern.auftrag, { ansicht: "karten", fach: fachId, blatt: null }, () => {});
      setVorschlaege(await api.vorschlaegeLesen(fachId, r.text));
    } catch (e) {
      setFehler(String(e));
    } finally {
      setDenkt(false);
    }
  }

  async function entscheiden(v: ZumVerbessern, felder: Record<string, string> | null) {
    try {
      await api.entscheiden(v.karte.id, v.vorher.stand, felder);
      setVorschlaege((l) => l.filter((x) => x.karte !== v.karte.id));
      setFehler(null);
      onGeaendert();
    } catch (e) {
      setFehler(String(e));
    }
  }

  const faellig = faelligHeute(alle, heute);
  const arten = [...new Set(alle.map((z) => z.art))].filter((a) => a !== "fallen");
  // "nur Ansatz" (Testpunkt 25): the core keeps the cards that ask for the approach, the variants.
  if (arten.includes("variante")) arten.push("ansatz");
  const markiert = verbessern?.karten ?? [];

  return (
    <div role="tabpanel" aria-label="Karten" className="stapel fach-karten">
      <p className="zeile">
        {faellig > 0 ? (
          <>
            <button
              className="primaer"
              data-testid="karten-faellig"
              onClick={() => {
                wiederholenFach.setze(fachId);
                geheZu("wiederholen");
              }}
            >
              {faellig === 1 ? "1 Karte fällig" : `${faellig} fällig`}
            </button>
            <span className="klein gedaempft">Nur aus diesem Cortex</span>
          </>
        ) : (
          <span className="gedaempft">Heute ist keine Karte fällig.</span>
        )}
      </p>

      {markiert.length > 0 && (
        <section className="karte verbessern-kasten stapel" aria-labelledby={`verbessern-${fachId}`}>
          <h3 id={`verbessern-${fachId}`}>
            {markiert.length === 1 ? "1 Karte zum Verbessern" : `${markiert.length} Karten zum Verbessern`}{" "}
            <span className="klein gedaempft">· von dir beim Lernen markiert</span>
          </h3>
          <ul className="liste-schlicht">
            {markiert.map((v) => (
              <Verbessern key={v.karte.id} v={v} vorschlag={vorschlaege.find((x) => x.karte === v.karte.id)} onEntscheiden={(a, b) => void entscheiden(a, b)} />
            ))}
          </ul>
          {verbessern?.auftrag && (
            <p>
              <button onClick={() => void alleVerbessern()} disabled={denkt}>
                {denkt ? "Der Tutor schreibt …" : "Alle verbessern"}
              </button>
            </p>
          )}
        </section>
      )}

      {fehler && (
        <p className="klein fehler" role="alert">
          {fehler}
        </p>
      )}

      <p className="zeile karten-knoepfe">
        <label>
          <span className="klein gedaempft">Sortiert</span>{" "}
          <select aria-label="Sortiert" value={nach} onChange={(e) => setNach(e.target.value as Sortierung)}>
            {SORTIERT.map((s) => (
              <option key={s.wert} value={s.wert}>
                {s.text}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span className="klein gedaempft">Zeigen</span>{" "}
          <select aria-label="Zeigen" value={art} onChange={(e) => setArt(e.target.value)}>
            <option value="">alle Arten</option>
            {arten.map((a) => (
              <option key={a} value={a}>
                nur {artText(a)}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span className="klein gedaempft">Auf einmal</span>{" "}
          <select aria-label="Auf einmal" value={stueck} onChange={(e) => setStueck(Number(e.target.value))}>
            {AUF_EINMAL.map((n) => (
              <option key={n} value={n}>
                {n === 0 ? "alle" : n}
              </option>
            ))}
          </select>
        </label>
      </p>

      {zeilen && (
        <KartenListe key={stueck} zeilen={zeilen} onGeaendert={onGeaendert} stueck={stueck || Number.MAX_SAFE_INTEGER} heute={heute} />
      )}
    </div>
  );
}
