/**
 * Reopens the vault from the last run. A vault that moved or whose drive is missing
 * is forgotten, so the hint shows once instead of on every start.
 * Returns null if the user picked a vault meanwhile; the caller then keeps their choice.
 */
export async function starteVault(q) {
    const ueberholt = () => q.ueberholt?.() ?? false;
    const aktuell = await q.info().catch(() => null);
    if (ueberholt())
        return null;
    if (aktuell)
        return { vault: aktuell, hinweis: null };
    const pfad = q.letzterPfad();
    if (!pfad)
        return { vault: null, hinweis: null };
    try {
        const vault = await q.open(pfad);
        return ueberholt() ? null : { vault, hinweis: null };
    }
    catch {
        if (ueberholt())
            return null;
        q.vergiss();
        return { vault: null, hinweis: `Zuletzt geöffneter Vault nicht gefunden: ${pfad}` };
    }
}
export function fehlerText(e) {
    return `Vault konnte nicht geöffnet werden: ${String(e)}`;
}
