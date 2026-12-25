use std::fs;

use serde_json::{json, Value};

use super::*;
use crate::schreiben::{Wunsch, Ziel};
use crate::testhilfe::{beispiel, json, schreibe, FACH, FACH_ORDNER, LEKTION, THEMA};

fn entwurf(w: &Werkzeuge, art: Art, text: &str) -> ToolResult {
    w.text_schreiben(art, Ziel::Eingang, text, &Wunsch::default())
}

fn applet(w: &Werkzeuge, key: &str, meta: &Value, code: &str) -> ToolResult {
    w.applet_schreiben(Ziel::Eingang, key, meta, code, &Wunsch::default())
}

fn aendern(stand: &Value) -> Wunsch {
    Wunsch {
        aendern: true,
        stand: stand.as_str().map(str::to_string),
        ..Wunsch::default()
    }
}

/// The example lesson without its `id` line, under a new title.
fn lektion_ohne_id(d: &Path) -> String {
    let pfad = d.join(format!(
        "{FACH_ORDNER}/lektionen/{LEKTION}-federpendel-beispiel.md"
    ));
    fs::read_to_string(pfad)
        .unwrap()
        .replace(&format!("id: {LEKTION}\n"), "")
        .replace("titel: Federpendel (Beispiel)", "titel: Federpendel neu")
        .replace("ki: geprueft", "ki: ungeprueft")
}

fn befunde(v: &Value) -> &Vec<Value> {
    v["befunde"].as_array().unwrap()
}

fn mit_regel<'a>(v: &'a Value, regel: &str) -> Option<&'a Value> {
    befunde(v).iter().find(|b| b["regel"] == regel)
}

fn mit_text<'a>(v: &'a Value, teil: &str) -> Option<&'a Value> {
    befunde(v)
        .iter()
        .find(|b| b["text"].as_str().unwrap().contains(teil))
}

fn entwuerfe(d: &Path, ordner: &str) -> Vec<String> {
    match fs::read_dir(d.join("eingang").join(ordner)) {
        Ok(e) => e
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .collect(),
        Err(_) => Vec::new(),
    }
}

#[test]
fn lernpfad_draft_gets_id_and_is_replaced_by_same_id() {
    let (d, w) = beispiel();
    let out = json(&entwurf(&w, Art::Lernpfad, &lektion_ohne_id(d.path())).unwrap());
    assert_eq!(out["gespeichert"], true);
    assert_eq!(out["ersetzt"], false);
    assert_eq!(out["bereit"], true, "{out}");
    assert_eq!(out["fehler"], 0);
    let id = out["id"].as_str().unwrap().to_string();
    let datei = out["datei"].as_str().unwrap().to_string();
    assert_eq!(datei, format!("eingang/lektionen/{id}-federpendel-neu.md"));
    assert_eq!(
        out["ziel_nach_bestaetigung"],
        format!("{FACH_ORDNER}/lektionen/")
    );
    let text = fs::read_to_string(d.path().join(&datei)).unwrap();
    assert!(
        text.starts_with(&format!("---\nid: {id}\ntyp: lektion\n")),
        "{text}"
    );

    // Asked for explicitly, the improved version replaces the draft, at the same place.
    let neu = text.replace("Synthetische Beispiel-Lektion", "Verbesserte Lektion");
    assert!(entwurf(&w, Art::Lernpfad, &neu).is_err());
    let out = json(
        &w.text_schreiben(Art::Lernpfad, Ziel::Eingang, &neu, &aendern(&out["stand"]))
            .unwrap(),
    );
    assert_eq!(out["ersetzt"], true);
    assert_eq!(out["datei"], datei);
    assert_eq!(entwuerfe(d.path(), "lektionen").len(), 1);
    assert!(fs::read_to_string(d.path().join(&datei))
        .unwrap()
        .contains("Verbesserte Lektion"));
}

#[test]
fn draft_never_takes_the_id_of_a_real_object() {
    let (d, w) = beispiel();
    let text = format!("---\nid: {LEKTION}\n{}", &lektion_ohne_id(d.path())[4..]);
    let fehler = entwurf(&w, Art::Lernpfad, &text).unwrap_err();
    assert!(fehler.contains("gehört schon"), "{fehler}");
    assert!(entwuerfe(d.path(), "lektionen").is_empty());
    // Nor the id of a draft of another kind.
    let pruefung = json(&entwurf(&w, Art::Pruefung, &pruefung_text("")).unwrap());
    let fremd = format!(
        "---\nid: {}\n{}",
        pruefung["id"].as_str().unwrap(),
        &lektion_ohne_id(d.path())[4..]
    );
    assert!(entwurf(&w, Art::Lernpfad, &fremd).is_err());
}

