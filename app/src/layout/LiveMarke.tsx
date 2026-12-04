// Marks development builds ("tauri dev", the live mode used for building and debugging) so they can never be
// mistaken for the installed app. Release builds drop this completely because import.meta.env.DEV is false there.
// Hidden over a test vault (layout.css): its stripe says what it is, and "Kopie" would be wrong there.
export function LiveMarke() {
  if (!import.meta.env.DEV) return null;
  return (
    <div className="live-marke" role="note" title="Entwicklungsversion: arbeitet auf einer Kopie des Vaults, Fortschritt wird nicht gespeichert">
      LIVE · Kopie · Fortschritt wird nicht gespeichert
    </div>
  );
}
