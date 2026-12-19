import { useEffect, useState } from "react";
import { heuteLaden, type FachZeile } from "../api";
import { Altpruefungen, type ProbeZiel } from "../ansichten/Altpruefungen";
import { Pruefungsangaben } from "../ansichten/Pruefungsangaben";
import type { Frist } from "../../../typen/Frist";
import { datumText } from "../ansichten/faecher-darstellung";
import { FristNeu, inTagen } from "../tag/Home";
import type { Datei } from "../../../typen/Datei";
import { explorerApi } from "../explorer/api";
import { fristenLaden, lernmittelListe, lernmittelSetzen, type Entscheidung, type LernmittelZeile } from "./fachApi";

// "Fach: Prüfung" (0.8.20, S5; docs/entwurf/v0.8.20/semesterplan/index.html, "Fach: Prüfung"): what
// is decided for the subject. The exam details, what we learn with, the past exams. Tutor, Claude
// and the mock exams read the same details from `fach.md` and the journal.

const WAHL: { wert: Entscheidung; text: string }[] = [
  { wert: "durcharbeiten", text: "durcharbeiten" },
  { wert: "nachschlagen", text: "nur nachschlagen" },
  { wert: "nicht", text: "nicht" },
];

const ART: Record<LernmittelZeile["art"], string> = { blatt: "Blatt", altpruefung: "Altprüfung", datei: "Datei" };

/** "Womit wir lernen": a choice per file; "nicht" keeps it out of the proposals (core, F2). */
export function Lernmittel({ fachId }: { fachId: string }) {
  const [zeilen, setZeilen] = useState<LernmittelZeile[] | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [stand, setStand] = useState(0);
  const [dateien, setDateien] = useState<Datei[]>([]);
  // Picked with "+ Datei" but not decided yet: nothing is stored until a choice is made.
  const [neu, setNeu] = useState<LernmittelZeile[]>([]);

  useEffect(() => {
    let lebt = true;
    explorerApi
      .vaults()
      .then((vs) => Promise.all(vs.map((v) => explorerApi.baum(v.id))))
      .then(
        (baeume) => lebt && setDateien(baeume.flatMap((b) => b.dateien).sort((a, b) => a.pfad.localeCompare(b.pfad))),
        () => {},
      );
    return () => {
      lebt = false;
    };
  }, []);

  useEffect(() => {
    let lebt = true;
    lernmittelListe(fachId).then(
      (z) => lebt && setZeilen(z),
      (e) => lebt && setFehler(String(e)),
    );
    return () => {
      lebt = false;
    };
  }, [fachId, stand]);

  async function setzen(z: LernmittelZeile, wert: Entscheidung) {
    try {
      await lernmittelSetzen(fachId, z.datei, wert, z.text);
      setFehler(null);
      setStand((n) => n + 1);
    } catch (e) {
      setFehler(String(e));
    }
  }

  const alle = zeilen && [...zeilen, ...neu.filter((n) => !zeilen.some((z) => z.datei === n.datei))];
  const waehlbar = dateien.filter((d) => !alle?.some((z) => z.datei === d.kennung));

  function dazu(kennung: string) {
    const d = dateien.find((x) => x.kennung === kennung);
    if (!d) return;
    const titel = d.pfad.split("/").pop() ?? d.pfad;
    setNeu((n) => [...n, { datei: d.kennung, titel, art: "datei", entscheidung: null, text: null }]);
  }

  return (
    <section className="stapel lernmittel" aria-labelledby={`womit-${fachId}`}>
      <h2 id={`womit-${fachId}`}>
        Womit wir lernen <small className="klein gedaempft">was entschieden ist</small>
      </h2>
      {fehler && (
        <p className="klein fehler" role="alert">
          {fehler}
        </p>
      )}
      {alle && alle.length === 0 && <p className="gedaempft klein">Noch keine Blätter, Altprüfungen oder Dateien im Plan.</p>}
      {alle && alle.length > 0 && (
        <ul className="liste-schlicht lernmittel-liste">
          {alle.map((z) => (
            <li key={z.datei} className={z.entscheidung === "durcharbeiten" || !z.entscheidung ? undefined : "gedaempft"} data-testid="lernmittel">
              <span>
                {z.titel} <span className="klein gedaempft">· {ART[z.art]}</span>
                {z.text && <span className="klein gedaempft"> · {z.text}</span>}
              </span>
              <select
                aria-label={`${z.titel}: womit wir lernen`}
                value={z.entscheidung ?? ""}
                onChange={(e) => e.target.value && void setzen(z, e.target.value as Entscheidung)}
              >
                {!z.entscheidung && <option value="">offen</option>}
                {WAHL.map((w) => (
                  <option key={w.wert} value={w.wert}>
                    {w.text}
                  </option>
                ))}
              </select>
            </li>
          ))}
        </ul>
      )}
      {waehlbar.length > 0 && (
        <select aria-label="Datei dazunehmen" value="" onChange={(e) => e.target.value && dazu(e.target.value)}>
          <option value="">+ Datei</option>
          {waehlbar.map((d) => (
            <option key={d.kennung} value={d.kennung}>
              {d.pfad}
            </option>
          ))}
        </select>
      )}
    </section>
  );
}