#[test]
fn findings_name_file_line_rule_and_example() {
    let (d, w) = beispiel();
    let kaputt = lektion_ohne_id(d.path())
        .replace("3. Es muss $\\omega^2 = \\frac{D}{m}$ gelten.\n", "")
        .replace(
            "preset: grundzustand\nfest: [A]",
            "preset: grundzustand\nfest: [A]\n# $x$",
        );
    let out = json(&entwurf(&w, Art::Lernpfad, &kaputt).unwrap_err());
    assert_eq!(out["gespeichert"], false);
    assert_eq!(out["bereit"], false);
    assert!(entwuerfe(d.path(), "lektionen").is_empty());
    let datei = out["datei"].as_str().unwrap();
    let h = mit_regel(&out, "lektion.hinweise").expect("hinweise");
    assert_eq!(h["datei"], datei);
    assert_eq!(h["schwere"], "warnung");
    assert!(h["zeile"].as_u64().unwrap() > 1);
    assert!(h["beispiel"].as_str().unwrap().contains("3."));
    let dollar = mit_regel(&out, "lektion.yaml_ohne_latex").expect("$ in szene");
    assert_eq!(dollar["schwere"], "fehler");
    assert!(dollar["abschnitt"].as_str().unwrap().contains("FORMAT.md"));
    assert!(out["naechster_schritt"]
        .as_str()
        .unwrap()
        .contains("lektion_entwurf"));
}

#[test]
fn roles_decide_between_learning_path_and_task() {
    let (d, w) = beispiel();
    let mit_rolle =
        lektion_ohne_id(d.path()).replace("ki: ungeprueft", "ki: ungeprueft\nrolle: uebung");
    let out = json(&entwurf(&w, Art::Lernpfad, &mit_rolle).unwrap_err());
    assert_eq!(
        mit_regel(&out, "lektion.rolle").unwrap()["schwere"],
        "fehler"
    );
    let out = json(&entwurf(&w, Art::Aufgabe, &lektion_ohne_id(d.path())).unwrap_err());
    assert!(mit_regel(&out, "lektion.rolle").is_some());
    let out = json(&entwurf(&w, Art::Aufgabe, &mit_rolle).unwrap());
    assert_eq!(out["bereit"], true, "{out}");
    let falsch = mit_rolle.replace("rolle: uebung", "rolle: quiz");
    let out = json(&w.lektion_pruefen(Some(&falsch), None, None, None).unwrap());
    assert!(mit_regel(&out, "lektion.rolle").is_some());
    let import = mit_rolle.replace(
        "rolle: uebung",
        "rolle: uebung\nherkunft: lernzentrale:e4/ueb/1",
    );
    let out = json(&entwurf(&w, Art::Aufgabe, &import).unwrap_err());
    assert_eq!(
        mit_regel(&out, "lektion.herkunft").unwrap()["schwere"],
        "fehler"
    );
}

#[test]
fn wrong_frame_is_refused_before_writing() {
    let (d, w) = beispiel();
    let falsch = lektion_ohne_id(d.path()).replace("typ: lektion", "typ: notiz");
    let v = json(&entwurf(&w, Art::Lernpfad, &falsch).unwrap_err());
    assert_eq!(v["gespeichert"], false);
    assert_eq!(v["befunde"][0]["regel"], "lektion.frontmatter");
    assert!(entwurf(&w, Art::Lernpfad, "kein Frontmatter").is_err());
    assert!(
        entwurf(&w, Art::Lernpfad, "---\nid: kaputt\ntyp: lektion\n---\n")
            .unwrap_err()
            .contains("ULID")
    );
    assert!(entwuerfe(d.path(), "lektionen").is_empty());
}

#[test]
fn checks_do_not_write() {
    let (d, w) = beispiel();
    let text = lektion_ohne_id(d.path());
    let out = json(
        &w.lektion_pruefen(Some(&text), None, None, Some("lernpfad"))
            .unwrap(),
    );
    assert_eq!(out["gespeichert"], false);
    assert_eq!(out["datei"], "<text>");
    assert_eq!(out["bereit"], true, "{out}");
    assert!(!d.path().join("eingang/lektionen").exists());
    // A confirmed lesson by id: the full core check, no draft rules.
    let out = json(&w.lektion_pruefen(None, None, Some(LEKTION), None).unwrap());
    assert_eq!(out["fehler"], 0, "{out}");
    assert!(out["datei"].as_str().unwrap().starts_with(FACH_ORDNER));
    assert!(mit_regel(&out, "lektion.ki").is_none());
    assert!(w.lektion_pruefen(None, None, None, None).is_err());
    assert!(w
        .lektion_pruefen(Some("x"), None, Some(LEKTION), None)
        .is_err());
}

