use std::path::{Path, PathBuf};

use super::*;

const FACH: &str = "01M61H2CE45YKR6N0PCTWSMM3C";
const FACH_ORDNER: &str = "faecher/01M61H2CE45YKR6N0PCTWSMM3C-testfach-mechanik";
const FEDERPENDEL: &str = "01M61H2CKRFX9D24ABQ3HJ2CND";
const KNOTEN_FEDER: &str = "01M61H2CXWNDKDPCMWBTHB7E1W";

fn kopiere(von: &Path, nach: &Path) {
    std::fs::create_dir_all(nach).unwrap();
    for e in std::fs::read_dir(von).unwrap() {
        let e = e.unwrap();
        let ziel = nach.join(e.file_name());
        if e.file_type().unwrap().is_dir() {
            kopiere(&e.path(), &ziel);
        } else {
            std::fs::copy(e.path(), ziel).unwrap();
        }
    }
}

/// A copy of the synthetic example vault. `test-feder` gets an `applet.js` so it would open.
fn vault() -> (tempfile::TempDir, Vault) {
    let dir = tempfile::tempdir().unwrap();
    let beispiel = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../docs/beispiel/vault");
    kopiere(&beispiel, dir.path());
    let vault = Vault::open(dir.path()).unwrap();
    schreibe(&vault, "applets/test-feder/applet.js", "Kit.start({});\n");
    (dir, vault)
}

fn schreibe(vault: &Vault, rel: &str, text: &str) {
    let pfad = vault.path(rel);
    std::fs::create_dir_all(pfad.parent().unwrap()).unwrap();
    std::fs::write(pfad, text).unwrap();
}

/// A valid applet folder: the example `meta.json` with another key, title and nodes.
fn applet(vault: &Vault, key: &str, titel: &str, knoten: &[&str]) {
    let beispiel = std::fs::read_to_string(vault.path("applets/test-feder/meta.json")).unwrap();
    let mut meta: Value = serde_json::from_str(&beispiel).unwrap();
    meta["key"] = Value::from(key);
    meta["titel"] = Value::from(titel);
    meta["knoten"] = Value::from(knoten.to_vec());
    schreibe(
        vault,
        &format!("applets/{key}/meta.json"),
        &serde_json::to_string_pretty(&meta).unwrap(),
    );
    schreibe(
        vault,
        &format!("applets/{key}/applet.js"),
        "Kit.start({});\n",
    );
}

fn thema(vault: &Vault, id: &str, titel: &str, extra: &str) {
    schreibe(
        vault,
        &format!("{FACH_ORDNER}/themen/{id}-t.md"),
        &format!(
            "---\nid: {id}\ntyp: thema\nschema: 1\ntitel: {titel}\nfach: {FACH}\n{extra}---\n"
        ),
    );
}

fn lektion(vault: &Vault, id: &str, extra: &str) {
    schreibe(
        vault,
        &format!("{FACH_ORDNER}/lektionen/{id}-l.md"),
        &format!("---\nid: {id}\ntyp: lektion\nschema: 1\ntitel: L\n{extra}---\nText.\n"),
    );
}

fn liste(vault: &Vault) -> Vec<AppletZeile> {
    applets_liste(vault, FACH).unwrap().expect("subject exists")
}

fn keys(zeilen: &[AppletZeile]) -> Vec<&str> {
    zeilen.iter().map(|z| z.key.as_str()).collect()
}

#[test]
fn example_vault_lists_its_applet_with_topic_and_version() {
    let (_d, v) = vault();
    let zeilen = liste(&v);
    assert_eq!(
        zeilen,
        vec![AppletZeile {
            key: "test-feder".into(),
            titel: "Test-Federpendel".into(),
            version: Some(1),
            kapitel: None,
            kapitel_titel: None,
            themen: vec![AppletThema {
                id: FEDERPENDEL.into(),
                titel: "Federpendel".into(),
                kapitel: None,
                nr: None,
            }],
            kaputt: None,
        }]
    );
}

#[test]
fn unknown_subject_is_none() {
    let (_d, v) = vault();
    assert_eq!(
        applets_liste(&v, "01M61H2CE45YKR6N0PCTWSMM00").unwrap(),
        None
    );
}

