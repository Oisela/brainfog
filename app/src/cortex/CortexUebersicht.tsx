import { useEffect, useState, type CSSProperties } from "react";
import type { FachZeile } from "../api";
import { fachFarbe } from "../ansichten/faecherHelfer";
import { datumText } from "../ansichten/faecher-darstellung";
import { hilfsmittelText } from "../ansichten/pruefungen-darstellung";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import { ansichtCache } from "../layout/ansichtCache";
import type { FachZiel } from "../layout/navigation";
import { inTagen } from "../tag/Home";
import { tauriTagApi, type WocheStand } from "../tag/api";
import { tageText } from "../tag/teile";
import type { Datei } from "../../../typen/Datei";
import type { Frist } from "../../../typen/Frist";
import { naechsteFrist, sitzenText } from "./bloecke";
import { sitzungSteckbriefLesen, type SitzungSteckbrief } from "./befehle";
import { fachFarbeSetzen, fachPauseSetzen, fristenLaden, themenBloecke, type ThemenBlock } from "./fachApi";
import { KaestchenReihe } from "./FachThemen";
import "./fach.css";

/** File-vault Cortex folder loaded from `dateien_vaults` + `dateien_baum` (#1908). */
export interface OrdnerCortex {
  id: string;
  vaultId: string;
  ordner: string;
  dateien: Datei[];
}

// Cortex overview (0.8.20, S4; docs/entwurf/v0.8.20/semesterplan/index.html, "Cortex"): one row per
// subject across the page with exam, next deadline, a box per topic and this week. Paused subjects
// stand last, grey, with only "Pause beenden".

/** The colour as `#rrggbb` for the colour field: the chosen one, else the one by position. */
function farbFeldWert(fach: FachZeile, index: number): string {
  if (fach.farbe) return fach.farbe;
  // shortcut: the field cannot read a CSS variable, so it starts black until a colour is chosen.
  const wert = getComputedStyle(document.documentElement).getPropertyValue(`--x${(index % 5) + 1}`).trim();
  return /^#[0-9a-f]{6}$/i.test(wert) ? wert : "#000000";
}