#[test]
fn a_term_not_introduced_is_a_warning_with_its_rule() {
    let (d, w) = beispiel();
    let fourier = "01M61H2CXWNDKDPCMWBTHB7E1X";
    fs::write(
        d.path().join(format!("knoten/{fourier}-fourier-ebene.md")),
        format!("---\nid: {fourier}\ntyp: knoten\nschema: 1\ntitel: Fourier-Ebene\nart: begriff\nfach: {FACH}\n---\n"),
    )
    .unwrap();
    let text = lektion_ohne_id(d.path()).replacen(
        "\n## ",
        "\n## Filter {#s-filter}\nIn der Fourier-Ebene filtern.\n\n## ",
        1,
    );
    let out = json(
        &w.lektion_pruefen(Some(&text), None, None, Some("lernpfad"))
            .unwrap(),
    );
    let b = mit_regel(&out, "lektion.begriff").expect("Fachbegriff");
    assert_eq!(b["schwere"], "warnung");
    assert!(b["text"].as_str().unwrap().contains("Fourier-Ebene"));
    assert_eq!(out["bereit"], true, "{out}");
}

#[test]
fn a_formula_against_the_script_notation_is_a_warning_with_its_rule() {
    let (d, w) = beispiel();
    let text = lektion_ohne_id(d.path()).replacen(
        "\n## ",
        "\n## Kraft {#s-kraft}\nEs gilt $\\mathbf{F} = m a$.\n\n## ",
        1,
    );
    let pruefen = || {
        json(
            &w.lektion_pruefen(Some(&text), None, None, Some("lernpfad"))
                .unwrap(),
        )
    };
    assert!(mit_regel(&pruefen(), "lektion.notation").is_none());
    fs::write(
        d.path().join(FACH_ORDNER).join("leseplan.md"),
        format!("---\nid: 01M61H2CRWABBTQCJQ6750P1X9\ntyp: leseplan\nschema: 1\nfach: {FACH}\nabschnitte:\n- nr: '1'\n  titel: Eins\nnotation:\n- symbol: '\\vec F'\n  nicht: ['\\mathbf{{F}}']\n---\n"),
    )
    .unwrap();
    let out = pruefen();
    let b = mit_regel(&out, "lektion.notation").expect("Notation");
    assert_eq!(b["schwere"], "warnung");
    assert!(b["text"].as_str().unwrap().contains("`\\vec F`"));
    assert_eq!(out["bereit"], true, "{out}");
}

#[test]
fn image_blocks_are_allowed_without_warnings() {
    let (d, w) = beispiel();
    // The reference lesson has one `:::bild`; one more goes in front of the first step.
    let text = lektion_ohne_id(d.path()).replacen(
        "\n## ",
        "\n:::bild anhang/federpendel-skizze.svg\nSkizze.\n:::\n\n## ",
        1,
    );
    let out = json(
        &w.lektion_pruefen(Some(&text), None, None, Some("lernpfad"))
            .unwrap(),
    );
    assert_eq!(out["bereit"], true, "{out}");
    assert_eq!(out["warnungen"], 0, "{out}");

    // A confirmed lesson has no warnings either.
    let out = json(&w.lektion_pruefen(None, None, Some(LEKTION), None).unwrap());
    assert_eq!(out["warnungen"], 0, "{out}");
}

fn pruefung_text(extra: &str) -> String {
    format!(
        "---\ntyp: pruefung\nschema: 1\ntitel: Prüfung SoSe 2024\nfach: {FACH}\ndatum: 2024-07-01\nart: pruefung\ndauer: 90\nmax: 12\n{extra}teilaufgaben:\n- nr: '1a'\n  punkte: 4\n  themen: [{THEMA}]\n- nr: '1b'\n  punkte: 8\n  familie: Schwingung\n---\nErlaubt: Taschenrechner\n\n## 1a\nText.\n"
    )
}

