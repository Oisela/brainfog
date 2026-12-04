//! Test-Vault and Datei-Vault additions for v0.6, plus the broken-formula test switch.

use std::collections::HashMap;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};

use chrono::{DateTime, FixedOffset};
use serde_json::{json, Value};

use crate::atomic::write_atomic;
#[cfg(unix)] // only the chmod of umzug.sh below needs it
use crate::error::io;
use crate::log::Event;
use crate::objekte::{self, Typ};
use crate::{bretter, dateien, notizen, pdf, slug, tafeln, Error, Id, Result, Vault};

const FACH_TITEL: &str = "Theoretische Physik III";
const SKRIPT_REL: &str = "09-Theoretische Physik III/Skriptum/Teil 1/Elektrostatik.pdf";
const FORMEL_SEITE: usize = 42;

static KAPUTTE_FORMEL_BENUTZT: AtomicBool = AtomicBool::new(false);

/// Test-only switch for test 26: when `LERN_TEST_KAPUTTE_FORMEL=1` and `vault` is a test vault,
/// appends `\frac{1}{` on the first call per process so KaTeX fails once and the tutor retries.
pub fn kaputte_formel(vault: &Vault, formel: &str) -> String {
    let an = std::env::var_os("LERN_TEST_KAPUTTE_FORMEL").is_some_and(|v| v == "1");
    kaputte_formel_mit(vault, formel, an, &KAPUTTE_FORMEL_BENUTZT)
}

pub(crate) fn kaputte_formel_mit(
    vault: &Vault,
    formel: &str,
    schalter_an: bool,
    benutzt: &AtomicBool,
) -> String {
    // Check the switch and test-vault flag before consuming the one-shot flag so real vaults or
    // disabled runs never arm or disarm it.
    if schalter_an && vault.info().test && !benutzt.swap(true, Ordering::AcqRel) {
        format!("{formel}\\frac{{1}}{{")
    } else {
        formel.to_string()
    }
}

/// Adds v0.6 old-format contents to a freshly created test vault: subject, topics, lesson, two
/// interactive applets, an HTML tafel, and two notes (one with a link and SVG image, one without
/// a subject).
pub(super) fn erzeuge(vault: &Vault, jetzt: DateTime<FixedOffset>) -> Result<()> {
    let vorhandene_id = notizen::liste(vault)?
        .notizen
        .into_iter()
        .find(|n| n.titel == "Notiz im Test-Vault")
        .map(|n| n.id)
        .ok_or_else(|| Error::Rejected("Notiz im Test-Vault fehlt.".into()))?;

    let fach = Id::new();
    let fach_ordner = vault
        .path("faecher")
        .join(format!("{fach}-{}", slug::slug(FACH_TITEL)));
    let fach_md = format!(
        "---\nid: {fach}\ntyp: fach\nschema: 1\ntitel: {FACH_TITEL}\nkurz: TP3\nuni: true\n---\n\
         Drittes synthetisches Fach des Test-Vaults (Elektrodynamik).\n"
    );
    write_atomic(&fach_ordner.join("fach.md"), fach_md.as_bytes())?;

    let thema_gauss = schreibe_thema(&fach_ordner, fach, "Gaußsches Gesetz", "gauss-fluss")?;
    schreibe_thema(&fach_ordner, fach, "Feld einer Punktladung", "feld-3d")?;

    schreibe_gauss_lektion(&fach_ordner, fach, thema_gauss)?;
    schreibe_applets(vault)?;
    schreibe_html_tafel(vault, thema_gauss, jetzt)?;

    write_atomic(&vault.path("anhang/gauss-kugel.svg"), GAUSS_SVG.as_bytes())?;
    let n1 = notizen::anlegen(
        vault,
        "Gaußsches Gesetz (Notiz)",
        Some(fach),
        &[thema_gauss],
        &[],
    )?;
    let n1_text = format!(
        "Der elektrische Fluss durch eine geschlossene Hülle hängt nur von der eingeschlossenen Ladung ab:\n\n\
         $$\\oint_{{\\partial V}} \\vec{{E}} \\cdot d\\vec{{A}} = \\frac{{Q}}{{\\varepsilon_0}}$$\n\n\
         Siehe auch [[{vorhandene_id}|Notiz im Test-Vault]].\n\n\
         ![Gaußsche Kugel um Punktladung](anhang/gauss-kugel.svg)"
    );
    notizen::speichern(vault, n1.id, &n1_text, &n1.stand)?;

    let n2 = notizen::anlegen(vault, "Lose Notiz ohne Fach", None, &[], &[])?;
    notizen::speichern(
        vault,
        n2.id,
        "Notiz ohne Fachzugehörigkeit zum Prüfen des Umzugs nach Notizen/.",
        &n2.stand,
    )?;
    Ok(())
}

