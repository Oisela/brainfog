// Fit of an applet page in a tile on the board (AR1). Runs in the applet frame after the kit and
// the applet's own script, only when the host marked the page `data-einpassen` (a tile cannot
// scroll). A page whose content reaches past the frame, with or without the kit, is drawn
// smaller until all of it shows. One that fits (a responsive one) is left alone. Below
// MIN_ZOOM it stays readable and scrolls rather than shrinking further.
(function () {
  "use strict";
  var MIN_ZOOM = 0.5;
  var de = document.documentElement;
  if (de.dataset.einpassen !== "1") return;
  var geplant = false;
  function passeEin() {
    geplant = false;
    var body = document.body;
    if (!body) return;
    // Measured at full size, or the shrunken page would always look as if it fits.
    body.style.removeProperty("zoom");
    var f = Math.min(window.innerWidth / (de.scrollWidth || 1), window.innerHeight / (de.scrollHeight || 1));
    if (f < 0.99) body.style.setProperty("zoom", String(Math.max(f, MIN_ZOOM)));
  }
  function plane() {
    if (geplant) return;
    geplant = true;
    requestAnimationFrame(passeEin);
  }
  window.addEventListener("resize", plane);
  // The applet builds its parts after the load; only new or removed elements count, not a value
  // that is written as text in every frame.
  new MutationObserver(function (liste) {
    if (liste.some(function (m) { return m.addedNodes.length || m.removedNodes.length; })) plane();
  }).observe(document.documentElement, { childList: true, subtree: true });
  window.addEventListener("load", plane);
  plane();
})();
