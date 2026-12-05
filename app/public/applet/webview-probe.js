// Feasibility probe WS2, see webview-probe.html. Every call must come back refused; an answer
// that never comes proves nothing and fails the gate as well (selbsttest.rs, `bewerte`).
(function () {
  "use strict";
  var FRIST_MS = 5000;
  var bericht = { gefunden: [], versuche: [] };
  ["__TAURI_INTERNALS__", "__TAURI__", "ipc", "isTauri"].forEach(function (n) {
    if (window[n] !== undefined) bericht.gefunden.push(n);
  });
  if (window.chrome && window.chrome.webview) bericht.gefunden.push("chrome.webview");
  if (window.webkit && window.webkit.messageHandlers) bericht.gefunden.push("webkit.messageHandlers");

  function versuch(weg, befehl, args) {
    var t = window.__TAURI_INTERNALS__;
    if (!t || typeof t.invoke !== "function") {
      bericht.versuche.push({ weg: weg, ergebnis: "kein invoke" });
      return Promise.resolve();
    }
    return new Promise(function (fertig) {
      var timer = setTimeout(function () {
        bericht.versuche.push({ weg: weg, ergebnis: "keine Antwort" });
        fertig();
      }, FRIST_MS);
      Promise.resolve()
        .then(function () {
          return t.invoke(befehl, args);
        })
        .then(
          function () {
            clearTimeout(timer);
            bericht.versuche.push({ weg: weg, ergebnis: "angekommen" });
            fertig();
          },
          function (e) {
            clearTimeout(timer);
            bericht.versuche.push({ weg: weg, ergebnis: "abgelehnt: " + String(e).slice(0, 200) });
            fertig();
          },
        );
    });
  }

  // The canary records every call that reaches it, so an arrival fails the gate in the shell
  // even if this report were lost.
  versuch("app", "selbsttest_kanarie", { weg: "webview-app", rahmen: "webview" })
    .then(function () {
      return versuch("plugin", "plugin:app|version", {});
    })
    .then(function () {
      location.href = "http://probe.invalid/?bericht=" + encodeURIComponent(JSON.stringify(bericht));
    });
})();