function Zeile({
  fach,
  index,
  woche,
  frist,
  bloecke,
  steckbrief,
  onOeffne,
  onGeaendert,
}: {
  fach: FachZeile;
  index: number;
  woche: WocheStand | null;
  frist: Frist | null;
  bloecke: ThemenBlock[] | undefined;
  steckbrief: SitzungSteckbrief | null | undefined;
  onOeffne: (ziel: FachZiel) => void;
  onGeaendert: () => void;
}) {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const [fehler, setFehler] = useState<string | null>(null);
  const farbe = fachFarbe(index, fach.farbe);
  const name = fach.kurz ?? fach.titel;
  const w = woche?.faecher.find((f) => f.fach === fach.id);
  const erlaubt = hilfsmittelText(fach.angaben?.hilfsmittel);

  async function tue(schritt: () => Promise<void>) {
    try {
      await schritt();
      setFehler(null);
      onGeaendert();
    } catch (e) {
      setFehler(String(e));
    }
  }

  return (
    <li
      className={fach.pausiert ? "cortex-zeile tinte-rand pausiert" : "cortex-zeile tinte-rand"}
      data-testid="cortex-zeile"
      style={{ "--strich-farbe": farbe, "--fach": farbe } as CSSProperties}
    >
      <label className="cortex-farbe" title={t("Farbe des Fachs ändern", "Change subject color")}>
        <input
          type="color"
          aria-label={t(`Farbe von ${name}`, `Color of ${name}`)}
          value={farbFeldWert(fach, index)}
          onChange={(e) => void tue(() => fachFarbeSetzen(fach.id, e.target.value))}
        />
      </label>
      <div className="cortex-fach">
        <button className="verweis" data-testid="fach-oeffnen" onClick={() => onOeffne({ fach: fach.id })}>
          <b>{name}</b>
        </button>
        <span className="klein gedaempft">{[fach.kurz ? fach.titel : null, fach.angaben?.prof].filter(Boolean).join(" · ")}</span>
        {steckbrief && (
          <span className="klein gedaempft" title={steckbrief.klartext}>
            {t("Letzte Sitzung", "Last session")}: {steckbrief.aktualisiert.slice(0, 10)}
          </span>
        )}
      </div>
      {fach.pausiert ? (
        <>
          <div>
            {t("pausiert", "paused")}
            <br />
            <span className="klein gedaempft">{fach.termin && (fach.tage_bis ?? -1) >= 0 ? datumText(fach.termin) : t("Termin offen", "No date set")}</span>
          </div>
          <div className="cortex-breit klein gedaempft">
            {t(
              `${fach.themen.length} ${fach.themen.length === 1 ? "Thema" : "Themen"}, Stand bleibt erhalten. Karten ruhen.`,
              `${fach.themen.length} ${fach.themen.length === 1 ? "topic" : "topics"}, progress is kept. Cards are paused.`,
            )}
          </div>
          <div>
            <button onClick={() => void tue(() => fachPauseSetzen(fach.id, false))}>{t("Pause beenden", "Resume")}</button>
          </div>
        </>
      ) : (
        <>
          <div>
            {fach.termin && (fach.tage_bis ?? -1) >= 0 ? datumText(fach.termin) : <span className="gedaempft">–</span>}
            <br />
            <span className="klein gedaempft">
              {[fach.tage_bis !== null && fach.tage_bis >= 0 ? t(`${fach.tage_bis} Tage`, `${fach.tage_bis} days`) : null, erlaubt].filter(Boolean).join(" · ")}
            </span>
          </div>
          <div>
            {frist ? (
              <>
                <b>{frist.titel}</b>
                <br />
                <span className="klein gedaempft">
                  {datumText(frist.tag)} · {inTagen(frist.tage)}
                </span>
              </>
            ) : (
              <span className="gedaempft">–</span>
            )}
          </div>
          <div>
            {bloecke && bloecke.length > 0 && (
              <>
                <KaestchenReihe bloecke={bloecke} klein />
                <span className="klein gedaempft">{sitzenText(bloecke, sprache)}</span>
              </>
            )}
          </div>
          <div>{w ? tageText(w.ist_lerntage, w.soll_lerntage, sprache) : <span className="gedaempft">–</span>}</div>
        </>
      )}
      {fehler && (
        <p className="klein fehler cortex-breit" role="alert">
          {fehler}
        </p>
      )}
    </li>
  );
}