fn schreibe_thema(ordner: &Path, fach: Id, titel: &str, applet: &str) -> Result<Id> {
    let id = Id::new();
    let text = format!(
        "---\nid: {id}\ntyp: thema\nschema: 1\ntitel: {titel}\nfach: {fach}\napplet: {applet}\n---\n\
         Synthetisches Thema des Test-Vaults.\n"
    );
    write_atomic(
        &ordner.join("themen").join(slug::file_name(&id, titel)),
        text.as_bytes(),
    )?;
    Ok(id)
}

fn schreibe_gauss_lektion(ordner: &Path, fach: Id, thema: Id) -> Result<()> {
    let id = Id::new();
    let titel = "Gaußsches Gesetz";
    let text = format!(
        "---\nid: {id}\ntyp: lektion\nschema: 1\ntitel: {titel}\nfach: {fach}\nthema: {thema}\n\
         applet: gauss-fluss\ndauer_min: 5\nki: geprueft\n---\n\
         Aus dem Skript (synthetisch, Kapitel 1):\n\n\
         > Für eine Punktladung $Q$ im Mittelpunkt einer Kugel mit Radius $r$ gilt \
         $E(r) = \\frac{{Q}}{{4\\pi\\varepsilon_0 r^2}}$.\n\n\
         ## Kugeloberfläche und Fluss {{#s-flaeche}}\n\n\
         ```szene\npreset: grundzustand\n```\n\n\
         :::frage\nWas passiert mit dem gesamten elektrischen Fluss $\\Phi$, wenn sich der Radius $R$ der Gauß-Kugel verdoppelt?\n\n\
         - [ ] $\\Phi$ wird viermal so klein.\n- [x] $\\Phi$ bleibt gleich.\n- [ ] $\\Phi$ verdoppelt sich.\n:::\n\n\
         :::kernaussage\nDer elektrische Fluss durch eine geschlossene Fläche ist $\\Phi = Q / \\varepsilon_0$, unabhängig vom Radius.\n:::\n"
    );
    write_atomic(
        &ordner.join("lektionen").join(slug::file_name(&id, titel)),
        text.as_bytes(),
    )
}

fn schreibe_applets(vault: &Vault) -> Result<()> {
    let applets = vault.path("applets");
    let dateien = [
        ("gauss-fluss/meta.json", GAUSS_META),
        ("gauss-fluss/applet.js", GAUSS_JS),
        ("feld-3d/meta.json", FELD_3D_META),
        ("feld-3d/applet.js", FELD_3D_JS),
    ];
    for (rel, inhalt) in dateien {
        write_atomic(&applets.join(rel), inhalt.as_bytes())?;
    }
    Ok(())
}

fn schreibe_html_tafel(vault: &Vault, thema: Id, jetzt: DateTime<FixedOffset>) -> Result<()> {
    let thema_s = thema.to_string();
    let t = tafeln::neu(
        vault,
        "Gauß für eine Punktladung",
        tafeln::Quelle::Html(GAUSS_TAFEL_HTML),
        Some(&thema_s),
        &[],
        jetzt,
    )?;
    tafeln::schreiben(vault, &t)?;
    Ok(())
}