#[test]
fn exam_draft_and_its_rules() {
    let (_d, w) = beispiel();
    let out = json(&entwurf(&w, Art::Pruefung, &pruefung_text("")).unwrap());
    assert_eq!(out["bereit"], true, "{out}");
    assert_eq!(out["warnungen"], 0, "{out}");
    assert!(out["datei"]
        .as_str()
        .unwrap()
        .starts_with("eingang/pruefungen/"));
    assert_eq!(
        out["ziel_nach_bestaetigung"],
        format!("{FACH_ORDNER}/pruefungen/")
    );

    let kaputt = pruefung_text("unberuehrt: true\n")
        .replace("- nr: '1b'", "- nr: 1.10")
        .replace(&format!("themen: [{THEMA}]"), "themen: [federpendel]")
        .replace("art: pruefung", "art: klausur");
    let out = json(&w.pruefung_pruefen(Some(&kaputt), None, None).unwrap());
    assert_eq!(out["bereit"], false);
    let nr = mit_text(&out, "Dezimalzahl").unwrap();
    assert_eq!(nr["regel"], "pruefung.teilaufgabe");
    // line of the second list item, counted in the whole file
    let zeile = kaputt.lines().position(|z| z.contains("nr: 1.10")).unwrap() + 1;
    assert_eq!(nr["zeile"], zeile);
    assert!(nr["beispiel"].as_str().unwrap().contains("'1.10'"));
    assert!(mit_text(&out, "keine Thema-ID").is_some());
    assert!(mit_regel(&out, "pruefung.unberuehrt").is_some());
    assert!(mit_text(&out, "klausur").is_some());

    let summe = pruefung_text("").replace("max: 12", "max: 20");
    let out = json(&w.pruefung_pruefen(Some(&summe), None, None).unwrap());
    assert!(mit_text(&out, "ergeben 12").is_some(), "{out}");
    // A cut-out needs a frame on the page and a link with a page (PP1); a good one is quiet.
    let gut = pruefung_text("").replace(
        "  familie: Schwingung\n",
        "  familie: Schwingung\n  link: alt.pdf#page=3\n  ausschnitt: {x: 0.1, y: 0.2, b: 0.8, h: 0.3}\n",
    );
    let out = json(&w.pruefung_pruefen(Some(&gut), None, None).unwrap());
    assert_eq!(out["warnungen"], 0, "{out}");
    let schief = gut.replace("x: 0.1", "x: 0.5");
    let out = json(&w.pruefung_pruefen(Some(&schief), None, None).unwrap());
    assert!(mit_text(&out, "`ausschnitt` braucht").is_some(), "{out}");
    let ohne_seite = gut.replace("alt.pdf#page=3", "alt.pdf");
    let out = json(&w.pruefung_pruefen(Some(&ohne_seite), None, None).unwrap());
    assert!(mit_text(&out, "`ausschnitt` braucht").is_some(), "{out}");
    let ohne_fach = pruefung_text("").replace(&format!("fach: {FACH}\n"), "");
    let out = json(&w.pruefung_pruefen(Some(&ohne_fach), None, None).unwrap());
    assert_eq!(out["bereit"], false);
}

fn feder_meta(d: &Path, version: u64) -> Value {
    let mut meta: Value =
        serde_json::from_str(&fs::read_to_string(d.join("applets/test-feder/meta.json")).unwrap())
            .unwrap();
    meta["version"] = json!(version);
    meta
}

const CODE: &str = "Kit.start({\n  anim: true,\n  zeichne: function (ctx, w, info) {},\n  messgroessen: {\n    T: function (w) { return 2 * Math.PI * Math.sqrt(w.m / w.D); },\n    omega: function (w) { return Math.sqrt(w.D / w.m); },\n  },\n});\n";

#[test]
fn applet_draft_checks_meta_code_and_version() {
    let (d, w) = beispiel();
    let v = json(&applet(&w, "test-feder", &feder_meta(d.path(), 1), CODE).unwrap_err());
    assert_eq!(v["gespeichert"], false);
    let v = mit_regel(&v, "applet.version").expect("version");
    assert_eq!(v["datei"], "eingang/applets/test-feder/meta.json");
    assert!(v["zeile"].as_u64().is_some());
    assert!(!d.path().join("eingang/applets").exists());

    let out = json(&applet(&w, "test-feder", &feder_meta(d.path(), 2), CODE).unwrap());
    assert_eq!(out["gespeichert"], true);
    assert_eq!(out["ersetzt"], false);
    assert_eq!(out["bereit"], true, "{out}");
    let meta = fs::read_to_string(d.path().join("eingang/applets/test-feder/meta.json")).unwrap();
    assert!(
        meta.find("\"key\"").unwrap() < meta.find("\"version\"").unwrap(),
        "sorted keys"
    );

    let schlecht = CODE
        .replace(
            "    omega: function (w) { return Math.sqrt(w.D / w.m); },\n",
            "",
        )
        .replace(
            "anim: true,",
            "anim: true,\n  x: fetch('https://example.org'),",
        );
    let out = json(
        &w.applet_schreiben(
            Ziel::Eingang,
            "test-feder",
            &feder_meta(d.path(), 2),
            &schlecht,
            &aendern(&out["stand"]),
        )
        .unwrap_err(),
    );
    let netz = mit_regel(&out, "applet.sandbox").unwrap();
    assert_eq!(netz["datei"], "eingang/applets/test-feder/applet.js");
    assert_eq!(netz["zeile"], 3);
    assert!(mit_text(&out, "`omega`").is_some());

    // by key: the draft first, then the vault folder (which has no applet.js)
    let out = json(
        &w.applet_pruefen(Some("test-feder"), None, None, None)
            .unwrap(),
    );
    assert_eq!(out["datei"], "eingang/applets/test-feder/");
    let out = json(
        &w.applet_pruefen(Some("test-feder"), Some(false), None, None)
            .unwrap(),
    );
    assert!(mit_text(&out, "applet.js fehlt").is_some());
    assert!(applet(&w, "../x", &feder_meta(d.path(), 2), CODE).is_err());
}

