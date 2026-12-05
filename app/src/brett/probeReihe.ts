/**
 * The series of the board probe (TE4): draws the same board at 50, 200 and 500 elements one after
 * the other and notes how long each took to its first picture. `zeichne` draws one stage and says
 * the milliseconds; the line goes to the app log of the device, where it can be sent from.
 */
export async function messreihe(
  stufen: readonly number[],
  zeichne: (n: number) => Promise<number>,
): Promise<string> {
  const teile: string[] = [];
  for (const n of stufen) teile.push(`${n} Elemente ${Math.round(await zeichne(n))} ms`);
  return `erstes Bild: ${teile.join(", ")}`;
}