/// Adds v0.6 Datei-Vault contents after `geraet2/`: 48-page Elektrostatik script, frontmatter MD
/// file, registers Vault A with Cortex ON, creates the "Gauß und Coulomb" whiteboard, and writes
/// `<ort>/umzug.sh`.
pub(super) fn datei_vaults(gedaechtnis: &Vault, ort: &Path) -> Result<()> {
    let va_ordner = ort.join("vault-a");
    let skript_pfad = va_ordner.join(SKRIPT_REL);
    write_atomic(&skript_pfad, &super::v07::elektrostatik())?;

    let md_pfad = va_ordner.join("09-Theoretische Physik III/Notizen/Gaußsches Gesetz.md");
    write_atomic(&md_pfad, MD_MIT_KOPF.as_bytes())?;

    let eingerichtet = dateien::einrichten(gedaechtnis, &va_ordner)?;
    dateien::einlesen(gedaechtnis, eingerichtet.id)?;
    dateien::schalter_setzen(
        gedaechtnis,
        eingerichtet.id,
        "09-Theoretische Physik III",
        dateien::Schalter::Cortex,
        true,
    )?;

    whiteboard_anlegen(gedaechtnis)?;
    umzug_skript_schreiben(gedaechtnis, ort, &va_ordner)?;
    Ok(())
}

fn whiteboard_anlegen(vault: &Vault) -> Result<()> {
    let faecher = objekte::list(vault, Typ::Fach)?.0;
    let fach = faecher
        .iter()
        .find(|f| f.titel() == FACH_TITEL)
        .and_then(|f| f.id())
        .map(|id| id.to_string())
        .ok_or_else(|| Error::Rejected(format!("Fach „{FACH_TITEL}“ fehlt.")))?;
    let skript_quelle = pdf::bestand(vault)?
        .into_iter()
        .find(|f| f.quelle == SKRIPT_REL || f.quelle.ends_with("/Elektrostatik.pdf"))
        .map(|f| f.quelle)
        .ok_or_else(|| {
            Error::Rejected("Elektrostatik.pdf wird über pdf::bestand nicht gefunden.".into())
        })?;

    let jetzt = chrono::Local::now().fixed_offset();
    // A whiteboard of its Cortex (test finding 1): with `fach` alone the overview did not list it.
    let kopf = bretter::whiteboards::anlegen_als(
        vault,
        "09-Theoretische Physik III",
        "Gauß und Coulomb",
        Some(&fach),
        None,
        jetzt,
    )?;

    let id_rechn = Id::new().to_string();
    let id_graph = Id::new().to_string();
    let id_tab = Id::new().to_string();
    let id_text = Id::new().to_string();
    let id_aus = Id::new().to_string();

    let ereignisse = vec![
        event(json!({
            "art": "brett_lege",
            "schritt": 1,
            "wer": "tutor",
            "satz": "Vom Gaußschen Gesetz zum Feld einer Punktladung.",
            "element": {
                "art": "rechnung",
                "id": id_rechn,
                "x": 4, "y": 4, "b": 44,
                "titel": "Gaußscher Fluss zur Feldstärke",
                "zeilen": [
                    {
                        "links": "$\\oint_{\\partial V} \\vec{E}\\cdot d\\vec{A}$",
                        "zeichen": "=",
                        "rechts": "$\\frac{Q}{\\varepsilon_0}$",
                        "warum": "Gaußsches Gesetz"
                    },
                    {
                        "links": "$4\\pi r^2 E(r)$",
                        "zeichen": "=",
                        "rechts": "$\\frac{Q}{\\varepsilon_0}$",
                        "warum": "Kugelsymmetrie"
                    },
                    {
                        "links": "$E(r)$",
                        "zeichen": "=",
                        "rechts": "$\\frac{Q}{4\\pi\\varepsilon_0 r^2}$",
                        "warum": "Coulomb-Feld"
                    }
                ]
            }
        })),
        event(json!({
            "art": "brett_lege",
            "schritt": 2,
            "wer": "tutor",
            "element": {
                "art": "graph",
                "id": id_graph,
                "x": 52, "y": 4, "b": 44, "h": 34,
                "titel": "Betrag des E-Felds $E(r)$",
                "variable": "r",
                "funktionen": [{"ausdruck": "9 / (r^2)", "name": "E(r) für 1 nC"}],
                "x_achse": {"name": "r", "einheit": "m", "von": 0.5, "bis": 4.0},
                "y_achse": {"name": "E", "einheit": "V/m", "von": 0.0, "bis": 40.0}
            }
        })),
        event(json!({
            "art": "brett_lege",
            "schritt": 3,
            "wer": "tutor",
            "element": {
                "art": "tabelle",
                "id": id_tab,
                "x": 52, "y": 42, "b": 44, "h": 26,
                "titel": "Messwerte zu $E(r)$",
                "graph": id_graph,
                "spalten": [
                    {"name": "Abstand $r$", "einheit": "m"},
                    {"name": "Feldstärke $E$", "einheit": "V/m"}
                ],
                "zeilen": [
                    [1.0, 9.0],
                    [2.0, 2.25],
                    [3.0, 1.0]
                ]
            }
        })),
        event(json!({
            "art": "brett_lege",
            "schritt": 4,
            "wer": "tutor",
            "element": {
                "art": "text",
                "id": id_text,
                "x": 4, "y": 36, "b": 44,
                "text": "Merksatz: Verdoppelt man den Abstand $r$, sinkt $E(r)$ auf ein Viertel, während der Fluss $\\Phi = 4\\pi r^2 E$ konstant bleibt."
            }
        })),
        event(json!({
            "art": "brett_lege",
            "schritt": 5,
            "wer": "tutor",
            "element": {
                "art": "ausschnitt",
                "id": id_aus,
                "x": 4, "y": 54, "b": 44, "h": 28,
                "quelle": skript_quelle,
                "seite": FORMEL_SEITE,
                "bereich": {"x": 0.08, "y": 0.08, "b": 0.84, "h": 0.25},
                "text": "Formel $E(r) = Q / (4\\pi\\varepsilon_0 r^2)$ im Skript Elektrostatik, Seite 42"
            }
        })),
        event(json!({
            "art": "brett_verbinde",
            "id": Id::new().to_string(),
            "wer": "tutor",
            "von": id_rechn,
            "nach": id_graph,
            "text": "1/r²-Abfall"
        })),
        event(json!({
            "art": "brett_verbinde",
            "id": Id::new().to_string(),
            "wer": "tutor",
            "von": id_aus,
            "nach": id_rechn,
            "text": "Skript S. 42"
        })),
    ];

    bretter::anhaengen_alle(vault, &kopf.id, ereignisse, jetzt)?;
    Ok(())
}