#[test]
fn vault_without_applets_folder_lists_missing_folder_as_broken() {
    let (_d, v) = vault();
    std::fs::remove_dir_all(v.path("applets")).unwrap();
    let zeilen = liste(&v);
    assert_eq!(keys(&zeilen), ["test-feder"]);
    assert_eq!(
        zeilen[0].kaputt.as_deref(),
        Some("Ordner applets/test-feder/ fehlt")
    );
    assert_eq!(zeilen[0].titel, "test-feder");
}

#[test]
fn missing_applet_js_is_reported_not_fatal() {
    let (_d, v) = vault();
    std::fs::remove_file(v.path("applets/test-feder/applet.js")).unwrap();
    let zeilen = liste(&v);
    assert_eq!(zeilen[0].kaputt.as_deref(), Some("applet.js fehlt"));
    assert_eq!(zeilen[0].titel, "Test-Federpendel");
}

#[test]
fn broken_meta_json_is_reported_and_the_rest_still_listed() {
    let (_d, v) = vault();
    applet(&v, "heil", "Heil", &[]);
    schreibe(&v, "applets/kaputt/meta.json", "{ nicht json");
    schreibe(&v, "applets/kaputt/applet.js", "// test\n");
    thema(&v, "01M61H2CKRFX9D24ABQ3HJ2C01", "Zwei", "applet: kaputt\n");
    thema(&v, "01M61H2CKRFX9D24ABQ3HJ2C02", "Drei", "applet: heil\n");
    let zeilen = liste(&v);
    let kaputt = zeilen.iter().find(|z| z.key == "kaputt").unwrap();
    assert!(
        kaputt
            .kaputt
            .as_deref()
            .unwrap()
            .starts_with("meta.json ist kein gültiges JSON"),
        "{kaputt:?}"
    );
    assert_eq!(kaputt.titel, "kaputt");
    assert_eq!(kaputt.version, None);
    let heil = zeilen.iter().find(|z| z.key == "heil").unwrap();
    assert_eq!(heil.kaputt, None);
}

#[test]
fn missing_fields_fall_back_to_key_and_no_version() {
    let (_d, v) = vault();
    schreibe(&v, "applets/karg/meta.json", "{}");
    schreibe(&v, "applets/karg/applet.js", "// test\n");
    thema(&v, "01M61H2CKRFX9D24ABQ3HJ2C01", "Karg", "applet: karg\n");
    let zeilen = liste(&v);
    let karg = zeilen.iter().find(|z| z.key == "karg").unwrap();
    assert_eq!(karg.titel, "karg");
    assert_eq!(karg.version, None);
    assert_eq!(karg.themen.len(), 1);
    // Listed, but `meta.json` lacks required fields, so the app could not open it.
    assert!(karg.kaputt.as_deref().unwrap().starts_with("meta.json: "));
}

#[test]
fn nodes_in_meta_tie_an_applet_to_their_topics() {
    let (_d, v) = vault();
    // The example lesson names `test-feder`; nodes alone must be enough for another applet.
    applet(&v, "nur-knoten", "Nur über Knoten", &[KNOTEN_FEDER]);
    applet(&v, "fremd", "Fremd", &["01M61H2CXWNDKDPCMWBTHB7E00"]);
    applet(&v, "ohne", "Ohne Bezug", &[]);
    let zeilen = liste(&v);
    assert_eq!(keys(&zeilen), ["nur-knoten", "test-feder"]);
    assert_eq!(zeilen[0].themen[0].id, FEDERPENDEL);
}

#[test]
fn a_node_of_the_subject_without_topic_ties_the_applet_to_it() {
    let (_d, v) = vault();
    schreibe(
        &v,
        "knoten/01M61H2CXWNDKDPCMWBTHB7E02-lose.md",
        &format!(
            "---\nid: 01M61H2CXWNDKDPCMWBTHB7E02\ntyp: knoten\nschema: 1\ntitel: Lose\nart: formel\nfach: {FACH}\nthemen: []\n---\n"
        ),
    );
    applet(&v, "lose", "Lose", &["01M61H2CXWNDKDPCMWBTHB7E02"]);
    let zeilen = liste(&v);
    let lose = zeilen.iter().find(|z| z.key == "lose").unwrap();
    assert!(lose.themen.is_empty());
    assert_eq!(keys(&zeilen).last(), Some(&"lose"));
}