#[test]
fn applet_check_inline_writes_nothing() {
    let (d, w) = beispiel();
    let mut meta = feder_meta(d.path(), 1);
    meta["key"] = json!("neu");
    let out = json(
        &w.applet_pruefen(None, None, Some(&meta), Some(CODE))
            .unwrap(),
    );
    assert_eq!(out["key"], "neu");
    assert_eq!(out["bereit"], true, "{out}");
    assert!(!d.path().join("eingang/applets").exists());
    let ohne_kit = json(
        &w.applet_pruefen(None, None, Some(&meta), Some("var x = 1;\n"))
            .unwrap(),
    );
    assert_eq!(ohne_kit["bereit"], false);
    let mit_import = json(
        &w.applet_pruefen(
            None,
            None,
            Some(&meta),
            Some(&format!("import x from './x.js';\n{CODE}")),
        )
        .unwrap(),
    );
    assert_eq!(mit_import["bereit"], false);
    assert_eq!(mit_regel(&mit_import, "applet.code").unwrap()["zeile"], 1);
    assert!(w.applet_pruefen(None, None, Some(&meta), None).is_err());
}

#[test]
fn token_check_ignores_longer_names() {
    assert!(token_in("x = fetch(url)", "fetch("));
    assert!(!token_in("prefetch(url)", "fetch("));
    assert!(token_in("window.fetch(url)", "fetch("));
}

#[test]
fn list_item_lines() {
    let text =
        "---\na: 1\nteilaufgaben:\n- nr: '1'\n  punkte: 2\n  themen:\n  - x\n- nr: '2'\nb: 3\n---\n";
    assert_eq!(
        eintrag_zeilen(text, kopf_zeile(text, "teilaufgaben")),
        [4, 8]
    );
}

#[test]
fn a_file_in_place_of_the_draft_folder_is_refused() {
    let (d, w) = beispiel();
    schreibe(
        d.path(),
        "eingang/lektionen",
        "eine Datei statt eines Ordners",
    );
    assert!(entwurf(&w, Art::Lernpfad, &lektion_ohne_id(d.path())).is_err());
}

#[test]
fn imported_files_are_not_errors_once_confirmed() {
    let (d, w) = beispiel();
    let pfad = d.path().join(format!(
        "{FACH_ORDNER}/lektionen/{LEKTION}-federpendel-beispiel.md"
    ));
    let text = fs::read_to_string(&pfad).unwrap().replace(
        "ki: geprueft",
        "ki: geprueft\nherkunft: lernzentrale:e4/ueb/7",
    );
    fs::write(&pfad, text).unwrap();
    let out = json(&w.lektion_pruefen(None, None, Some(LEKTION), None).unwrap());
    assert_eq!(out["fehler"], 0, "{out}");
    assert!(mit_regel(&out, "lektion.herkunft").is_none(), "{out}");

    let id = "01M61H2E0000000000000000P3";
    schreibe(
        d.path(),
        &format!("{FACH_ORDNER}/pruefungen/{id}-import.md"),
        &format!(
            "---\nid: {id}\n{}",
            &pruefung_text("herkunft: lernzentrale:e4/probe/ss24\n")[4..]
        ),
    );
    let out = json(&w.pruefung_pruefen(None, None, Some(id)).unwrap());
    assert_eq!(out["fehler"], 0, "{out}");
    // The same field in a draft is still an error.
    let out = json(
        &w.pruefung_pruefen(
            Some(&pruefung_text("herkunft: lernzentrale:e4/probe/ss24\n")),
            None,
            None,
        )
        .unwrap(),
    );
    assert_eq!(
        mit_regel(&out, "lektion.herkunft").unwrap()["schwere"],
        "fehler"
    );
}

#[test]
fn checks_keep_the_untouched_exam_hidden_and_stick_to_their_type() {
    let (d, w) = beispiel();
    let verdeckt = "01M61H2E0000000000000000P4";
    let rel = format!("{FACH_ORDNER}/pruefungen/{verdeckt}-geheim.md");
    schreibe(
        d.path(),
        &rel,
        &format!(
            "---\nid: {verdeckt}\n{}",
            &pruefung_text("unberuehrt: true\n")[4..]
        ),
    );
    // By id the lesson check does not even find it (wrong type), which reveals nothing.
    let fehler = w
        .lektion_pruefen(None, None, Some(verdeckt), None)
        .unwrap_err();
    assert!(
        !fehler.contains("teilaufgaben") && !fehler.contains(&rel),
        "{fehler}"
    );
    for fehler in [
        w.lektion_pruefen(None, Some(&rel), None, None),
        w.pruefung_pruefen(None, None, Some(verdeckt)),
        w.pruefung_pruefen(None, Some(&rel), None),
    ] {
        let fehler = fehler.unwrap_err();
        assert!(fehler.contains("unberuehrt"), "{fehler}");
        assert!(!fehler.contains("teilaufgaben"), "{fehler}");
    }
    // A lesson check does not open an exam, and the other way round.
    let offen = "01M61H2E0000000000000000P5";
    let rel = format!("{FACH_ORDNER}/pruefungen/{offen}-offen.md");
    schreibe(
        d.path(),
        &rel,
        &format!("---\nid: {offen}\n{}", &pruefung_text("")[4..]),
    );
    assert!(w.lektion_pruefen(None, None, Some(offen), None).is_err());
    assert!(w
        .lektion_pruefen(None, Some(&rel), None, None)
        .unwrap_err()
        .contains("kein lektion"));
    assert!(w.pruefung_pruefen(None, None, Some(LEKTION)).is_err());
}