fn event(wert: Value) -> Event {
    match wert {
        Value::Object(map) => map,
        _ => unreachable!("board event literals are JSON objects"),
    }
}

fn umzug_skript_schreiben(vault: &Vault, ort: &Path, vault_a: &Path) -> Result<()> {
    let faecher: HashMap<String, String> = objekte::list(vault, Typ::Fach)?
        .0
        .into_iter()
        .filter_map(|f| Some((f.titel().to_string(), f.id()?.to_string())))
        .collect();
    let zuordnung = |titel: &str, ordner: &str| -> Result<String> {
        let id = faecher
            .get(titel)
            .ok_or_else(|| Error::Rejected(format!("Fach „{titel}“ fehlt.")))?;
        Ok(format!("{id}={ordner}"))
    };
    let z_mech = zuordnung("Testfach Mechanik", "03-Mechanik")?;
    let z_optik = zuordnung("Testfach Optik", "04-Optik")?;
    let z_tp3 = zuordnung(FACH_TITEL, "09-Theoretische Physik III")?;

    let vault_pfad = vault
        .root()
        .canonicalize()
        .unwrap_or_else(|_| vault.root().to_path_buf());
    let va_pfad = vault_a
        .canonicalize()
        .unwrap_or_else(|_| vault_a.to_path_buf());

    let skript = format!(
        "#!/bin/sh\nexec ${{LERN:-lern}} umzug --vault {} --nach {} --zuordnung {} --zuordnung {} --zuordnung {} \"$@\"\n",
        sh_quote(&vault_pfad.to_string_lossy()),
        sh_quote(&va_pfad.to_string_lossy()),
        sh_quote(&z_mech),
        sh_quote(&z_optik),
        sh_quote(&z_tp3),
    );
    let ziel = ort.join("umzug.sh");
    write_atomic(&ziel, skript.as_bytes())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mut perms = std::fs::metadata(&ziel).map_err(io(&ziel))?.permissions();
        perms.set_mode(0o755);
        std::fs::set_permissions(&ziel, perms).map_err(io(&ziel))?;
    }
    Ok(())
}