#[test]
fn lessons_tie_applets_through_their_topic_or_their_subject() {
    let (_d, v) = vault();
    applet(&v, "aus-lektion", "Aus Lektion", &[]);
    applet(&v, "nur-fach", "Nur Fach", &[]);
    applet(&v, "anderes-fach", "Anderes Fach", &[]);
    lektion(
        &v,
        "01M61H2CRWABBTQCJQ6750P101",
        &format!("fach: {FACH}\nthema: {FEDERPENDEL}\napplet: aus-lektion\n"),
    );
    lektion(
        &v,
        "01M61H2CRWABBTQCJQ6750P102",
        &format!("fach: {FACH}\napplet: nur-fach\n"),
    );
    lektion(
        &v,
        "01M61H2CRWABBTQCJQ6750P103",
        "fach: 01M61H2CE45YKR6N0PCTWSMM00\napplet: anderes-fach\n",
    );
    let zeilen = liste(&v);
    assert_eq!(keys(&zeilen), ["aus-lektion", "test-feder", "nur-fach"]);
    assert_eq!(zeilen[0].themen[0].titel, "Federpendel");
    assert!(zeilen[2].themen.is_empty());
}

#[test]
fn sorted_by_chapter_and_number_of_the_first_topic() {
    let (_d, v) = vault();
    applet(&v, "a-spaet", "A spät", &[]);
    applet(&v, "b-frueh", "B früh", &[]);
    applet(&v, "c-zwei", "C zwei Themen", &[]);
    thema(
        &v,
        "01M61H2CKRFX9D24ABQ3HJ2C21",
        "Zwei-Eins",
        "kapitel: 2\nkapitel_titel: Wellen\nnr: 1\napplet: a-spaet\n",
    );
    thema(
        &v,
        "01M61H2CKRFX9D24ABQ3HJ2C12",
        "Eins-Zwei",
        "kapitel: 1\nnr: 2\napplet: c-zwei\n",
    );
    thema(
        &v,
        "01M61H2CKRFX9D24ABQ3HJ2C11",
        "Eins-Eins",
        "kapitel: \"1\"\nnr: 1\napplet: b-frueh\n",
    );
    lektion(
        &v,
        "01M61H2CRWABBTQCJQ6750P101",
        &format!("fach: {FACH}\nthema: 01M61H2CKRFX9D24ABQ3HJ2C21\napplet: c-zwei\n"),
    );
    let zeilen = liste(&v);
    // test-feder's topic has no chapter, so it sorts after the chapters.
    assert_eq!(
        keys(&zeilen),
        ["b-frueh", "c-zwei", "a-spaet", "test-feder"]
    );
    assert_eq!(zeilen[0].kapitel, Some(1));
    assert_eq!(zeilen[2].kapitel_titel.as_deref(), Some("Wellen"));
    let c = &zeilen[1];
    assert_eq!(
        c.themen
            .iter()
            .map(|t| t.titel.as_str())
            .collect::<Vec<_>>(),
        ["Eins-Zwei", "Zwei-Eins"]
    );
    assert_eq!(c.themen[0].nr.as_deref(), Some("2"));
    assert_eq!(c.kapitel, Some(1));
}

#[test]
fn meta_json_with_bom_is_listed_and_opens() {
    let (_d, v) = vault();
    let pfad = v.path("applets/test-feder/meta.json");
    let text = std::fs::read_to_string(&pfad).unwrap();
    std::fs::write(&pfad, format!("\u{feff}{text}")).unwrap();
    let zeilen = liste(&v);
    assert_eq!(zeilen[0].titel, "Test-Federpendel");
    assert_eq!(zeilen[0].kaputt, None);
    let quelle = crate::lernen::applet_quelle(&v, "test-feder")
        .unwrap()
        .unwrap();
    assert_eq!(quelle.meta["titel"], "Test-Federpendel");
}

#[test]
fn a_topic_naming_a_missing_applet_shows_it_as_broken() {
    let (_d, v) = vault();
    thema(
        &v,
        "01M61H2CKRFX9D24ABQ3HJ2C01",
        "Fehlt",
        "applet: gibt-es-nicht\n",
    );
    thema(
        &v,
        "01M61H2CKRFX9D24ABQ3HJ2C02",
        "Falsch",
        "applet: Gross/..\n",
    );
    let zeilen = liste(&v);
    let fehlt = zeilen.iter().find(|z| z.key == "gibt-es-nicht").unwrap();
    assert_eq!(
        fehlt.kaputt.as_deref(),
        Some("Ordner applets/gibt-es-nicht/ fehlt")
    );
    let falsch = zeilen.iter().find(|z| z.key == "Gross/..").unwrap();
    assert_eq!(falsch.kaputt.as_deref(), Some("ungültiger Schlüssel"));
}

