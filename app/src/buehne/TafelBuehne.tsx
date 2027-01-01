import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";
import { AppletRahmen, type AppletHandle } from "../applet/AppletRahmen";
import type { AppletQuelle } from "../applet/rahmen";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import { useFarbschema } from "../lernen/farbschema";

/** What the shell's `tafel_quelle` gives (`lern_core::tafeln::Inhalt`). */
export interface TafelDaten {
  tafel: { id: string; titel: string; geruest?: number | null };
  html: string;
  /** Absolute path of `tafel.js`, `null` for a page without script. */
  skript: string | null;
  /** The data of a tafel from a template, `null` otherwise. */
  daten: unknown;
}

export interface TafelApi {
  tafel(id: string): Promise<TafelDaten>;
  /** URL the frame can load `tafel.js` from. */
  codeUrl(pfad: string): string;
  /** The templates a tutor builds tafeln from (`tafel_vorlagen`). */
  vorlagen?(): Promise<TafelVorlage[]>;
  /** Shows a template with its example on the stage (`tafel_vorlage_zeigen`). */
  vorlageZeigen?(key: string): Promise<void>;
}

/** Mirrors `lern_core::tafeln::VorlageInfo`; `schema` carries `title` and `description`. */
export interface TafelVorlage {
  key: string;
  schema: { title?: string; description?: string };
}

export const tauriTafelApi: TafelApi = {
  tafel: (id) => invoke<TafelDaten>("tafel_quelle", { id }),
  codeUrl: (pfad) => convertFileSrc(pfad),
  vorlagen: () => invoke<TafelVorlage[]>("tafel_vorlagen"),
  vorlageZeigen: (key) => invoke<void>("tafel_vorlage_zeigen", { key }),
};

/** The applet frame wants metadata; a tafel has no parameters, presets or measurements. */
export function tafelQuelle(d: TafelDaten, api: TafelApi): AppletQuelle {
  return {
    meta: { key: d.tafel.id, titel: d.tafel.titel, version: 1, protokoll: 1, parameter: {}, presets: {}, messgroessen: {} },
    codeUrl: d.skript ? api.codeUrl(d.skript) : "",
    html: d.html,
    daten: d.daten,
    ...(d.tafel.geruest === 1 ? { geruest: true } : {}),
  };
}

/**
 * A tafel the tutor wrote (BUEHNE-6) in the tutor window, in the sandboxed frame of the applets:
 * no network, no access to the app or the vault (docs/format/tafeln.md). The window gives the
 * header and closing.
 */
export function TafelAnsicht({ quelle }: { quelle: AppletQuelle }) {
  const farbschema = useFarbschema();
  const rahmen = useRef<AppletHandle>(null);
  return (
    <AppletRahmen
      ref={rahmen}
      applet={quelle}
      farbschema={farbschema}
      onBereit={() => {
        if (quelle.geruest) rahmen.current?.bruecke()?.befehl({ ende: true });
      }}
    />
  );
}

export function TafelFlaeche({ id, api = tauriTafelApi }: { id: string; api?: TafelApi }) {
  const [sprache] = useAppSprache();
  const [quelle, setQuelle] = useState<AppletQuelle | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);

  useEffect(() => {
    let aktuell = true;
    api.tafel(id).then(
      (d) => aktuell && setQuelle(tafelQuelle(d, api)),
      (e) => aktuell && setFehler(String(e)),
    );
    return () => {
      aktuell = false;
    };
  }, [api, id]);

  return quelle ? (
    <TafelAnsicht quelle={quelle} />
  ) : fehler ? (
    <p className="fehler">{fehler}</p>
  ) : (
    <p className="gedaempft">{uebersetze(sprache, "Tafel lädt …", "Loading board …")}</p>
  );
}