/** "Anmeldung" (Entwurf "Fach: Prüfung"): the registration is a deadline, so this shows the
 *  subject's to-dos with a deadline and "+ Frist" preset with the subject; there is no own field. */
export function Anmeldung({ fach, onGeaendert }: { fach: FachZeile; onGeaendert?: () => void }) {
  const [fristen, setFristen] = useState<Frist[] | null>(null);
  // The learning day for "bis Freitag" comes from the core (day change at 4 am), not from the app.
  const [lerntag, setLerntag] = useState<string | null>(null);
  const [stand, setStand] = useState(0);
  useEffect(() => {
    let lebt = true;
    fristenLaden(fach.id).then(
      (f) => lebt && setFristen(f.filter((x) => x.art === "todo")),
      () => lebt && setFristen([]),
    );
    return () => {
      lebt = false;
    };
  }, [fach.id, stand]);
  useEffect(() => {
    heuteLaden().then(
      (h) => setLerntag(h.lerntag),
      () => {},
    );
  }, []);
  if (!fristen) return null;
  return (
    <div className="anmeldung" data-testid="anmeldung">
      <p>
        <span className="etikett">Anmeldung</span>{" "}
        {fristen.length === 0 ? (
          <span className="gedaempft">keine Frist angelegt</span>
        ) : (
          fristen.map((f, i) => (
            <span key={`${f.id}-${i}`}>
              {i > 0 && " · "}
              {f.titel} <span className="klein gedaempft">bis {datumText(f.tag)} · {inTagen(f.tage)}</span>
            </span>
          ))
        )}
      </p>
      {lerntag && (
        <FristNeu
          faecher={[fach]}
          lerntag={lerntag}
          fachVorgabe={fach.id}
          onAngelegt={async () => {
            setStand((s) => s + 1);
            onGeaendert?.();
          }}
        />
      )}
    </div>
  );
}

export function FachPruefung({
  fach,
  onGeaendert,
  onProbe,
  version,
  blattZiel = null,
  zielTick = 0,
}: {
  fach: FachZeile;
  onGeaendert: () => void;
  onProbe: (ziel: ProbeZiel) => void;
  version: number;
  blattZiel?: string | null;
  zielTick?: number;
}) {
  return (
    <div role="tabpanel" aria-label="Prüfung" className="stapel fach-pruefung">
      <Pruefungsangaben fach={fach} onGeaendert={onGeaendert} immerOffen />
      <Anmeldung fach={fach} onGeaendert={onGeaendert} />
      <Lernmittel fachId={fach.id} />
      <Altpruefungen
        fachId={fach.id}
        fachTitel={fach.titel}
        themen={fach.themen?.map((t) => t.titel) ?? []}
        onProbe={onProbe}
        version={version}
        blattZiel={blattZiel}
        zielTick={zielTick}
      />
    </div>
  );
}