#[test]
fn load_probe_checks_imports_kit_globals_and_inline_styles() {
    let (_d, v) = vault();

    // 1. Applet with top-level `import` / `export` -> error, does not load in the app.
    schreibe(
        &v,
        "applets/test-feder/applet.js",
        "// Kommentar\n  import { start } from './kit.js';\nKit.start({});\n",
    );
    let b = pruefe_applet_code(
        &std::fs::read_to_string(v.path("applets/test-feder/applet.js")).unwrap(),
    );
    assert_eq!(b.len(), 1, "{b:?}");
    assert_eq!(b[0].zeile, Some(2));
    assert_eq!(b[0].schwere, Schwere::Fehler);
    assert!(b[0].text.contains("`import` auf oberster Ebene"), "{b:?}");
    assert!(
        liste(&v)[0]
            .kaputt
            .as_deref()
            .unwrap()
            .starts_with("applet.js: `import`"),
        "{:?}",
        liste(&v)[0]
    );
    assert_eq!(
        crate::lernen::applet_quelle(&v, "test-feder").unwrap(),
        None
    );

    let b_exp = pruefe_applet_code("/* Block */\nexport default Kit.start({});\n");
    assert_eq!(b_exp.len(), 1, "{b_exp:?}");
    assert_eq!(b_exp[0].zeile, Some(2));
    assert!(b_exp[0].text.contains("`export` auf oberster Ebene"));

    // 2. `kette1`-like IIFE with `Kit.start`, and `import` only in comment/string -> ok.
    let kette1 = r#"// import { nix } from "kommentar";
/* mehrzeilig
   import x from "block";
*/
(function () {
  "use strict";
  var s = "import x from 'string'";
  var t = `
import y from "template"
`;
  Kit.start({
    zeichne: function () {},
    messgroessen: {
      T: function () { return 1; },
      omega: function () { return 1; },
    },
  });
})();
"#;
    schreibe(&v, "applets/test-feder/applet.js", kette1);
    assert!(pruefe_applet_code(kette1).is_empty());
    assert_eq!(liste(&v)[0].kaputt, None);
    assert!(crate::lernen::applet_quelle(&v, "test-feder")
        .unwrap()
        .is_some());

    // 3. Missing `Kit.start` -> error.
    schreibe(
        &v,
        "applets/test-feder/applet.js",
        "(function () { var x = 1; })();\n",
    );
    let b_ohne = pruefe_applet_code("(function () { var x = 1; })();\n");
    assert_eq!(b_ohne.len(), 1, "{b_ohne:?}");
    assert_eq!(b_ohne[0].zeile, Some(1));
    assert_eq!(b_ohne[0].schwere, Schwere::Fehler);
    assert!(b_ohne[0].text.contains("`Kit.start"));
    assert_eq!(
        crate::lernen::applet_quelle(&v, "test-feder").unwrap(),
        None
    );

    // 4. `window.Lernplattform` / `AppletKit` -> error; `style=` in `innerHTML` -> warning.
    let fremd = "window.Lernplattform.start({});\nAppletKit.start({});\nel.innerHTML = '<div style=\"color:red\">x</div>';\nKit.start({});\n";
    let b_fremd = pruefe_applet_code(fremd);
    assert_eq!(b_fremd.len(), 3, "{b_fremd:?}");
    assert_eq!(b_fremd[0].zeile, Some(1));
    assert_eq!(b_fremd[0].schwere, Schwere::Fehler);
    assert!(b_fremd[0].text.contains("Lernplattform"));
    assert_eq!(b_fremd[1].zeile, Some(2));
    assert_eq!(b_fremd[1].schwere, Schwere::Fehler);
    assert!(b_fremd[1].text.contains("AppletKit"));
    assert_eq!(b_fremd[2].zeile, Some(3));
    assert_eq!(b_fremd[2].schwere, Schwere::Warnung);
    assert!(b_fremd[2].text.contains("style="));
}

