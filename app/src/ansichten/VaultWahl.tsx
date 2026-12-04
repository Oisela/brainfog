import { Logo } from "../design/Logo";
import StartHinweis from "../update/StartHinweis";

interface Props {
  fehler: string | null;
  onWaehle: () => void;
}

export function VaultWahl({ fehler, onWaehle }: Props) {
  return (
    <main className="start">
      <h1>
        <Logo />
      </h1>
      <section className="karte stapel">
        <p>Wähle den Ordner deines Vaults.</p>
        <button className="primaer" onClick={onWaehle} autoFocus>
          Vault öffnen
        </button>
      </section>
      {fehler && <p className="fehler">{fehler}</p>}
      <StartHinweis />
    </main>
  );
}
