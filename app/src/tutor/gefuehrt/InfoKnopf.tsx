import { Hilfe } from "../../design/Hilfe";
import { uebersetze, useAppSprache } from "../../einstellungen/appSprache";

/** A quiet "i" that says what something means, for those who ask; no tour. */
export function InfoKnopf({ name, text }: { name: string; text: string }) {
  const [sprache] = useAppSprache();
  return <Hilfe name={name} frage={uebersetze(sprache, `Was heißt „${name}“?`, `What does "${name}" mean?`)} text={text} />;
}