/// Links `link` to `ziel`. False where the system does not allow it (Windows without
/// developer mode); the caller then skips, the CI on Linux always runs it.
fn verlinke(ziel: &Path, link: &Path, ordner: bool) -> bool {
    #[cfg(unix)]
    {
        let _ = ordner;
        std::os::unix::fs::symlink(ziel, link).is_ok()
    }
    #[cfg(windows)]
    {
        if ordner {
            // Without developer mode a junction still works and is a link for the server too.
            std::os::windows::fs::symlink_dir(ziel, link).is_ok()
                || std::process::Command::new("cmd")
                    .args(["/C", "mklink", "/J"])
                    // mklink only understands backslashes.
                    .arg(link.to_string_lossy().replace('/', "\\"))
                    .arg(ziel.to_string_lossy().replace('/', "\\"))
                    .output()
                    .is_ok_and(|o| o.status.success())
        } else {
            std::os::windows::fs::symlink_file(ziel, link).is_ok()
        }
    }
}

#[test]
fn drafts_never_follow_a_symlinked_folder() {
    let (d, w) = beispiel();
    let draussen = tempfile::tempdir().unwrap();
    fs::create_dir_all(d.path().join("eingang")).unwrap();
    if !verlinke(draussen.path(), &d.path().join("eingang/lektionen"), true)
        || !verlinke(draussen.path(), &d.path().join("eingang/applets"), true)
    {
        eprintln!("Symlinks nicht erlaubt, Test übersprungen");
        return;
    }
    assert!(entwurf(&w, Art::Lernpfad, &lektion_ohne_id(d.path())).is_err());
    assert!(applet(&w, "test-feder", &feder_meta(d.path(), 2), CODE).is_err());
    assert_eq!(
        fs::read_dir(draussen.path()).unwrap().count(),
        0,
        "nichts draußen geschrieben"
    );

    // Reading by key does not follow the link either.
    schreibe(
        draussen.path(),
        "test-feder/meta.json",
        &serde_json::to_string(&feder_meta(d.path(), 9)).unwrap(),
    );
    schreibe(draussen.path(), "test-feder/applet.js", CODE);
    let fehler = w
        .applet_pruefen(Some("test-feder"), Some(true), None, None)
        .unwrap();
    // Falls back to applets/test-feder in the vault, never the linked draft.
    assert_eq!(json(&fehler)["datei"], "applets/test-feder/");
}

#[test]
fn applet_files_that_are_symlinks_are_refused() {
    let (d, w) = beispiel();
    let draussen = tempfile::tempdir().unwrap();
    let fremd = draussen.path().join("fremd.js");
    fs::write(&fremd, "unverändert").unwrap();
    let ordner = d.path().join("eingang/applets/test-feder");
    fs::create_dir_all(&ordner).unwrap();
    if !verlinke(&fremd, &ordner.join("applet.js"), false) {
        eprintln!("Symlinks nicht erlaubt, Test übersprungen");
        return;
    }
    assert!(applet(&w, "test-feder", &feder_meta(d.path(), 2), CODE).is_err());
    assert_eq!(fs::read_to_string(&fremd).unwrap(), "unverändert");

    let meta = draussen.path().join("meta.json");
    fs::write(&meta, "{}").unwrap();
    let _ = fs::remove_file(ordner.join("applet.js"));
    let _ = fs::remove_file(ordner.join("meta.json"));
    fs::write(ordner.join("applet.js"), CODE).unwrap();
    assert!(verlinke(&meta, &ordner.join("meta.json"), false));
    let fehler = w
        .applet_pruefen(Some("test-feder"), None, None, None)
        .unwrap_err();
    assert!(fehler.contains("keine normale Datei"), "{fehler}");
}

fn ki_probe_text(kopf: &str) -> String {
    format!(
        "---\ntyp: pruefung\nschema: 1\ntitel: KI-Probeprüfung 1\nfach: {FACH}\nart: ki_probe\nki: ungeprueft\ndauer: 30\nmax: 5\n{kopf}teilaufgaben:\n- nr: '1'\n  punkte: 5\n  titel: Pendel\n  themen: [{THEMA}]\n---\n## 1\n\n:::frage\nWie groß ist $T$?\n:::\n\n:::loesung\n$T = 1\\,\\mathrm{{s}}$.\n:::\n"
    )
}