#[test]
fn a_fixed_size_of_the_drawing_is_a_warning_a_responsive_one_is_not() {
    // AR1: the tile hands the applet its real size; fixed pixels are cut off or stay small.
    let fest = "var c = document.createElement('canvas');\nc.width = 800;\nc.height = 600;\nbox.style.cssText = 'width: 640px';\nsvg.setAttribute(\"width\", \"900\");\nKit.start({});\n";
    let b = pruefe_applet_code(fest);
    assert_eq!(b.len(), 4, "{b:?}");
    assert!(b.iter().all(|x| x.schwere == Schwere::Warnung));
    assert_eq!(b[0].zeile, Some(2));
    assert!(b[0].text.contains("Breite von 800 px"), "{b:?}");
    assert!(b[1].text.contains("Höhe von 600 px"), "{b:?}");

    let beweglich = "// c.width = 800;\nvar d = Math.min(info.breite, 800);\nc.width = info.breite;\nc.height = 24;\nbox.style.cssText = 'max-width: 800px; min-height: 300px';\nif (w == 800) {}\nc.width = 2 * 400;\nKit.start({});\n";
    assert!(
        pruefe_applet_code(beweglich).is_empty(),
        "{:?}",
        pruefe_applet_code(beweglich)
    );
}

#[test]
fn the_sandbox_words_count_only_as_names_of_their_own() {
    let f =
        gesperrt("const prefetch = 1;\nwindow.fetch(u); x.localStorage\nmyeval(1)\nnew Worker (u)");
    assert_eq!(
        f,
        vec![
            (2, "fetch", "Netzwerk"),
            (2, "localStorage", "Speicher"),
            (4, "Worker", "Worker"),
        ]
    );
}

#[test]
fn sandbox_words_allow_whitespace_before_parenthesis() {
    assert!(token_in("window.fetch ('/x')", "fetch("));
    assert!(token_in("window.fetch\t('/x')", "fetch("));
    assert!(token_in("new Worker (u)", "Worker("));
    assert!(token_in("new Worker\t(u)", "Worker("));
    assert!(!token_in("prefetch ('/x')", "fetch("));
    assert!(!token_in("const fetcher = 1;", "fetch("));
}

#[test]
fn a_timer_loop_is_a_warning() {
    // AP1: `setInterval` ignores the screen's frames and the pause of a hidden tile.
    let b = pruefe_applet_code("Kit.start({});\nsetInterval(schritt, 16);\n");
    assert_eq!(b.len(), 1, "{b:?}");
    assert_eq!(b[0].schwere, Schwere::Warnung);
    assert_eq!(b[0].zeile, Some(2));
    assert!(b[0].text.contains("requestAnimationFrame"), "{b:?}");

    let ok = "// setInterval(alt, 16);\nKit.start({ anim: true });\nmySetInterval(x);\nclearInterval(x);\n";
    let b = pruefe_applet_code(ok);
    assert!(b.is_empty(), "{b:?}");
}

#[test]
fn ladefehler_rejects_oversized_applet_js() {
    let dir = tempfile::tempdir().unwrap();
    std::fs::write(
        dir.path().join("meta.json"),
        r#"{"titel":"Gross","version":1,"knoten":[]}"#,
    )
    .unwrap();
    let gross = vec![b' '; crate::bruecke::MAX_CODE + 1];
    std::fs::write(dir.path().join("applet.js"), gross).unwrap();
    let fehler = ladefehler(dir.path()).expect("oversized applet.js must fail");
    assert!(fehler.contains("größer"), "{fehler}");
}

#[cfg(unix)]
#[test]
fn ladefehler_rejects_symlinked_applet_js() {
    use std::os::unix::fs::symlink;
    let dir = tempfile::tempdir().unwrap();
    let aussen = tempfile::tempdir().unwrap();
    std::fs::write(
        dir.path().join("meta.json"),
        r#"{"titel":"Link","version":1,"knoten":[]}"#,
    )
    .unwrap();
    let ziel = aussen.path().join("geheim.js");
    std::fs::write(&ziel, "Kit.start({ name: 'x', render() {} });").unwrap();
    symlink(&ziel, dir.path().join("applet.js")).unwrap();
    let fehler = ladefehler(dir.path()).expect("symlinked applet.js must fail");
    assert!(fehler.contains("keine normale Datei"), "{fehler}");
}
