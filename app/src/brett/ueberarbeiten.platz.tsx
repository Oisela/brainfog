import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { Ueberarbeitung } from "../../../typen/Ueberarbeitung";
import { fuelle, type Plaetze } from "../design/steckplatz";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import { useVerlauf } from "./api";
import { planWeiter, usePlanStand } from "./lektion";
import { freiSteuerung } from "../tutor/frei/steuerung";
import "./ueberarbeiten.css";

// KU1: a tile he asked to redraw stays blurred and out of reach while the tutor works on it; once
// redrawn, a lesson can go on from there. What is in work the core reads from the log.

export function Ueberarbeiten({ stand, kisten }: Plaetze["ebene"]) {
  const [sprache] = useAppSprache();
  // The log changes with his wish and with the tutor's answer: read again each time.
  const verlauf = useVerlauf(stand.id);
  const [u, setU] = useState<Ueberarbeitung | null>(null);
  useEffect(() => {
    if (!stand.id.trim()) {
      setU(null);
      return;
    }
    let aus = false;
    invoke<Ueberarbeitung>("wb_ueberarbeitung", { brett: stand.id }).then(
      (n) => aus || setU(n),
      () => aus || setU(null),
    );
    return () => {
      aus = true;
    };
  }, [stand.id, verlauf]);
  // A turn that ends without a block (an answer in words, cut off, failed) leaves the tile as it
  // was: its veil goes, only for the tiles still in work here.
  const laeuft = useSyncExternalStore(freiSteuerung.abonniere, () => freiSteuerung.laeuft());
  const lief = useRef(laeuft);
  const brettRef = useRef(stand.id);
  useEffect(() => {
    const gleichesBrett = brettRef.current === stand.id;
    brettRef.current = stand.id;
    const vorbei = gleichesBrett && lief.current && !laeuft;
    lief.current = laeuft;
    if (!vorbei || !stand.id.trim()) return;
    let aus = false;
    const brett = stand.id;
    // After the round its block is in the log: the core frees only what is still in work.
    // KW6: a tile a build draws is freed by the build, not by the end of the tutor's words.
    void invoke<Ueberarbeitung>("wb_ueberarbeitung", { brett })
      .then(async (aktuell) => {
        const offen = aktuell?.in_arbeit.filter((k) => !aktuell.im_bau?.includes(k)) ?? [];
        if (aus || !offen.length) return;
        await Promise.all(
          offen.map((kachel) =>
            invoke("wb_protokoll", { ereignis: { art: "wb_ueberarbeite_ende", brett, kachel } }).catch(() => {}),
          ),
        );
        if (aus) return;
        const neu = await invoke<Ueberarbeitung>("wb_ueberarbeitung", { brett });
        if (!aus) setU(neu);
      })
      .catch(() => {});
    return () => {
      aus = true;
    };
  }, [laeuft, stand.id]);
  const plan = usePlanStand(stand.id);
  const lektion = plan?.ablauf === "lektion" && !plan.fertig;
  const [fehler, setFehler] = useState<string | null>(null);
  const lebt = useRef(true);
  useEffect(() => {
    lebt.current = true;
    return () => {
      lebt.current = false;
    };
  }, []);
  const fertig = u?.fertig ? kisten.get(u.fertig) : undefined;
  const weiter = async (kachel: string) => {
    try {
      await invoke("wb_ab_kachel", { brett: stand.id, kachel });
      setFehler(null);
      await planWeiter(stand.id);
    } catch (f) {
      setFehler(String(f));
    }
  };
  return (
    <>
      {u?.in_arbeit.map((id) => {
        const k = kisten.get(id);
        return k ? (
          <div key={id} className="ueberarbeiten-schleier" style={{ left: k.x, top: k.y, width: k.b, height: k.h }} aria-busy="true">
            <span>{uebersetze(sprache, "Wird neu gezeichnet …", "Redrawing …")}</span>
            {u.im_bau?.includes(id) && (
              <>
                <button
                  type="button"
                  onClick={() => void invoke("bau_abbrechen", { brett: stand.id }).catch((e) => lebt.current && setFehler(String(e)))}
                >
                  {uebersetze(sprache, "Abbrechen", "Cancel")}
                </button>
                {fehler && (
                  <span className="gedaempft klein" role="status">
                    {fehler}
                  </span>
                )}
              </>
            )}
          </div>
        ) : null;
      })}
      {fertig && lektion && u?.fertig && (
        <div className="ueberarbeiten-weiter" style={{ left: fertig.x, top: fertig.y + fertig.h + 8 }}>
          <button type="button" onClick={() => void weiter(u.fertig!)}>
            {uebersetze(sprache, "Von hier weiter", "Continue from here")}
          </button>
          {fehler && <span className="gedaempft klein">{fehler}</span>}
        </div>
      )}
    </>
  );
}

fuelle("ebene", Ueberarbeiten);