fn direkt(w: &Werkzeuge, text: &str) -> ToolResult {
    w.text_schreiben(Art::Pruefung, Ziel::Vault, text, &Wunsch::default())
}

#[test]
fn a_generated_exam_goes_through_the_same_door_with_its_own_rules() {
    let (d, w) = beispiel();
    let out = json(&direkt(&w, &ki_probe_text("")).unwrap());
    assert_eq!(out["bereit"], true, "{out}");
    assert_eq!(out["warnungen"], 0, "no date is no flaw here: {out}");

    let (p, kaputt) = lern_core::altpruefung::lade_fach(&d.path().join(FACH_ORDNER)).unwrap();
    assert!(kaputt.is_empty(), "{kaputt:?}");
    assert_eq!(p.len(), 1);
    assert_eq!(p[0].art, altpruefung::Art::KiProbe);
    assert_eq!(p[0].ki, Some(altpruefung::KiStand::Ungeprueft));
    assert!(p[0].teilaufgaben[0].altaufgaben[0].loesung.is_some());
    assert!(altpruefung::heatmap(&p).familien.is_empty());

    let fehler = |text: String, wort: &str| {
        let out = json(&direkt(&w, &text).unwrap_err());
        let alles = out["befunde"].to_string();
        assert!(alles.contains(wort), "{wort}: {alles}");
        assert!(alles.contains("pruefung.ki_probe"), "{alles}");
    };
    fehler(
        ki_probe_text("").replace("ki: ungeprueft", "ki: geprueft"),
        "nur der Nutzer",
    );
    fehler(ki_probe_text("").replace("ki: ungeprueft\n", ""), "Pflicht");
    fehler(ki_probe_text("datum: 2026-01-01\n"), "`datum`");
    fehler(ki_probe_text("prof: Niemand\n"), "`prof`");
    fehler(ki_probe_text("ki_bestaetigt: nutzer\n"), "nur die App");
    fehler(
        ki_probe_text("").replace(":::loesung\n$T = 1\\,\\mathrm{s}$.\n:::\n", ""),
        "`:::loesung`",
    );
}

#[test]
fn a_change_keeps_a_generated_exam_generated() {
    let (_d, w) = beispiel();
    let out = json(&direkt(&w, &ki_probe_text("")).unwrap());
    let text = format!(
        "---\nid: {}\n{}",
        out["id"].as_str().unwrap(),
        ki_probe_text("")
            .trim_start_matches("---\n")
            .replace("art: ki_probe", "art: pruefung\ndatum: 2024-07-01")
    );
    let fehler = w
        .text_schreiben(Art::Pruefung, Ziel::Vault, &text, &aendern(&out["stand"]))
        .unwrap_err();
    assert!(fehler.contains("bleibt `art: ki_probe`"), "{fehler}");
}

#[test]
fn the_guide_knows_generated_exams_and_the_new_field_of_a_subject() {
    let (_d, w) = beispiel();
    let v = json(&w.bauanleitung("ki_probe", Some(FACH)).unwrap());
    assert_eq!(v["werkzeuge"]["schreiben"], "pruefung_schreiben");
    assert_eq!(v["frontmatter"]["pflicht"]["art"], "ki_probe");
    assert!(v["beispiel"]["inhalt"]
        .as_str()
        .unwrap()
        .contains("art: ki_probe"));
    assert!(v["ablauf"].to_string().contains("`ausblick`"));
    let u = json(&w.bauanleitung_uebersicht().unwrap());
    assert!(u["inhaltsarten"].to_string().contains("ki_probe"));

    let f = json(&w.bauanleitung("fach", None).unwrap());
    assert!(f["frontmatter"]["optional"]["termine"].is_string());
    let text = "---\ntyp: fach\nschema: 1\ntitel: Neu\ntermine:\n- 2027-01-20\n---\n";
    let out = json(
        &w.text_schreiben(
            Art::Fach,
            Ziel::Vault,
            text,
            &Wunsch {
                trocken: true,
                ..Wunsch::default()
            },
        )
        .unwrap(),
    );
    assert_eq!(out["warnungen"], 0, "{out}");
}

