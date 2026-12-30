import { Logo } from "../design/Logo";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import StartHinweis from "../update/StartHinweis";

interface Props {
  fehler: string | null;
  onWaehle: () => void;
}

export function VaultWahl({ fehler, onWaehle }: Props) {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  return (
    <main className="start">
      <h1>
        <Logo />
      </h1>
      <section className="karte stapel">
        <p>{t("Wähle den Ordner deines Vaults.", "Choose your vault folder.")}</p>
        <button className="primaer" onClick={onWaehle} autoFocus>
          {t("Vault öffnen", "Open vault")}
        </button>
      </section>
      {fehler && <p className="fehler">{fehler}</p>}
      <StartHinweis />
    </main>
  );
}
