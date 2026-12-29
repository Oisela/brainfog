import { useEffect, useId, useRef, useState } from "react";
import { AppletRahmen } from "../applet/AppletRahmen";
import { Dialog } from "../design/Dialog";
import { tauriLernApi, type LernApi } from "./api";
import { useFarbschema } from "./farbschema";
import { ladeApplet } from "./applet-laden";
import type { AppletLage } from "./Spieler";
import "./lernen.css";

interface Props {
  appletKey: string;
  titel: string;
  onSchliessen: () => void;
  api?: LernApi;
}

/**
 * An applet on its own, without a lesson: to play with the model before or after the
 * learning path. It fills the main area; Esc or "Schließen" leads back.
 */
export function AppletBuehne({ appletKey, titel, onSchliessen, api = tauriLernApi }: Props) {
  const titelId = useId();
  const schliessenRef = useRef<HTMLButtonElement>(null);

  return (
    <Dialog
      schleier={false}
      className="applet-buehne"
      aria-labelledby={titelId}
      onSchliessen={onSchliessen}
      schliessenBeiEsc={() => !document.fullscreenElement}
      fokusAuf={schliessenRef}
    >
      <header className="applet-buehne-kopf">
        <div>
          <span className="etikett">Applet ohne Lektion</span>
          <h2 id={titelId}>{titel}</h2>
        </div>
        <div className="applet-buehne-knoepfe">
          <button ref={schliessenRef} onClick={onSchliessen}>
            Schließen <kbd>Esc</kbd>
          </button>
        </div>
      </header>
      <div className="applet-buehne-flaeche">
        <AppletFlaeche appletKey={appletKey} api={api} />
      </div>
    </Dialog>
  );
}

/** The applet itself, without a frame around it; the tutor window shows it too. */
export function AppletFlaeche({ appletKey, api = tauriLernApi }: { appletKey: string; api?: LernApi }) {
  const farbschema = useFarbschema();
  const [lage, setLage] = useState<AppletLage>({ art: "laedt" });

  useEffect(() => {
    let aktuell = true;
    setLage({ art: "laedt" });
    void ladeApplet(api, appletKey).then((l) => aktuell && setLage(l));
    return () => {
      aktuell = false;
    };
  }, [api, appletKey]);

  return lage.art === "da" ? (
    <AppletRahmen applet={lage.quelle} stufe="C" farbschema={farbschema} />
  ) : lage.art === "laedt" ? (
    <p className="gedaempft">Applet lädt …</p>
  ) : (
    <p className="gedaempft">Zu diesem Schlüssel gibt es im Vault kein Applet ({appletKey}).</p>
  );
}