fn sh_quote(s: &str) -> String {
    format!("'{}'", s.replace('\'', "'\\''"))
}

const MD_MIT_KOPF: &str = "---\n\
tags:\n\
  - elektrostatik\n\
  - klausur\n\
aliases:\n\
  - Satz von Gauß\n\
---\n\
# Gaußsches Gesetz\n\n\
Der gesamte elektrische Fluss durch eine geschlossene Fläche ist proportional zur eingeschlossenen Ladung:\n\n\
$$\\Phi_E = \\oint_{\\partial V} \\vec{E} \\cdot d\\vec{A} = \\frac{Q_{\\text{innen}}}{\\varepsilon_0}$$\n";

const GAUSS_SVG: &str = "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 160 120\">\
<circle cx=\"80\" cy=\"60\" r=\"42\" fill=\"none\" stroke=\"#2b6cb0\" stroke-dasharray=\"5 4\" stroke-width=\"2\"/>\
<circle cx=\"80\" cy=\"60\" r=\"7\" fill=\"#c53030\"/>\
<line x1=\"80\" y1=\"10\" x2=\"80\" y2=\"38\" stroke=\"#2d3748\" stroke-width=\"1.5\"/>\
<line x1=\"80\" y1=\"82\" x2=\"80\" y2=\"110\" stroke=\"#2d3748\" stroke-width=\"1.5\"/>\
<line x1=\"30\" y1=\"60\" x2=\"58\" y2=\"60\" stroke=\"#2d3748\" stroke-width=\"1.5\"/>\
<line x1=\"102\" y1=\"60\" x2=\"130\" y2=\"60\" stroke=\"#2d3748\" stroke-width=\"1.5\"/>\
</svg>\n";

const GAUSS_TAFEL_HTML: &str = "<!DOCTYPE html>
<html lang=\"de\">
<head><meta charset=\"utf-8\"><title>Gauß für eine Punktladung</title></head>
<body>
  <main style=\"font-family: system-ui, sans-serif; padding: 1.5rem; max-width: 680px;\">
    <h1>Gaußsches Gesetz im Kugelfall</h1>
    <p>Aus der Kugelsymmetrie folgt $\\vec{E}(\\vec{r}) = E(r)\\,\\hat{e}_r$ auf einer Hülle vom Radius $r$:</p>
    <p>$$\\oint_{\\partial V} \\vec{E}\\cdot d\\vec{A} = 4\\pi r^2 E(r) = \\frac{Q}{\\varepsilon_0} \\implies E(r) = \\frac{Q}{4\\pi\\varepsilon_0 r^2}$$</p>
  </main>
</body>
</html>
";

const GAUSS_META: &str = r#"{
  "key": "gauss-fluss",
  "knoten": [],
  "messgroessen": {
    "Phi": {
      "einheit": "V m",
      "titel": "Elektrischer Fluss"
    },
    "E": {
      "einheit": "V/m",
      "titel": "Feldstärke auf Hülle"
    }
  },
  "parameter": {
    "Q": {
      "einheit": "nC",
      "max": 5,
      "min": -5,
      "schritt": 0.5,
      "standard": 2,
      "titel": "Ladung Q"
    },
    "R": {
      "einheit": "m",
      "max": 2.0,
      "min": 0.4,
      "schritt": 0.1,
      "standard": 1.0,
      "titel": "Kugelradius R"
    }
  },
  "presets": {
    "grundzustand": {
      "parameter": {
        "Q": 2,
        "R": 1.0
      },
      "titel": "Grundzustand"
    }
  },
  "protokoll": 1,
  "titel": "Gaußscher Fluss",
  "version": 1
}
"#;