#[test]
fn the_outlook_is_read_only_and_leaves_out_what_is_no_evidence() {
    let (d, w) = beispiel();
    // Without any exam: no outlook, but a plan to work with.
    let v = json(&w.ausblick(FACH).unwrap());
    assert!(v["ausblick"].is_null(), "{v}");
    assert_eq!(v["plan"]["themen"][0]["thema"], THEMA);

    direkt(&w, &ki_probe_text("")).unwrap();
    assert!(json(&w.ausblick(FACH).unwrap())["ausblick"].is_null());

    schreibe(
        d.path(),
        &format!("{FACH_ORDNER}/pruefungen/01M61H2E000000000000000000-p.md"),
        &format!(
            "---\nid: 01M61H2E000000000000000000\ntyp: pruefung\nschema: 1\ntitel: P\nfach: {FACH}\nart: pruefung\ndatum: 2025-01-01\nmax: 10\nteilaufgaben:\n- nr: '1'\n  punkte: 10\n  themen: [{THEMA}]\n---\n"
        ),
    );
    let v = json(&w.ausblick(FACH).unwrap());
    assert_eq!(v["ausblick"]["unsicher"], true, "{v}");
    assert_eq!(v["ausblick"]["pruefungen"], 1);
    assert_eq!(v["ausblick"]["themen"][0]["einordnung"], "kam");
}

#[test]
fn coverage_names_what_the_paths_miss() {
    let (d, w) = beispiel();
    schreibe(
        d.path(),
        &format!("{FACH_ORDNER}/pruefungen/01M61H2E000000000000000000-p.md"),
        &format!(
            "---\nid: 01M61H2E000000000000000000\ntyp: pruefung\nschema: 1\ntitel: P\nfach: {FACH}\nart: pruefung\nteilaufgaben:\n- nr: '1'\n  punkte: 10\n- nr: '2'\n  punkte: 5\n  themen: [{THEMA}]\n---\n"
        ),
    );
    let v = json(&w.abdeckung(FACH).unwrap());
    let teile = v["abdeckung"]["teilaufgaben"].as_array().unwrap();
    assert_eq!(teile.len(), 2, "{v}");
    assert!(teile[0]["lernpfade"].as_array().unwrap().is_empty(), "{v}");
    assert_eq!(teile[1]["themen"][0]["id"], THEMA, "{v}");
    assert_eq!(teile[1]["lernpfade"][0]["id"], LEKTION, "{v}");
    assert!(w.abdeckung("gibt-es-nicht").is_err());
}

#[test]
fn art_ki_probe_runs_full_exam_and_ki_probe_validation() {
    let (_d, w) = beispiel();
    let schlecht = ki_probe_text("").replace("ki: ungeprueft", "ki: geprueft");
    let err = w
        .text_schreiben(Art::KiProbe, Ziel::Vault, &schlecht, &Wunsch::default())
        .unwrap_err();
    let v = json(&err);
    assert_eq!(v["gespeichert"], false);
    assert!(
        v["befunde"].to_string().contains("pruefung.ki_probe"),
        "{v}"
    );

    let falsch_art = pruefung_text("");
    let err = w
        .text_schreiben(Art::KiProbe, Ziel::Vault, &falsch_art, &Wunsch::default())
        .unwrap_err();
    let v = json(&err);
    assert!(v["befunde"].to_string().contains("art: ki_probe"), "{v}");
}

#[test]
fn lektion_meldungen_accepts_windows_backslash_path_for_filename_check() {
    let (d, w) = beispiel();
    let text = fs::read_to_string(d.path().join(format!(
        "{FACH_ORDNER}/lektionen/{LEKTION}-federpendel-beispiel.md"
    )))
    .unwrap();

    let ok = w.lektion_meldungen(
        &text,
        &format!("eingang\\lektionen\\{LEKTION}-federpendel-beispiel.md"),
        None,
        Modus::Bestand,
    );
    assert!(
        !ok.iter().any(|m| m.regel == regeln::DATEINAME.0),
        "unexpected filename error for backslash path: {ok:?}"
    );

    let falsch = w.lektion_meldungen(&text, "eingang\\lektionen\\falsch.md", None, Modus::Bestand);
    assert!(
        falsch.iter().any(|m| m.regel == regeln::DATEINAME.0),
        "expected filename error for mismatched backslash path: {falsch:?}"
    );
}

#[test]
fn pruefungen_path_check_detects_windows_backslash_paths() {
    assert!(in_pruefungen(&format!(
        "{FACH_ORDNER}\\pruefungen\\kaputt.md"
    )));
    assert!(in_pruefungen("pruefungen\\kaputt.md"));
    assert!(in_pruefungen(&format!(
        "{FACH_ORDNER}/pruefungen/kaputt.md"
    )));
    assert!(!in_pruefungen(&format!(
        "{FACH_ORDNER}\\lektionen\\kaputt.md"
    )));

    let (d, w) = beispiel();
    schreibe(
        d.path(),
        &format!("{FACH_ORDNER}/pruefungen/kaputt.md"),
        "kein frontmatter\n",
    );
    let err = w
        .lektion_pruefen(
            None,
            Some(&format!("{FACH_ORDNER}\\pruefungen\\kaputt.md")),
            None,
            None,
        )
        .unwrap_err();
    assert!(err.contains("liegt bei den Prüfungen"), "{err}");
}
