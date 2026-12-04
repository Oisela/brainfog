import { useCallback, useEffect, useState, type FormEvent } from "react";
import { feedbackSenden } from "../api";
import { Hilfe } from "../design/Hilfe";
import { featuresListe, feedbackListe, type Feature, type FeedbackEintrag, type Features } from "../einstellungen/befehle";
import { fehlerText, zeitpunktText } from "../einstellungen/meldungen";

// Display names only; the words in features.json come from `lern_core::features::STATUS`.
const STAND: Record<string, { name: string; klasse: string }> = {
  geplant: { name: "Geplant", klasse: "status-offen" },
  "in-arbeit": { name: "In Arbeit", klasse: "status-laeuft" },
  "zum-testen": { name: "Zum Testen", klasse: "status-hilfe" },
  fertig: { name: "Fertig", klasse: "status-geloest" },
};

function Kommentare({ liste, jetzt }: { liste: readonly FeedbackEintrag[]; jetzt: Date }) {
  if (liste.length === 0) return null;
  return (
    <ul className="meine-feedbacks feature-kommentare" aria-label="Kommentare">
      {liste.map((k) => (
        <li key={k.id} className="mein-feedback-antwort" data-testid="feature-kommentar">
          <span className="etikett">{k.erstellt ? zeitpunktText(k.erstellt, jetzt) : "ohne Datum"}</span>
          <p>{k.text ?? k.titel}</p>
          {k.antwort && <p className="klein gedaempft">{`Leitung: ${k.antwort}`}</p>}
        </li>
      ))}
    </ul>
  );
}

function KommentarForm({ feature, unterpunkt, wofuer, onGespeichert }: {
  feature: string;
  unterpunkt: string | null;
  wofuer: string;
  onGespeichert: () => void;
}) {
  const [text, setText] = useState("");
  const [beschaeftigt, setBeschaeftigt] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const feldId = `kommentar-${feature}-${unterpunkt ?? "kachel"}`;

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const t = text.trim();
    if (!t) return;
    setBeschaeftigt(true);
    setFehler(null);
    try {
      // A comment is a feedback with the feature as reference (docs/format/features.md).
      await feedbackSenden(t, false, {
        ansicht: "bau/features",
        lektion: null,
        schritt: null,
        stufe: null,
        letzte_eingabe: null,
        feature,
        unterpunkt,
      });
      setText("");
      onGespeichert();
    } catch (err) {
      setFehler(fehlerText(err));
    } finally {
      setBeschaeftigt(false);
    }
  }

  return (
    <details className="neue-idee-kasten">
      <summary className="neue-idee-schalter">Kommentar</summary>
      <form className="neue-idee-form" onSubmit={(e) => void onSubmit(e)}>
        {fehler && (
          <p className="fehler" role="alert">
            {fehler}
          </p>
        )}
        <div className="form-zeile">
          <label htmlFor={feldId}>{`Kommentar zu „${wofuer}“`}</label>
          <textarea
            id={feldId}
            rows={2}
            value={text}
            placeholder="Was soll besser werden, was fehlt?"
            onChange={(e) => setText(e.target.value)}
            disabled={beschaeftigt}
          />
        </div>
        <button type="submit" disabled={beschaeftigt || !text.trim()}>
          {beschaeftigt ? "Speichere …" : "Kommentar speichern"}
        </button>
      </form>
    </details>
  );
}

function Kachel({ f, kommentare, jetzt, onGespeichert }: {
  f: Feature;
  kommentare: readonly FeedbackEintrag[];
  jetzt: Date;
  onGespeichert: () => void;
}) {
  const stand = STAND[f.status] ?? { name: f.status || "ohne Stand", klasse: "status-offen" };
  const von = (u: string | null) => kommentare.filter((k) => (k.unterpunkt ?? null) === u);
  return (
    <li className="karte stapel" data-feature={f.id}>
      <div className="idee-kopf">
        <span className="idee-titel">{f.name}</span>
        <span className={`status ${stand.klasse}`}>{stand.name}</span>
      </div>
      {f.zweck && <p>{f.zweck}</p>}
      <Kommentare liste={von(null)} jetzt={jetzt} />
      <KommentarForm feature={f.id} unterpunkt={null} wofuer={f.name} onGespeichert={onGespeichert} />
      {f.unterpunkte.length > 0 && (
        <ul className="meine-feedbacks" aria-label={`Was ${f.name} können muss`}>
          {f.unterpunkte.map((u) => (
            <li key={u.id} className="mein-feedback" data-unterpunkt={u.id} data-da={u.da ? "ja" : "nein"}>
              <div className="mein-feedback-kopf">
                <span className="mein-feedback-titel">{u.name}</span>
                <span className={`status ${u.da ? "status-geloest" : "status-offen"}`}>{u.da ? "✓ da" : "fehlt"}</span>
              </div>
              <Kommentare liste={von(u.id)} jetzt={jetzt} />
              <KommentarForm feature={f.id} unterpunkt={u.id} wofuer={u.name} onGespeichert={onGespeichert} />
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

type Stand =
  | { art: "laedt" }
  | { art: "fehler"; text: string }
  | { art: "da"; features: Features; feedbacks: FeedbackEintrag[] };

/** Bau › Features: the list the main session keeps, with the user's comments from the feedback. */
export function SeiteFeatures() {
  const [stand, setStand] = useState<Stand>({ art: "laedt" });
  const lade = useCallback(() => {
    let aktiv = true;
    Promise.all([featuresListe(), feedbackListe()]).then(
      ([features, feedbacks]) => aktiv && setStand({ art: "da", features, feedbacks }),
      (e) => aktiv && setStand({ art: "fehler", text: fehlerText(e) }),
    );
    return () => {
      aktiv = false;
    };
  }, []);
  useEffect(lade, [lade]);

  const jetzt = new Date();
  return (
    <section className="breit" aria-labelledby="h-features">
      <h2 id="h-features" className="mit-aktion">
        <Hilfe
          name="Features"
          text="Die großen Features und was sie können müssen, aus features.json im Vault. Die Hauptsitzung pflegt die Liste; deine Kommentare landen als Feedback bei ihr."
        >
          Features
        </Hilfe>
        <button type="button" className="verweis" onClick={() => void lade()}>
          Neu lesen
        </button>
      </h2>
      {stand.art === "laedt" && <p className="gedaempft">Features werden gelesen …</p>}
      {stand.art === "fehler" && <p className="fehler">{stand.text}</p>}
      {stand.art === "da" && !stand.features.vorhanden && (
        <p className="gedaempft">
          Noch keine Feature-Liste. Die Hauptsitzung legt sie als <code>features.json</code> im Vault an, danach stehen die Features hier.
        </p>
      )}
      {stand.art === "da" && stand.features.vorhanden && (
        // One column on purpose: tiles of unequal height side by side would leave holes.
        <ul className="feature-liste stapel" aria-label="Features">
          {stand.features.features.map((f) => (
            <Kachel
              key={f.id}
              f={f}
              kommentare={stand.feedbacks.filter((k) => k.feature === f.id)}
              jetzt={jetzt}
              onGespeichert={() => void lade()}
            />
          ))}
        </ul>
      )}
    </section>
  );
}