const GAUSS_JS: &str = r##"// 2D-Applet zum Gaußschen Gesetz.
var EPS0 = 8.854187817e-12;
Kit.start({
  zeichnung: "canvas",
  anim: false,
  zeichne: function (ctx, w, info) {
    var cx = info.breite / 2;
    var cy = info.hoehe / 2;
    var skala = Math.min(info.breite, info.hoehe) * 0.22;
    var rPx = w.R * skala;

    ctx.strokeStyle = info.farben.gedimmt || info.farben.text;
    ctx.setLineDash([6, 4]);
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(cx, cy, rPx, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);

    var strahlen = 12;
    var laenge = 28 + Math.abs(w.Q) * 14;
    ctx.strokeStyle = info.farben.akzent || info.farben.text;
    ctx.lineWidth = 1.6;
    for (var i = 0; i < strahlen; i++) {
      var a = (i * Math.PI * 2) / strahlen;
      var ca = Math.cos(a), sa = Math.sin(a);
      var r0 = 14;
      var r1 = r0 + laenge;
      var x0 = cx + r0 * ca, y0 = cy + r0 * sa;
      var x1 = cx + r1 * ca, y1 = cy + r1 * sa;
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.stroke();
      if (w.Q !== 0) {
        var dir = w.Q > 0 ? 1 : -1;
        var tipX = w.Q > 0 ? x1 : x0;
        var tipY = w.Q > 0 ? y1 : y0;
        ctx.beginPath();
        ctx.moveTo(tipX, tipY);
        ctx.lineTo(tipX - dir * (6 * ca - 4 * sa), tipY - dir * (6 * sa + 4 * ca));
        ctx.moveTo(tipX, tipY);
        ctx.lineTo(tipX - dir * (6 * ca + 4 * sa), tipY - dir * (6 * sa - 4 * ca));
        ctx.stroke();
      }
    }

    ctx.fillStyle = w.Q >= 0 ? "#e05252" : "#3b82f6";
    ctx.beginPath();
    ctx.arc(cx, cy, 9, 0, Math.PI * 2);
    ctx.fill();
  },
  messgroessen: {
    Phi: function (w) { return (w.Q * 1e-9) / EPS0; },
    E: function (w) { return (w.Q * 1e-9) / (4 * Math.PI * EPS0 * w.R * w.R); },
  },
});
"##;

const FELD_3D_META: &str = r#"{
  "key": "feld-3d",
  "knoten": [],
  "messgroessen": {
    "E1": {
      "einheit": "V/m",
      "titel": "Feldstärke bei r = 1 m"
    }
  },
  "parameter": {
    "q": {
      "einheit": "nC",
      "max": 4,
      "min": -4,
      "schritt": 0.5,
      "standard": 2,
      "titel": "Punktladung q"
    }
  },
  "presets": {
    "grundzustand": {
      "parameter": {
        "q": 2
      },
      "titel": "Positive Punktladung"
    }
  },
  "protokoll": 1,
  "titel": "Feld einer Punktladung (3D)",
  "version": 1
}
"#;

const FELD_3D_JS: &str = r##"// Drehbare 3D-Projektion der Feldpfeile einer Punktladung ohne fremde Bibliothek.
var EPS0 = 8.854187817e-12;
var RICHTUNGEN = [];
(function () {
  var thetas = [0.45, 1.1, Math.PI / 2, Math.PI - 1.1, Math.PI - 0.45];
  for (var i = 0; i < thetas.length; i++) {
    var st = Math.sin(thetas[i]), ct = Math.cos(thetas[i]);
    var schritte = i === 2 ? 8 : 6;
    for (var j = 0; j < schritte; j++) {
      var phi = (j * Math.PI * 2) / schritte + i * 0.3;
      RICHTUNGEN.push([st * Math.cos(phi), ct, st * Math.sin(phi)]);
    }
  }
})();

