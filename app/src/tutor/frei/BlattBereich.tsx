import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { SymbolBild } from "../../design/SymbolBild";
import { useNavigation } from "../../layout/navigation";
import { Formeltext } from "../../markdown/Formeltext";
import type { BlattGelesen } from "./api";
import { blattDatei } from "./blatt-datei";
import type { FreiSteuerung } from "./steuerung";

/** Hands a sheet to the tutor: a PDF or a photo, nothing else to do. */
export function BlattKnopf({ steuerung, aus }: { steuerung: FreiSteuerung; aus: boolean }) {
  const feld = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={feld}
        type="file"
        hidden
        accept="application/pdf,.pdf,image/*"
        aria-label="Blatt als PDF oder Foto"
        data-testid="blatt-datei"
        onChange={(e) => {
          const d = e.target.files?.[0];
          e.target.value = "";
          if (d) void steuerung.blattGeben(d.name, () => blattDatei(d));
        }}
      />
      <button
        type="button"
        className="tutor-symbol"
        aria-label="Blatt geben"
        title="Blatt als PDF oder Foto geben"
        disabled={aus}
        onClick={() => feld.current?.click()}
      >
        <SymbolBild name="anhang" />
      </button>
    </>
  );
}

/**
 * The preview of a sheet. Only what stands on it, the fields the code could not fill are open, and
 * one click enters it. A deadline may stay empty.
 */
export function BlattVorschauKarte({
  gelesen,
  onEintragen,
  onZu,
}: {
  gelesen: BlattGelesen;
  onEintragen: (wahl: { fach: string; titel: string; abgabe: string; abgabe_ab: string }) => void;
  onZu: () => void;
}) {
  const v = gelesen.vorschau;
  const [fach, setFach] = useState(v.fach ?? "");
  const [titel, setTitel] = useState(v.titel ?? "");
  const [abgabe, setAbgabe] = useState(v.abgabe ?? "");
  const bereit = !!fach && !!titel.trim();
  return (
    <div className="blatt-vorschau stapel" data-testid="blatt-vorschau">
      {v.hinweise.map((h) => (
        <p key={h} className="klein gedaempft">
          {h}
        </p>
      ))}
      <label className="klein">
        <span className="etikett">Fach</span>
        <select value={fach} aria-label="Fach des Blatts" onChange={(e) => setFach(e.target.value)}>
          {!v.fach && <option value="">Wählen</option>}
          {v.faecher.map((f) => (
            <option key={f.id} value={f.id}>
              {f.titel}
            </option>
          ))}
        </select>
      </label>
      <label className="klein">
        <span className="etikett">Titel</span>
        <input value={titel} aria-label="Titel des Blatts" onChange={(e) => setTitel(e.target.value)} />
      </label>
      <label className="klein">
        <span className="etikett">Abgabe</span>
        <input value={abgabe} aria-label="Abgabe des Blatts" placeholder="JJJJ-MM-TT" onChange={(e) => setAbgabe(e.target.value)} />
      </label>
      {v.teile.length > 0 && (
        <ul className="blatt-vorschau-teile klein">
          {v.teile.map((t) => (
            <li key={t.nr}>
              <span className="nr">{t.nr}</span> {t.titel && <Formeltext text={t.titel} />}
              {t.abgabe && <span className="gedaempft"> {t.abgabe}</span>}
            </li>
          ))}
        </ul>
      )}
      <div className="zeile-knoepfe">
        <button
          className="primaer"
          disabled={!bereit}
          onClick={() => onEintragen({ fach, titel, abgabe, abgabe_ab: v.abgabe_ab ?? "" })}
        >
          {v.bestehend ? "Blatt ändern" : "Eintragen"}
        </button>
        <button onClick={onZu}>Verwerfen</button>
      </div>
    </div>
  );
}

/** What is going on with a sheet, wherever the panel stands. */
export function BlattBereich({ steuerung, mitZeile = false }: { steuerung: FreiSteuerung; mitZeile?: boolean }) {
  const z = useSyncExternalStore(steuerung.abonniere, steuerung.zustand, steuerung.zustand);
  const { oeffneFach } = useNavigation();
  const b = z.blatt;
  if (!b) {
    // Next to a lesson nothing else would say why a sheet did not go through.
    return mitZeile && z.zeile ? (
      <p className="gedaempft tutor-zeile" role="status">
        {z.zeile}
      </p>
    ) : null;
  }
  if (b.art === "liest") {
    return (
      <p className="klein gedaempft" role="status">
        {b.name ? `${b.name} wird gelesen …` : "Blatt wird gelesen …"}
      </p>
    );
  }
  if (b.art === "vorschau") {
    return (
      <BlattVorschauKarte
        gelesen={b.gelesen}
        onEintragen={(w) => void steuerung.blattEintragen(w)}
        onZu={() => steuerung.blattZu()}
      />
    );
  }
  return (
    <div className="zeile-knoepfe klein" data-testid="blatt-fertig">
      <span>„{b.titel}“ steht unter Aufgaben.</span>
      <button
        className="verweis"
        title="Eingetragenes Blatt im Fach öffnen"
        onClick={() => {
          oeffneFach({ fach: b.ergebnis.fach, reiter: "aufgaben", blatt: b.ergebnis.blatt });
          steuerung.blattZu();
        }}
      >
        Blatt öffnen
      </button>
    </div>
  );
}

/** Loads the state once; several places show the same controller. */
export function useFreiStand(steuerung: FreiSteuerung) {
  useEffect(() => {
    void steuerung.lade();
  }, [steuerung]);
}
