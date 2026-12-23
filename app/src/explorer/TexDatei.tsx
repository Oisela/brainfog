import { useEffect, useRef, useState } from "react";
import type { Datei } from "../../../typen/Datei";
import type { UndoInfo as DateiEditUndoInfo } from "../../../typen/DateiEditUndoInfo";
import { LatexArbeitsflaeche } from "../schreiben/latex/LatexArbeitsflaeche";
import type { ExplorerApi } from "./api";
import { dateiEditApi, passtZuDatei } from "./dateiEdit";
import { TutorEditLeiste } from "./TutorEditLeiste";

/** A `.tex` file in the LaTeX workspace; reloads when the tutor changed it and offers to undo that. */
export function TexDatei({
  api,
  vault,
  vaultPfad,
  datei,
  onDateienNeu,
}: {
  api: ExplorerApi;
  vault: string;
  vaultPfad: string;
  datei: Datei;
  onDateienNeu: () => void;
}) {
  const [reload, setReload] = useState(0);
  const [undo, setUndo] = useState<DateiEditUndoInfo | null>(null);
  const [laeuft, setLaeuft] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const hier = useRef({ vault, datei });
  hier.current = { vault, datei };

  useEffect(() => {
    let lebt = true;
    let stopp: (() => void) | null = null;
    void dateiEditApi
      .bei((ev) => {
        if (!lebt || ev.art === "oeffnen" || !passtZuDatei(ev, hier.current.vault, hier.current.datei)) return;
        setFehler(null);
        if (ev.art === "bearbeitet") {
          setUndo({
            token: ev.token,
            pfad: ev.pfad,
            datei_vault: ev.datei_vault,
            kennung: ev.kennung,
            zusammenfassung: ev.zusammenfassung,
            erstellt_am: ev.zeit,
            neu_angelegt: ev.neu_angelegt,
          });
          setReload((n) => n + 1);
        } else {
          setUndo(null);
          if (!ev.geloescht) setReload((n) => n + 1);
        }
      })
      .then((unlisten) => {
        if (lebt) stopp = unlisten;
        else unlisten();
      });
    return () => {
      lebt = false;
      stopp?.();
    };
  }, []);

  useEffect(() => {
    setUndo(null);
    setFehler(null);
    let lebt = true;
    void dateiEditApi
      .offenerUndo({ dateiVault: vault, kennung: datei.kennung, pfad: datei.pfad })
      .then((info) => {
        if (lebt) setUndo(info);
      })
      .catch(() => {});
    return () => {
      lebt = false;
    };
  }, [vault, datei.kennung, datei.pfad]);

  return (
    <>
      {undo && (
        <TutorEditLeiste
          info={undo}
          laeuft={laeuft}
          fehler={fehler}
          onRueckgaengig={() => {
            if (laeuft) return;
            setLaeuft(true);
            setFehler(null);
            void dateiEditApi
              .undo(undo.token)
              .then(() => {
                setUndo(null);
                setReload((n) => n + 1);
              })
              .catch((e) => setFehler(String(e)))
              .finally(() => setLaeuft(false));
          }}
          onBehalten={() => {
            if (laeuft) return;
            setUndo(null);
            setFehler(null);
            void dateiEditApi.verwerfen(undo.token).catch(() => {});
          }}
        />
      )}
      <LatexArbeitsflaeche
        key={reload}
        pfad={`${vaultPfad}/${datei.pfad}`}
        speichern={(vorher, text) => api.textSchreiben(vault, datei.kennung, vorher, text)}
        text={{ id: datei.kennung, dateiVault: vault, titel: datei.pfad.slice(datei.pfad.lastIndexOf("/") + 1) }}
        onDateienNeu={onDateienNeu}
      />
    </>
  );
}