Kit.start({
  zeichnung: "canvas",
  anim: true,
  zeichne: function (ctx, w, info) {
    var c = ctx.canvas;
    if (!c.__feld3d) {
      var st = { yaw: 0.5, pitch: 0.35, drag: false, lx: 0, ly: 0 };
      c.addEventListener("pointerdown", function (e) {
        st.drag = true;
        st.lx = e.clientX;
        st.ly = e.clientY;
        if (c.setPointerCapture) c.setPointerCapture(e.pointerId);
      });
      c.addEventListener("pointermove", function (e) {
        if (!st.drag) return;
        st.yaw += (e.clientX - st.lx) * 0.01;
        st.pitch = Math.max(-1.3, Math.min(1.3, st.pitch + (e.clientY - st.ly) * 0.01));
        st.lx = e.clientX;
        st.ly = e.clientY;
      });
      c.addEventListener("pointerup", function () { st.drag = false; });
      c.addEventListener("pointercancel", function () { st.drag = false; });
      c.__feld3d = st;
    }

    var rot = c.__feld3d;
    var cyaw = Math.cos(rot.yaw), syaw = Math.sin(rot.yaw);
    var cp = Math.cos(rot.pitch), sp = Math.sin(rot.pitch);
    var cx = info.breite / 2, cy = info.hoehe / 2;
    var rMax = Math.min(info.breite, info.hoehe) * 0.36;
    var proj = function (p) {
      var x1 = p[0] * cyaw + p[2] * syaw;
      var z1 = -p[0] * syaw + p[2] * cyaw;
      var y2 = p[1] * cp - z1 * sp;
      var z2 = p[1] * sp + z1 * cp;
      var k = 3.2 / (3.2 - z2 * 0.6);
      return [cx + x1 * rMax * k, cy - y2 * rMax * k, z2];
    };

    var staerke = 0.35 + Math.abs(w.q) * 0.14;
    var sortiert = [];
    for (var i = 0; i < RICHTUNGEN.length; i++) {
      var d = RICHTUNGEN[i];
      var a = proj([d[0] * 0.25, d[1] * 0.25, d[2] * 0.25]);
      var b = proj([d[0] * (0.25 + staerke), d[1] * (0.25 + staerke), d[2] * (0.25 + staerke)]);
      sortiert.push({ a: a, b: b, z: (a[2] + b[2]) / 2 });
    }
    sortiert.sort(function (u, v) { return u.z - v.z; });

    ctx.lineWidth = 1.6;
    for (var i = 0; i < sortiert.length; i++) {
      var s = sortiert[i];
      ctx.strokeStyle = info.farben.akzent || info.farben.text;
      ctx.beginPath();
      ctx.moveTo(s.a[0], s.a[1]);
      ctx.lineTo(s.b[0], s.b[1]);
      ctx.stroke();
      if (w.q !== 0) {
        var von = w.q > 0 ? s.a : s.b;
        var nach = w.q > 0 ? s.b : s.a;
        var dx = nach[0] - von[0], dy = nach[1] - von[1];
        var len = Math.hypot(dx, dy) || 1;
        var ux = dx / len, uy = dy / len;
        ctx.beginPath();
        ctx.moveTo(nach[0], nach[1]);
        ctx.lineTo(nach[0] - ux * 6 + uy * 3.5, nach[1] - uy * 6 - ux * 3.5);
        ctx.moveTo(nach[0], nach[1]);
        ctx.lineTo(nach[0] - ux * 6 - uy * 3.5, nach[1] - uy * 6 + ux * 3.5);
        ctx.stroke();
      }
    }

    ctx.fillStyle = w.q >= 0 ? "#e05252" : "#3b82f6";
    ctx.beginPath();
    ctx.arc(cx, cy, 8, 0, Math.PI * 2);
    ctx.fill();
  },
  messgroessen: {
    E1: function (w) { return (w.q * 1e-9) / (4 * Math.PI * EPS0); },
  },
});
"##;
