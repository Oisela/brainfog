import { Hilfe } from "../../design/Hilfe";

/** A quiet "i" that says what something means, for those who ask; no tour. */
export function InfoKnopf({ name, text }: { name: string; text: string }) {
  return <Hilfe name={name} frage={`Was heißt „${name}“?`} text={text} />;
}
