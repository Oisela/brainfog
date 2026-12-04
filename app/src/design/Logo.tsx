/**
 * The word mark: "Brainfog" with the small warm-white light as the dot of the i (30. 11.:
 * always like this, everywhere in the app). On a small dark plate, since white light does not show
 * on light paper. The i is dotless, so the dot can be the light (design/notizbuch.css).
 */
export function Logo() {
  return (
    <span className="logo" role="img" aria-label="Brainfog">
      <span aria-hidden="true">
        Bra<span className="licht">ı</span>nfog
      </span>
    </span>
  );
}
