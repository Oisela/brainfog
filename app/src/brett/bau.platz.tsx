import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useEffect, useRef, useState } from "react";
import type { KachelAuftrag as Bau } from "../../../typen/KachelAuftrag";
import { fuelle, type Plaetze } from "../design/steckplatz";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import { sendeAnTutor } from "../tutor/anfrage";
import { useVerlauf } from "./api";
import "./bau.css";

// KW6: the tutor answers in words and a second call draws the tile. Until it is on the board a blurred
// box stands where it will lie, right of the main tile of the dot, with his question; the tutor stays
// free. What is open the core reads from the log; a failed build is told to the tutor to say in a sentence.

/** Where the placeholder of the `i`-th waiting order stands: right of the main tile, below the ones before. */
export function platzFuer(haupt: { x: number; y: number; b: number; h: number }, i: number, abstand = 32) {
  return { left: haupt.x + haupt.b + abstand, top: haupt.y + i * (haupt.h + abstand), width: haupt.b, height: haupt.h };
}

export function Platzhalter({ stand, kisten }: Plaetze["ebene"]) {
  const [sprache] = useAppSprache();
  const verlauf = useVerlauf(stand.id);
  const [offen, setOffen] = useState<Bau[]>([]);
  const lebt = useRef(true);
  useEffect(() => {
    lebt.current = true;
    return () => {
      lebt.current = false;
    };
  }, []);
  useEffect(() => {
    let aus = false;
    invoke<Bau[]>("bau_offen", { brett: stand.id }).then(
      (b) => aus || setOffen(b),
      () => aus || setOffen([]),
    );
    return () => {
      aus = true;
    };
  }, [stand.id, verlauf]);
  // A build that failed: the tutor says it in one sentence. Without a tutor window listening the
  // sentence stays here, so it is not lost.
  const [hinweis, setHinweis] = useState<string | null>(null);
  useEffect(() => {
    let weg: (() => void) | undefined;
    let aus = false;
    void listen<{ brett: string; satz: string }>("bau-fehler", (e) => {
      if (aus || e.payload.brett !== stand.id) return;
      if (!sendeAnTutor({ aktion: "weiter", text: e.payload.satz })) setHinweis(e.payload.satz);
    })
      .then((f) => (aus ? f() : (weg = f)))
      .catch(() => {});
    return () => {
      aus = true;
      weg?.();
    };
  }, [stand.id]);
  const neue = offen.filter((b) => !b.kachel && b.an);
  return (
    <>
      {neue.map((b, i) => {
        const haupt = kisten.get(b.an!);
        return haupt ? (
          <div key={b.id} className="bau-platzhalter" style={platzFuer(haupt, i)} aria-busy="true">
            {b.frage && <span className="bau-frage">„{b.frage}“</span>}
            <span>
              {b.laeuft
                ? uebersetze(sprache, "Kachel wird gebaut …", "Building tile …")
                : uebersetze(sprache, "Kachel wartet …", "Tile queued …")}
            </span>
            <button
              type="button"
              onClick={() => void invoke("bau_abbrechen", { brett: stand.id }).catch((e) => lebt.current && setHinweis(String(e)))}
            >
              {uebersetze(sprache, "Abbrechen", "Cancel")}
            </button>
          </div>
        ) : null;
      })}
      {hinweis && (
        <div className="bau-hinweis" role="status">
          {hinweis}
          <button type="button" onClick={() => setHinweis(null)}>
            Ok
          </button>
        </div>
      )}
    </>
  );
}

fuelle("ebene", Platzhalter);
