import { uebersetze, useAppSprache } from "./appSprache";
import { useGespeichert } from "./gespeichert";
import { SUCHMASCHINEN, useSuchmaschine } from "./suchmaschine";
import { Zeile } from "./Zeile";

/** Segmented setting for the search engine used when typing a search query in whiteboard web tiles. */
export function SuchmaschineEinstellung() {
  const [maschine, setzeMaschine] = useSuchmaschine();
  const [sprache] = useAppSprache();
  const { melde } = useGespeichert();
  const name = uebersetze(sprache, "Suchmaschine für Web-Kacheln", "Search engine for web tiles");
  const hilfe = uebersetze(
    sprache,
    "Wird genutzt, wenn du in einer Web-Kachel im Whiteboard statt einer URL einen Suchbegriff eingibst. Vorhandene Links werden zuerst vorgeschlagen.",
    "Used when you enter a search term instead of a URL in a whiteboard web tile. Existing links are suggested first.",
  );
  return (
    <Zeile name={name} hilfe={hilfe}>
      <span className="auswahl" role="group" aria-label={name}>
        {SUCHMASCHINEN.map((m) => (
          <button
            key={m.id}
            type="button"
            aria-pressed={m.id === maschine}
            title={`${name}: ${m.name}`}
            onClick={() => {
              setzeMaschine(m.id);
              melde("darstellung");
            }}
          >
            {m.name}
          </button>
        ))}
      </span>
    </Zeile>
  );
}
