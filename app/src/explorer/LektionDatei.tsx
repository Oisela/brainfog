import { useEffect, useMemo, useRef, useState } from "react";
import type { Datei } from "../../../typen/Datei";
import { BildKontext } from "../bild/BildDialog";
import type { BrettLektion } from "../brett/api";
import { Markdown } from "../markdown/Markdown";
import { meldeOffeneDatei } from "../tutor/frei/api";
import type { ExplorerApi } from "./api";
import { bildLaderFuerVault } from "./MdDatei";

const nameVon = (pfad: string) => pfad.slice(pfad.lastIndexOf("/") + 1);

/**
 * Read-only view of a lesson file in the Explorer (`datei.art === "lektion"`, 0.6 N5):
 * title above, prepared Markdown below (without YAML frontmatter, solutions or checked boxes).
 * Falls back to the plain editor if the file has no valid lesson header, never when kept back
 * for an exam.
 */
export function LektionDatei({
  api,
  vault,
  datei,
  dateien = [],
  onFehltKopf,
}: {
  api: ExplorerApi;
  vault: string;
  datei: Datei;
  dateien?: readonly Datei[];
  onFehltKopf: () => void;
}) {
  const [inhalt, setInhalt] = useState<BrettLektion | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const bildLader = useMemo(() => bildLaderFuerVault(api, vault, dateien), [api, vault, dateien]);
  const fehltKopfRef = useRef(onFehltKopf);
  fehltKopfRef.current = onFehltKopf;

  useEffect(() => {
    meldeOffeneDatei(datei.kennung);
    return () => meldeOffeneDatei(null);
  }, [datei.kennung]);

  useEffect(() => {
    let lebt = true;
    setInhalt(null);
    setFehler(null);
    api.lektion(vault, datei.kennung).then(
      (res) => lebt && setInhalt(res),
      (e) => {
        if (!lebt) return;
        const msg = String(e);
        if (msg.includes("Lektions-Kopf")) {
          fehltKopfRef.current();
          return;
        }
        setFehler(msg);
      },
    );
    return () => {
      lebt = false;
    };
  }, [api, vault, datei.kennung]);

  const stamm = nameVon(datei.pfad).replace(/\.md$/i, "");
  return (
    <article className="explorer-md" aria-label={inhalt?.titel ?? stamm}>
      <header className="explorer-md-kopf">
        <h2 className="explorer-md-name">{inhalt?.titel ?? stamm}</h2>
      </header>
      {fehler && (
        <p className="fehler" role="alert">
          {fehler}
        </p>
      )}
      {inhalt && (
        <BildKontext.Provider value={bildLader}>
          <Markdown text={inhalt.text} />
        </BildKontext.Provider>
      )}
    </article>
  );
}