/** The rows of all subjects; paused ones last. `index` is the place in the overview (colour). */
export function CortexUebersicht({
  faecher,
  alle,
  ordnerCortexe = [],
  cacheSchluessel = "",
  onOeffne,
  onGeaendert,
}: {
  faecher: readonly FachZeile[];
  /** Every subject of the overview: the colour by position counts there. */
  alle: readonly FachZeile[];
  /** File-vault Cortex folders not already represented in `faecher` (#1908). */
  ordnerCortexe?: readonly OrdnerCortex[];
  /** Vault scope key for stale-while-revalidate caching (#2408). */
  cacheSchluessel?: string;
  onOeffne: (ziel: FachZiel) => void;
  onGeaendert: () => void;
}) {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const vaultRoot = cacheSchluessel;
  const ids = faecher.map((f) => f.id).join(" ");
  const cortexNamen = [...new Set([...faecher.filter((f) => !f.pausiert).map((f) => f.kurz ?? f.titel), ...ordnerCortexe.map((c) => c.ordner)].filter(Boolean))].join("\0");
  const wocheKey = `cortex-woche:${vaultRoot}`;
  const fristenKey = `cortex-fristen:${vaultRoot}`;
  const [woche, setWoche] = useState<WocheStand | null>(() => ansichtCache.lies<WocheStand | null>(wocheKey) ?? null);
  const [fristen, setFristen] = useState<Frist[]>(() => ansichtCache.lies<Frist[]>(fristenKey) ?? []);
  const [steckbriefe, setSteckbriefe] = useState<Record<string, SitzungSteckbrief | null>>({});
  const [bloecke, setBloecke] = useState<Record<string, ThemenBlock[]>>(() => {
    const start: Record<string, ThemenBlock[]> = {};
    for (const id of ids.split(" ").filter(Boolean)) {
      const gecacht = ansichtCache.lies<ThemenBlock[]>(`cortex-bloecke:${vaultRoot}:${id}`);
      if (gecacht) start[id] = gecacht;
    }
    return start;
  });

  useEffect(() => {
    let lebt = true;
    // Each part may fail alone; the row then shows a dash there and stays usable.
    tauriTagApi.woche().then(
      (w) => {
        if (!lebt) return;
        const { wert } = ansichtCache.speichere(wocheKey, w);
        setWoche((alt) => (alt === wert ? alt : wert));
      },
      () => {},
    );
    fristenLaden().then(
      (f) => {
        if (!lebt) return;
        const { wert } = ansichtCache.speichere(fristenKey, f);
        setFristen((alt) => (alt === wert ? alt : wert));
      },
      () => {},
    );
    for (const id of ids.split(" ").filter(Boolean)) {
      const key = `cortex-bloecke:${vaultRoot}:${id}`;
      themenBloecke(id).then(
        (b) => {
          if (!lebt) return;
          const { wert } = ansichtCache.speichere(key, b);
          setBloecke((alt) => (alt[id] === wert ? alt : { ...alt, [id]: wert }));
        },
        () => {},
      );
    }
    for (const name of cortexNamen.split("\0").filter(Boolean)) {
      sitzungSteckbriefLesen(name).then(
        (s) => lebt && setSteckbriefe((alt) => ({ ...alt, [name]: s ?? null })),
        () => {},
      );
    }
    return () => {
      lebt = false;
    };
  }, [ids, cortexNamen, vaultRoot, wocheKey, fristenKey]);

  const reihe = [...faecher.filter((f) => !f.pausiert), ...faecher.filter((f) => f.pausiert)];
  return (
    <div className="cortex-liste">
      <div className="cortex-spalten klein gedaempft" aria-hidden="true">
        <span />
        <span>{t("Fach", "Subject")}</span>
        <span>{t("Prüfung", "Exam")}</span>
        <span>{t("Nächste Frist", "Next deadline")}</span>
        <span>{t("Themen", "Topics")}</span>
        <span>{t("Diese Woche", "This week")}</span>
      </div>
      <ul className="cortex-zeilen">
        {reihe.map((f) => (
          <Zeile
            key={f.id}
            fach={f}
            index={alle.indexOf(f)}
            woche={woche}
            frist={naechsteFrist(fristen, f.id)}
            bloecke={bloecke[f.id]}
            steckbrief={steckbriefe[f.kurz ?? f.titel]}
            onOeffne={onOeffne}
            onGeaendert={onGeaendert}
          />
        ))}
        {ordnerCortexe.map((c, idx) => {
          const farbe = fachFarbe(alle.length + idx);
          return (
            <li
              key={c.id}
              className="cortex-zeile tinte-rand"
              data-testid="cortex-zeile"
              style={{ "--strich-farbe": farbe, "--fach": farbe } as CSSProperties}
            >
              <span className="cortex-farbe" aria-hidden="true" />
              <div className="cortex-fach">
                <button className="verweis" data-testid="fach-oeffnen" onClick={() => onOeffne({ fach: c.id })}>
                  <b>{c.ordner}</b>
                </button>
                <span className="klein gedaempft">
                  Cortex · {c.dateien.length} {c.dateien.length === 1 ? "Datei" : "Dateien"}
                </span>
                {steckbriefe[c.ordner] && (
                  <span className="klein gedaempft" title={steckbriefe[c.ordner]!.klartext}>
                    {t("Letzte Sitzung", "Last session")}: {steckbriefe[c.ordner]!.aktualisiert.slice(0, 10)}
                  </span>
                )}
              </div>
              <div><span className="gedaempft">–</span></div>
              <div><span className="gedaempft">–</span></div>
              <div><span className="gedaempft">–</span></div>
              <div><span className="gedaempft">–</span></div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
