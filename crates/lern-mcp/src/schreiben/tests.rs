use std::collections::BTreeMap;
use std::fs;
use std::path::Path;

use lern_core::bruecke;
use lern_core::lektion::{self, Schwere};
use lern_core::{gehirn, karten};
use serde_json::{json, Value};

use super::*;
use crate::testhilfe::{beispiel, json, schreibe, FACH, FACH_ORDNER, KNOTEN, LEKTION, THEMA};

const NEU: fn() -> Wunsch = Wunsch::default;

fn trocken() -> Wunsch {
    Wunsch {
        trocken: true,
        ..Wunsch::default()
    }
}

fn aendern(stand: &str) -> Wunsch {
    Wunsch {
        aendern: true,
        stand: Some(stand.to_string()),
        ..Wunsch::default()
    }
}

fn thema_text() -> String {
    format!("---\ntyp: thema\nschema: 1\ntitel: Neues Thema\nfach: {FACH}\nkapitel: 2\nkapitel_titel: Schwingungen\nnr: 1\n---\nText.\n")
}

fn aufgabe_text() -> String {
    format!("---\ntyp: lektion\nschema: 1\ntitel: Eine Aufgabe\nfach: {FACH}\nthema: {THEMA}\nrolle: uebung\nki: ungeprueft\n---\nEinleitung.\n\n## Aufgabe {{#s-aufgabe verdeckt_ab=C}}\n\n:::frage\nWie groß ist $T$?\n\n```antwort\nart: zahl\nwert: 3.14\neinheit: s\n```\n:::\n\n:::loesung\nSo.\n:::\n")
}

fn lernpfad_text(d: &Path) -> String {
    fs::read_to_string(d.join(format!(
        "{FACH_ORDNER}/lektionen/{LEKTION}-federpendel-beispiel.md"
    )))
    .unwrap()
    .replace(&format!("id: {LEKTION}\n"), "")
    .replace("ki: geprueft", "ki: ungeprueft")
}

fn pruefung_text() -> String {
    format!("---\ntyp: pruefung\nschema: 1\ntitel: Prüfung\nfach: {FACH}\ndatum: 2024-07-01\nart: pruefung\nmax: 4\nteilaufgaben:\n- nr: '1a'\n  punkte: 4\n  themen: [{THEMA}]\n---\nText.\n")
}

fn karte_text() -> String {
    format!("---\ntyp: karte\nschema: 1\ntitel: Frage\nart: mc\nfach: {FACH}\nthema: {THEMA}\n---\n:::frage\nWas?\n\n- [ ] a\n- [x] b\n:::\n")
}

fn knoten_text() -> String {
    format!("---\ntyp: knoten\nschema: 1\ntitel: Neu\nart: formel\naussage: Ein Satz.\nthemen:\n- {THEMA}\nfolgt_aus:\n- - {KNOTEN}\n---\nText\n")
}

fn leseplan_text() -> String {
    format!("---\ntyp: leseplan\nschema: 1\ntitel: Skript\nfach: {FACH}\nabschnitte:\n- nr: '1'\n  titel: Eins\n  themen: [{THEMA}]\n- nr: '2'\n  titel: Zwei\n---\n")
}

fn notiz_text() -> String {
    "---\ntyp: notiz\nschema: 1\ntitel: Freie Notiz\n---\nText.\n".to_string()
}

const CODE: &str = "Kit.start({\n  zeichne: function (ctx, w, info) {},\n  messgroessen: {\n    T: function (w) { return 1; },\n    omega: function (w) { return 1; },\n  },\n});\n";

fn meta(d: &Path, key: &str, version: u64) -> Value {
    let mut m: Value =
        serde_json::from_str(&fs::read_to_string(d.join("applets/test-feder/meta.json")).unwrap())
            .unwrap();
    m["key"] = json!(key);
    m["version"] = json!(version);
    m
}

const SVG: &str = "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 1 1\"><path d=\"M0 0\" stroke=\"currentColor\"/></svg>";

/// Every file of the vault with its bytes, except the local cache.
fn abbild(d: &Path) -> BTreeMap<String, Vec<u8>> {
    fn gehe(wurzel: &Path, ordner: &Path, out: &mut BTreeMap<String, Vec<u8>>) {
        for e in fs::read_dir(ordner).unwrap() {
            let p = e.unwrap().path();
            let rel = p
                .strip_prefix(wurzel)
                .unwrap()
                .to_string_lossy()
                .replace('\\', "/");
            if rel == ".lern" || rel.starts_with(".lern/") {
                continue;
            }
            if p.is_dir() {
                gehe(wurzel, &p, out);
            } else {
                out.insert(rel, fs::read(&p).unwrap());
            }
        }
    }
    let mut out = BTreeMap::new();
    gehe(d, d, &mut out);
    out
}

/// One call of every write tool: the bridge is closed or open as a whole.
fn alle_schreibaktionen(w: &Werkzeuge, d: &Path, wunsch: &Wunsch) -> Vec<ToolResult> {
    let meta = meta(d, "neu", 1);
    let mut r: Vec<ToolResult> = [
        (
            Art::Fach,
            Ziel::Vault,
            "---\ntyp: fach\nschema: 1\ntitel: Gebiet\n---\n".to_string(),
        ),
        (Art::Thema, Ziel::Vault, thema_text()),
        (Art::Lernpfad, Ziel::Vault, lernpfad_text(d)),
        (Art::Aufgabe, Ziel::Vault, aufgabe_text()),
        (Art::Pruefung, Ziel::Vault, pruefung_text()),
        (Art::Karte, Ziel::Vault, karte_text()),
        (Art::Notiz, Ziel::Vault, notiz_text()),
        (Art::Leseplan, Ziel::Vault, leseplan_text()),
        (Art::Knoten, Ziel::Eingang, knoten_text()),
        (Art::Lernpfad, Ziel::Eingang, lernpfad_text(d)),
        (Art::Aufgabe, Ziel::Eingang, aufgabe_text()),
        (Art::Pruefung, Ziel::Eingang, pruefung_text()),
    ]
    .into_iter()
    .map(|(art, ziel, text)| w.text_schreiben(art, ziel, &text, wunsch))
    .collect();
    r.push(w.applet_schreiben(Ziel::Vault, "neu", &meta, CODE, wunsch));
    r.push(w.applet_schreiben(Ziel::Eingang, "neu2", &json!({}), CODE, wunsch));
    r.push(w.bild_schreiben("anhang/neu.svg", Some(SVG), None, wunsch));
    r.push(w.eingang_vorschlag(
        &lern_core::eingang::Vorschlag {
            titel: "Vorschlag".into(),
            text: "x".into(),
            ..Default::default()
        },
        wunsch,
    ));
    // Last: `without_a_trail_every_write_is_taken_back` replaces it.
    r.push(w.idee_vorschlagen("Idee", "x", None, wunsch));
    r
}

#[test]
fn without_release_the_bridge_only_reads() {
    let (d, w) = beispiel();
    bruecke::schreiben_setzen(&w.vault, false).unwrap();
    let vorher = abbild(d.path());
    for r in alle_schreibaktionen(&w, d.path(), &NEU()) {
        let fehler = r.unwrap_err();
        assert!(fehler.contains("Einstellungen › MCP"), "{fehler}");
    }
    assert!(w
        .feedback_beantworten(LEKTION, "neu", None, &NEU())
        .unwrap_err()
        .contains("Einstellungen › MCP"));
    assert_eq!(abbild(d.path()), vorher, "nichts geschrieben");
    assert_eq!(json(&w.status().unwrap())["schreiben"]["erlaubt"], false);

    // Reading works, and so does a dry run.
    assert!(w.faecher().is_ok());
    let out = json(
        &w.text_schreiben(Art::Thema, Ziel::Vault, &thema_text(), &trocken())
            .unwrap(),
    );
    assert_eq!(out["bereit"], true, "{out}");

    // The switch works at once, without a restart.
    bruecke::schreiben_setzen(&w.vault, true).unwrap();
    assert_eq!(json(&w.status().unwrap())["schreiben"]["erlaubt"], true);
    assert!(w
        .text_schreiben(Art::Thema, Ziel::Vault, &thema_text(), &NEU())
        .is_ok());
}

#[test]
fn read_only_start_beats_the_release() {
    let (d, w) = beispiel();
    let w = w.mit_nur_lesen(true);
    assert!(bruecke::schreiben_erlaubt(&w.vault));
    let vorher = abbild(d.path());
    let fehler = w
        .text_schreiben(Art::Thema, Ziel::Vault, &thema_text(), &NEU())
        .unwrap_err();
    assert!(fehler.contains("--nur-lesen"), "{fehler}");
    assert_eq!(abbild(d.path()), vorher);
    assert!(json(&w.status().unwrap())["schreiben"]["grund"]
        .as_str()
        .unwrap()
        .contains("--nur-lesen"));
}

#[test]
fn a_dry_run_of_every_tool_writes_nothing() {
    let (d, w) = beispiel();
    let vorher = abbild(d.path());
    for r in alle_schreibaktionen(&w, d.path(), &trocken()) {
        // The second applet has an empty meta.json on purpose: refused, also in a dry run.
        match r {
            Ok(text) => {
                let v = json(&text);
                assert_eq!(v["gespeichert"], false, "{v}");
            }
            Err(e) => assert!(e.contains("\"gespeichert\": false"), "{e}"),
        }
    }
    assert_eq!(abbild(d.path()), vorher, "ein Trockenlauf schreibt nichts");
    assert!(bruecke::spur_lesen(&w.vault, 5).unwrap().is_empty());
}

#[test]
fn every_kind_lands_in_its_place_and_passes_lern_pruefe() {
    let (d, w) = beispiel();
    let schreibe_art = |art, text: &str| {
        let out = json(&w.text_schreiben(art, Ziel::Vault, text, &NEU()).unwrap());
        assert_eq!(out["gespeichert"], true, "{out}");
        assert_eq!(out["fehler"], 0, "{out}");
        assert_eq!(out["ablage"], "vault");
        let datei = out["datei"].as_str().unwrap().to_string();
        assert!(d.path().join(&datei).is_file(), "{datei}");
        datei
    };
    let fach = schreibe_art(
        Art::Fach,
        "---\ntyp: fach\nschema: 1\ntitel: Sterne\nkurz: st\n---\n",
    );
    assert!(
        fach.starts_with("faecher/") && fach.ends_with("-sterne/fach.md"),
        "{fach}"
    );
    let thema = schreibe_art(Art::Thema, &thema_text());
    assert!(
        thema.starts_with(&format!("{FACH_ORDNER}/themen/")),
        "{thema}"
    );
    let lernpfad = schreibe_art(Art::Lernpfad, &lernpfad_text(d.path()));
    assert!(lernpfad.starts_with(&format!("{FACH_ORDNER}/lektionen/")));
    let aufgabe = schreibe_art(Art::Aufgabe, &aufgabe_text());
    assert!(aufgabe.starts_with(&format!("{FACH_ORDNER}/lektionen/")));
    let pruefung = schreibe_art(Art::Pruefung, &pruefung_text());
    assert!(pruefung.starts_with(&format!("{FACH_ORDNER}/pruefungen/")));
    let karte = schreibe_art(Art::Karte, &karte_text());
    assert!(karte.starts_with(&format!("{FACH_ORDNER}/karten/")));
    let notiz = schreibe_art(Art::Notiz, &notiz_text());
    assert!(notiz.starts_with("notizen/"));
    assert!(fs::read_to_string(d.path().join(&notiz))
        .unwrap()
        .contains("quelle: mcp"));

    let vorschlag = json(
        &w.text_schreiben(Art::Knoten, Ziel::Eingang, &knoten_text(), &NEU())
            .unwrap(),
    );
    let datei = vorschlag["datei"].as_str().unwrap();
    assert!(datei.starts_with("eingang/knoten/"), "{datei}");
    assert_eq!(vorschlag["bereit"], true, "{vorschlag}");

    // The same checks `lern pruefe` runs: nothing the bridge wrote is an error there.
    for rel in [&lernpfad, &aufgabe] {
        let befunde = lektion::pruefe_lektion(Some(&w.vault), &d.path().join(rel));
        assert!(
            !befunde.iter().any(|b| b.schwere == Schwere::Fehler),
            "{rel}: {befunde:?}"
        );
    }
    assert!(gehirn::pruefe_knoten(&w.vault).unwrap().befunde.is_empty());
    let (dateien, befunde) = karten::pruefe(&w.vault).unwrap();
    assert_eq!(dateien.len(), 1);
    assert!(!befunde.iter().any(|(_, b)| b.schwere == Schwere::Fehler));

    // Every write left its line.
    let spur = bruecke::spur_lesen(&w.vault, 50).unwrap();
    assert_eq!(spur.len(), 8);
    assert!(spur
        .iter()
        .any(|s| s.werkzeug == "karte_schreiben" && s.pfad == karte));
    assert!(spur.iter().all(|s| s.aktion == "neu" && s.stand.is_some()));
}

#[test]
fn an_area_without_any_exam_works_the_same() {
    let (_d, w) = beispiel();
    let fach = json(
        &w.text_schreiben(
            Art::Fach,
            Ziel::Vault,
            "---\ntyp: fach\nschema: 1\ntitel: Sterne beobachten\n---\nEin Hobby.\n",
            &NEU(),
        )
        .unwrap(),
    );
    assert_eq!(fach["warnungen"], 0, "{fach}");
    let fach_id = fach["id"].as_str().unwrap().to_string();
    let thema = json(
        &w.text_schreiben(
            Art::Thema,
            Ziel::Vault,
            &format!(
                "---\ntyp: thema\nschema: 1\ntitel: Sternbilder\nfach: {fach_id}\n---\nText.\n"
            ),
            &NEU(),
        )
        .unwrap(),
    );
    let thema_id = thema["id"].as_str().unwrap();
    let lektion = format!("---\ntyp: lektion\nschema: 1\ntitel: Orion finden\nfach: {fach_id}\nthema: {thema_id}\nki: ungeprueft\n---\nEinleitung.\n\n## Los {{#s-los}}\n\nText.\n");
    let out = json(
        &w.text_schreiben(Art::Lernpfad, Ziel::Vault, &lektion, &NEU())
            .unwrap(),
    );
    assert_eq!(out["bereit"], true, "{out}");
    let faecher = json(&w.faecher().unwrap());
    let eintrag = faecher["faecher"]
        .as_array()
        .unwrap()
        .iter()
        .find(|f| f["id"] == fach_id.as_str())
        .unwrap()
        .clone();
    assert!(eintrag["datum"].is_null(), "{eintrag}");
    assert!(eintrag["tage_bis"].is_null(), "{eintrag}");
    assert_eq!(
        json(&w.lektionen(Some(&fach_id), None, None).unwrap())["lektionen"][0]["titel"],
        "Orion finden"
    );
}

#[test]
fn a_mistake_writes_nothing_and_says_how_it_looks_right() {
    let (d, w) = beispiel();
    let vorher = abbild(d.path());
    let kopf = |rest: &str| format!("---\ntyp: fach\nschema: 1\ntitel: X\n{rest}---\n");
    let thema = |rest: &str| format!("---\ntyp: thema\nschema: 1\ntitel: X\n{rest}---\n");
    let faelle: Vec<(Art, String, &str, &str)> = vec![
        (
            Art::Fach,
            "---\ntyp: fach\nschema: 1\n---\n".into(),
            "fach",
            "`titel`",
        ),
        (
            Art::Fach,
            "---\ntyp: fach\nschema: 2\ntitel: X\n---\n".into(),
            "fach",
            "`schema: 1`",
        ),
        (Art::Fach, kopf("datum: morgen\n"), "fach", "JJJJ-MM-TT"),
        (Art::Fach, kopf("kurz: TM\n"), "fach", "trägt schon"),
        (
            Art::Fach,
            kopf("kurz: siebzehn-zeichen-x\n"),
            "fach",
            "1 bis 16",
        ),
        (Art::Fach, kopf("ects: -1\n"), "fach", "`ects`"),
        (
            Art::Fach,
            kopf("notenschluessel: [50, 60, 70, 80]\n"),
            "fach",
            "absteigend",
        ),
        (
            Art::Fach,
            kopf("formelsammlung: {modus: alles}\n"),
            "fach",
            "modus",
        ),
        (
            Art::Thema,
            thema(""),
            "thema",
            "`fach` fehlt oder ist keine ID; IDs liefert `faecher`",
        ),
        (
            Art::Thema,
            thema(&format!("fach: {THEMA}\n")),
            "thema",
            "kein fach",
        ),
        (
            Art::Thema,
            thema(&format!("fach: {FACH}\napplet: gibtsnicht\n")),
            "thema",
            "`applets_liste` zeigt alle",
        ),
        (
            Art::Thema,
            thema(&format!("fach: {FACH}\nkapitel: zwei\n")),
            "thema",
            "`kapitel`",
        ),
        (
            Art::Thema,
            thema(&format!("fach: {FACH}\nquellen: skript\n")),
            "thema",
            "`quellen`",
        ),
        (
            Art::Karte,
            karte_text().replace("- [x] b", "- [ ] b"),
            "karte",
            "angekreuzt",
        ),
        (
            Art::Karte,
            karte_text().replace(":::frage\n", "Text\n"),
            "karte",
            ":::frage",
        ),
        (
            Art::Karte,
            karte_text().replace("art: mc", "art: quiz"),
            "karte",
            "lesen",
        ),
        (
            Art::Karte,
            karte_text().replace(&format!("thema: {THEMA}"), &format!("thema: {FACH}")),
            "karte",
            "kein thema",
        ),
        (
            Art::Karte,
            karte_text().replace(&format!("thema: {THEMA}"), "thema: schwingungen"),
            "karte",
            "`thema` ist keine ID",
        ),
        (
            Art::Notiz,
            "---\ntyp: notiz\nschema: 1\ntitel: N\nthemen: x\n---\n".into(),
            "notiz",
            "`themen`",
        ),
        (
            Art::Notiz,
            "---\ntyp: notiz\nschema: 1\ntitel: N\nthemen: [x]\n---\n".into(),
            "notiz",
            "keine ID",
        ),
        (
            Art::Notiz,
            "---\ntyp: notiz\nschema: 1\ntitel: N\nseite: ja\n---\n".into(),
            "notiz",
            "`seite`",
        ),
        (
            Art::Notiz,
            format!("---\ntyp: notiz\nschema: 1\ntitel: N\nknoten: [{FACH}]\n---\n"),
            "notiz",
            "kein knoten",
        ),
        (
            Art::Notiz,
            "---\ntyp: notiz\nschema: 1\ntitel: N\n---\n![x](anhang/fehlt.svg)\n".into(),
            "notiz",
            "Bild",
        ),
        (
            Art::Aufgabe,
            aufgabe_text().replace("wert: 3.14", "wert: abc"),
            "lektion.antwort",
            "wert",
        ),
        (
            Art::Aufgabe,
            aufgabe_text().replace("ki: ungeprueft\n", ""),
            "lektion.ki",
            "ungeprueft",
        ),
        (
            Art::Aufgabe,
            aufgabe_text().replace("ki: ungeprueft", "ki: geprueft"),
            "lektion.ki",
            "geprueft",
        ),
        (
            Art::Aufgabe,
            aufgabe_text().replace("rolle: uebung", "rolle: uebung\nvorbild: true"),
            "vorbild",
            "vorbild",
        ),
        (
            Art::Aufgabe,
            aufgabe_text().replace(
                "rolle: uebung",
                "rolle: uebung\nherkunft: lernzentrale:e4/x",
            ),
            "lektion.herkunft",
            "herkunft",
        ),
        (
            Art::Pruefung,
            pruefung_text().replace("art: pruefung", "art: pruefung\nunberuehrt: true"),
            "pruefung.unberuehrt",
            "unberuehrt",
        ),
        (
            Art::Pruefung,
            pruefung_text().replace("punkte: 4", "punkte: viel"),
            "pruefung.teilaufgabe",
            "punkte",
        ),
    ];
    for (art, text, regel, teil) in faelle {
        let fehler = w
            .text_schreiben(art, Ziel::Vault, &text, &NEU())
            .expect_err(&text);
        let v = json(&fehler);
        assert_eq!(v["gespeichert"], false, "{v}");
        let treffer = v["befunde"].as_array().unwrap().iter().find(|b| {
            b["regel"] == regel
                && b["schwere"] == "fehler"
                && b["text"].as_str().unwrap().contains(teil)
        });
        let b = treffer.unwrap_or_else(|| panic!("{regel} / {teil}: {v}"));
        assert!(!b["beispiel"].as_str().unwrap().is_empty());
        assert!(
            v["naechster_schritt"].as_str().unwrap().contains("Nichts"),
            "{v}"
        );
    }
    assert_eq!(abbild(d.path()), vorher, "kein halber Stand");
}

#[test]
fn unknown_fields_get_a_warning_and_stay() {
    let (d, w) = beispiel();
    let out = json(
        &w.text_schreiben(
            Art::Thema,
            Ziel::Vault,
            &thema_text().replace("nr: 1", "nr: 1\ntitl: Tippfehler"),
            &NEU(),
        )
        .unwrap(),
    );
    assert_eq!(out["warnungen"], 1, "{out}");
    assert!(out["befunde"][0]["text"].as_str().unwrap().contains("titl"));
    assert!(
        fs::read_to_string(d.path().join(out["datei"].as_str().unwrap()))
            .unwrap()
            .contains("titl: Tippfehler")
    );
}

#[test]
fn limits_hold_for_size_title_and_content() {
    let (d, w) = beispiel();
    let vorher = abbild(d.path());
    let gross = format!("{}{}", notiz_text(), "x".repeat(bruecke::MAX_TEXT));
    assert!(w
        .text_schreiben(Art::Notiz, Ziel::Vault, &gross, &NEU())
        .unwrap_err()
        .contains("256 KiB"));
    assert!(w
        .text_schreiben(
            Art::Notiz,
            Ziel::Vault,
            &notiz_text().replace("Text.", "a\0b"),
            &NEU()
        )
        .unwrap_err()
        .contains("NUL"));
    let lang = notiz_text().replace("Freie Notiz", &"x".repeat(bruecke::MAX_TITEL + 1));
    let v = json(
        &w.text_schreiben(Art::Notiz, Ziel::Vault, &lang, &NEU())
            .unwrap_err(),
    );
    assert!(
        v["befunde"][0]["text"].as_str().unwrap().contains("200"),
        "{v}"
    );
    let unsichtbar = notiz_text().replace("Freie Notiz", "Frei\u{202E}e Notiz");
    assert!(w
        .text_schreiben(Art::Notiz, Ziel::Vault, &unsichtbar, &NEU())
        .is_err());
    assert_eq!(abbild(d.path()), vorher);

    // Line ends and BOM are put right, not refused.
    let out = json(
        &w.text_schreiben(
            Art::Notiz,
            Ziel::Vault,
            "\u{feff}---\r\ntyp: notiz\r\nschema: 1\r\ntitel: Windows\r\n---\r\nText",
            &NEU(),
        )
        .unwrap(),
    );
    let text = fs::read_to_string(d.path().join(out["datei"].as_str().unwrap())).unwrap();
    assert!(!text.contains('\r') && text.ends_with("Text\n") && text.starts_with("---\n"));
}

#[test]
fn nothing_is_overwritten_silently() {
    let (d, w) = beispiel();
    let erst = json(
        &w.text_schreiben(Art::Thema, Ziel::Vault, &thema_text(), &NEU())
            .unwrap(),
    );
    let id = erst["id"].as_str().unwrap();
    let datei = erst["datei"].as_str().unwrap();
    let stand = erst["stand"].as_str().unwrap();
    assert_eq!(erst["aktion"], "neu");
    let text = fs::read_to_string(d.path().join(datei)).unwrap();
    let neu = text.replace("Text.", "Besserer Text.");
    let vorher = abbild(d.path());

    // Same id, no request to change: refused, and the refusal shows how.
    let fehler = w
        .text_schreiben(Art::Thema, Ziel::Vault, &neu, &NEU())
        .unwrap_err();
    assert!(
        fehler.contains("still") && fehler.contains(stand),
        "{fehler}"
    );
    // A change without a state, or with an old one.
    let ohne = Wunsch {
        aendern: true,
        ..Wunsch::default()
    };
    assert!(w
        .text_schreiben(Art::Thema, Ziel::Vault, &neu, &ohne)
        .unwrap_err()
        .contains("stand"));
    assert!(w
        .text_schreiben(Art::Thema, Ziel::Vault, &neu, &aendern("0000000000000000"))
        .unwrap_err()
        .contains("hat sich geändert"));
    // A change of something that does not exist.
    let fremd = format!("---\nid: {}\n{}", Id::new(), &thema_text()[4..]);
    assert!(w
        .text_schreiben(Art::Thema, Ziel::Vault, &fremd, &aendern(stand))
        .unwrap_err()
        .contains("braucht etwas Bestehendes"));
    assert_eq!(abbild(d.path()), vorher);

    // Asked for properly it works, in place, and the old version stays.
    let out = json(
        &w.text_schreiben(Art::Thema, Ziel::Vault, &neu, &aendern(stand))
            .unwrap(),
    );
    assert_eq!(out["aktion"], "geaendert");
    assert_eq!(out["datei"], datei);
    assert_ne!(out["stand"], erst["stand"]);
    assert!(fs::read_to_string(d.path().join(datei))
        .unwrap()
        .contains("Besserer"));
    let kopie = out["vorher"].as_str().unwrap();
    assert!(
        kopie.starts_with("papierkorb/mcp/") && kopie.contains(id),
        "{kopie}"
    );
    assert_eq!(fs::read_to_string(d.path().join(kopie)).unwrap(), text);
    let spur = &bruecke::spur_lesen(&w.vault, 1).unwrap()[0];
    assert_eq!(spur.aktion, "geaendert");
    assert_eq!(spur.stand_vorher.as_deref(), Some(stand));
    assert_eq!(spur.vorher.as_deref(), Some(kopie));

    // The old copy is out of every reader's way, and `lies` gives the state a change needs.
    let gelesen = json(&w.lies(Some(id), None).unwrap());
    assert_eq!(gelesen["weitere_pfade"], json!([]));
    assert_eq!(gelesen["stand"], out["stand"]);
}

#[test]
fn drafts_follow_the_same_rule() {
    let (d, w) = beispiel();
    let erst = json(
        &w.text_schreiben(Art::Aufgabe, Ziel::Eingang, &aufgabe_text(), &NEU())
            .unwrap(),
    );
    assert!(erst["datei"]
        .as_str()
        .unwrap()
        .starts_with("eingang/lektionen/"));
    assert_eq!(erst["ablage"], "eingang");
    let text = fs::read_to_string(d.path().join(erst["datei"].as_str().unwrap())).unwrap();
    assert!(w
        .text_schreiben(Art::Aufgabe, Ziel::Eingang, &text, &NEU())
        .is_err());
    let stand = erst["stand"].as_str().unwrap();
    let out = json(
        &w.text_schreiben(Art::Aufgabe, Ziel::Eingang, &text, &aendern(stand))
            .unwrap(),
    );
    assert_eq!(out["ersetzt"], true);
    // A draft cannot be pushed over a confirmed object, nor the other way round.
    assert!(w
        .text_schreiben(Art::Aufgabe, Ziel::Vault, &text, &aendern(stand))
        .unwrap_err()
        .contains("gehört schon"));
}

#[test]
fn an_unclear_id_or_another_kind_is_never_replaced() {
    let (d, w) = beispiel();
    let themen = format!("{FACH_ORDNER}/themen");
    let doppelt = "01M61H2E0000000000000000D1";
    let text = format!("---\nid: {doppelt}\n{}", &thema_text()[4..]);
    schreibe(d.path(), &format!("{themen}/{doppelt}-a.md"), &text);
    schreibe(d.path(), &format!("{themen}/{doppelt}-b.md"), &text);
    let vorher = abbild(d.path());
    let stand = bruecke::stand(text.as_bytes());
    assert!(w
        .text_schreiben(Art::Thema, Ziel::Vault, &text, &aendern(&stand))
        .unwrap_err()
        .contains("mehreren Dateien"));
    assert_eq!(abbild(d.path()), vorher);

    let karte = "01M61H2E0000000000000000K2";
    let fremd = format!("---\nid: {karte}\n{}", &karte_text()[4..]);
    schreibe(d.path(), &format!("{themen}/{karte}-x.md"), &fremd);
    let vorher = abbild(d.path());
    let als_thema = format!("---\nid: {karte}\n{}", &thema_text()[4..]);
    let stand = bruecke::stand(fremd.as_bytes());
    let fehler = w
        .text_schreiben(Art::Thema, Ziel::Vault, &als_thema, &aendern(&stand))
        .unwrap_err();
    assert!(fehler.contains("sondern karte"), "{fehler}");
    assert_eq!(abbild(d.path()), vorher);
}

#[test]
fn a_topic_of_another_subject_is_refused() {
    let (d, w) = beispiel();
    let fach = "01M61H2CE45YKR6N0PCTWSMM3E";
    let thema = "01M61H2E0000000000000000T2";
    schreibe(
        d.path(),
        &format!("faecher/{fach}-anderes/fach.md"),
        &format!("---\nid: {fach}\ntyp: fach\nschema: 1\ntitel: Anderes\n---\n"),
    );
    schreibe(
        d.path(),
        &format!("faecher/{fach}-anderes/themen/{thema}-x.md"),
        &format!("---\nid: {thema}\ntyp: thema\nschema: 1\ntitel: X\nfach: {fach}\n---\n"),
    );
    let vorher = abbild(d.path());
    for (art, text) in [(Art::Aufgabe, aufgabe_text()), (Art::Karte, karte_text())] {
        let v = json(
            &w.text_schreiben(art, Ziel::Vault, &text.replace(THEMA, thema), &NEU())
                .unwrap_err(),
        );
        assert!(
            v["befunde"].to_string().contains("anderen Fach"),
            "{art:?}: {v}"
        );
    }
    assert_eq!(abbild(d.path()), vorher);
}

#[test]
fn a_change_keeps_what_belongs_to_the_learner() {
    let (d, w) = beispiel();
    let rel = format!("{FACH_ORDNER}/lektionen/{LEKTION}-federpendel-beispiel.md");
    let pfad = d.path().join(&rel);
    let original = fs::read_to_string(&pfad).unwrap();
    let markiert = original.replace("ki: geprueft", "ki: ungeprueft\nvorbild: true");
    fs::write(&pfad, &markiert).unwrap();
    let stand = bruecke::stand(markiert.as_bytes());

    // Dropping the mark of the learner is refused, keeping it works.
    let ohne = markiert.replace("vorbild: true\n", "");
    let v = json(
        &w.text_schreiben(Art::Lernpfad, Ziel::Vault, &ohne, &aendern(&stand))
            .unwrap_err(),
    );
    assert!(
        v["befunde"]
            .to_string()
            .contains("muss bei einer Änderung bleiben"),
        "{v}"
    );
    let neu = markiert.replace("Synthetische Beispiel-Lektion", "Geändert");
    let out = json(
        &w.text_schreiben(Art::Lernpfad, Ziel::Vault, &neu, &aendern(&stand))
            .unwrap(),
    );
    assert_eq!(out["gespeichert"], true, "{out}");

    // A step that vanishes is worth a warning: the logs point at it.
    let stand = out["stand"].as_str().unwrap();
    let ohne_schritt = neu.replacen("{#s-wette}", "{#s-neu}", 1);
    let out = json(
        &w.text_schreiben(Art::Lernpfad, Ziel::Vault, &ohne_schritt, &aendern(stand))
            .unwrap(),
    );
    assert!(out["befunde"].to_string().contains("s-wette"), "{out}");

    // The subject cannot change: the file belongs in its folder.
    let fach = "01M61H2CE45YKR6N0PCTWSMM3D";
    schreibe(
        d.path(),
        &format!("faecher/{fach}-anderes/fach.md"),
        &format!("---\nid: {fach}\ntyp: fach\nschema: 1\ntitel: Anderes\n---\n"),
    );
    let stand = out["stand"].as_str().unwrap();
    let umzug = ohne_schritt.replace(&format!("fach: {FACH}"), &format!("fach: {fach}"));
    assert!(w
        .text_schreiben(Art::Lernpfad, Ziel::Vault, &umzug, &aendern(stand))
        .is_err());
}

#[test]
fn a_card_changed_in_the_app_stays_closed_and_the_mark_stays_the_apps() {
    let (d, w) = beispiel();
    let neu = karte_text().replacen("art: mc\n", "art: mc\nbearbeitet: true\n", 1);
    let v = json(
        &w.text_schreiben(Art::Karte, Ziel::Vault, &neu, &Wunsch::default())
            .unwrap_err(),
    );
    assert!(v["befunde"].to_string().contains("bearbeitet"), "{v}");

    let id = "01M61H2E0000000000000000K1";
    let text = karte_text().replacen(
        "---\n",
        &format!("---\nid: {id}\nherkunft: lernzentrale:e4/mc/x\nbearbeitet: true\n"),
        1,
    );
    schreibe(d.path(), &format!("{FACH_ORDNER}/karten/{id}-x.md"), &text);
    let stand = bruecke::stand(text.as_bytes());
    let anders = text.replace("Was?", "Wie?");
    let fehler = w
        .text_schreiben(Art::Karte, Ziel::Vault, &anders, &aendern(&stand))
        .unwrap_err();
    assert!(fehler.contains("Import"), "{fehler}");
}

#[test]
fn imports_notes_of_the_learner_and_held_back_exams_stay_closed() {
    let (d, w) = beispiel();
    let import = "01M61H2E0000000000000000I1".replace('I', "1");
    let text = aufgabe_text().replacen(
        "---\n",
        &format!("---\nid: {import}\nherkunft: lernzentrale:e4/ueb/1\n"),
        1,
    );
    schreibe(
        d.path(),
        &format!("{FACH_ORDNER}/lektionen/{import}-x.md"),
        &text,
    );
    let stand = bruecke::stand(text.as_bytes());
    let ohne = text.replace("herkunft: lernzentrale:e4/ueb/1\n", "");
    let fehler = w
        .text_schreiben(Art::Aufgabe, Ziel::Vault, &ohne, &aendern(&stand))
        .unwrap_err();
    assert!(fehler.contains("Import"), "{fehler}");

    let notiz = "01M61H2E0000000000000000N1";
    let text = format!("---\nid: {notiz}\ntyp: notiz\nschema: 1\ntitel: Meine\n---\nMein Text.\n");
    schreibe(d.path(), &format!("notizen/{notiz}-meine.md"), &text);
    let stand = bruecke::stand(text.as_bytes());
    let mit = text.replace("Mein Text.", "Fremder Text.");
    let fehler = w
        .text_schreiben(Art::Notiz, Ziel::Vault, &mit, &aendern(&stand))
        .unwrap_err();
    assert!(fehler.contains("Notiz des Nutzers"), "{fehler}");
    assert!(
        fs::read_to_string(d.path().join(format!("notizen/{notiz}-meine.md")))
            .unwrap()
            .contains("Mein Text.")
    );

    // A note written over the bridge can be changed, and it cannot claim another source.
    let eigene = json(
        &w.text_schreiben(Art::Notiz, Ziel::Vault, &notiz_text(), &NEU())
            .unwrap(),
    );
    let text = fs::read_to_string(d.path().join(eigene["datei"].as_str().unwrap())).unwrap();
    let out = json(
        &w.text_schreiben(
            Art::Notiz,
            Ziel::Vault,
            &text.replace("Text.", "Neu."),
            &aendern(eigene["stand"].as_str().unwrap()),
        )
        .unwrap(),
    );
    assert_eq!(out["gespeichert"], true, "{out}");
    let falsch = notiz_text().replace("schema: 1", "schema: 1\nquelle: nutzer");
    assert!(w
        .text_schreiben(Art::Notiz, Ziel::Vault, &falsch, &NEU())
        .is_err());

    let pruefung = "01M61H2E0000000000000000P9";
    let text = pruefung_text().replacen(
        "---\n",
        &format!("---\nid: {pruefung}\nunberuehrt: true\n"),
        1,
    );
    schreibe(
        d.path(),
        &format!("{FACH_ORDNER}/pruefungen/{pruefung}-x.md"),
        &text,
    );
    let fehler = w
        .text_schreiben(Art::Pruefung, Ziel::Vault, &text, &aendern("x"))
        .unwrap_err();
    assert!(fehler.contains("verdeckt"), "{fehler}");
    assert!(!fehler.contains("teilaufgaben") && !fehler.contains(&bruecke::stand(text.as_bytes())));
}

#[test]
fn a_note_for_a_topic_stays_the_only_one() {
    let (_d, w) = beispiel();
    let text = format!("---\ntyp: notiz\nschema: 1\ntitel: A\nthemen: [{THEMA}]\n---\nText.\n");
    w.text_schreiben(Art::Notiz, Ziel::Vault, &text, &NEU())
        .unwrap();
    let v = json(
        &w.text_schreiben(Art::Notiz, Ziel::Vault, &text, &NEU())
            .unwrap_err(),
    );
    assert!(v["befunde"].to_string().contains("seite: true"), "{v}");
    let seite = text.replace("schema: 1", "schema: 1\nseite: true");
    assert!(w
        .text_schreiben(Art::Notiz, Ziel::Vault, &seite, &NEU())
        .is_ok());
}

#[test]
fn node_proposals_only_reach_the_inbox() {
    let (d, w) = beispiel();
    let out = json(
        &w.text_schreiben(Art::Knoten, Ziel::Eingang, &knoten_text(), &NEU())
            .unwrap(),
    );
    let id = out["id"].as_str().unwrap();
    assert_eq!(fs::read_dir(d.path().join("knoten")).unwrap().count(), 3);
    // The next proposal may build on it, a cycle is refused.
    let weiter = knoten_text().replace(KNOTEN, id);
    let zweiter = json(
        &w.text_schreiben(Art::Knoten, Ziel::Eingang, &weiter, &NEU())
            .unwrap(),
    );
    assert_eq!(zweiter["bereit"], true, "{zweiter}");
    let text = fs::read_to_string(d.path().join(out["datei"].as_str().unwrap())).unwrap();
    let kreis = text.replace(KNOTEN, zweiter["id"].as_str().unwrap());
    let v = json(
        &w.text_schreiben(
            Art::Knoten,
            Ziel::Eingang,
            &kreis,
            &aendern(out["stand"].as_str().unwrap()),
        )
        .unwrap_err(),
    );
    assert!(v["befunde"].to_string().contains("Zyklus"), "{v}");

    for (fehlt, wort) in [
        ("aussage: Ein Satz.\n", "aussage"),
        ("art: formel\n", "art"),
    ] {
        let v = json(
            &w.text_schreiben(
                Art::Knoten,
                Ziel::Eingang,
                &knoten_text().replace(fehlt, ""),
                &NEU(),
            )
            .unwrap_err(),
        );
        assert!(v["befunde"].to_string().contains(wort), "{v}");
    }
    // The id of a confirmed node is not free.
    let bestaetigt = format!("---\nid: {KNOTEN}\n{}", &knoten_text()[4..]);
    assert!(w
        .text_schreiben(Art::Knoten, Ziel::Eingang, &bestaetigt, &NEU())
        .unwrap_err()
        .contains("gehört schon"));
}

#[test]
fn applets_come_as_a_whole_or_not_at_all() {
    let (d, w) = beispiel();
    let m = meta(d.path(), "neu", 1);
    let vorher = abbild(d.path());
    let fehler = w
        .applet_schreiben(
            Ziel::Vault,
            "neu",
            &m,
            "var x = fetch('https://x');\n",
            &NEU(),
        )
        .unwrap_err();
    assert!(
        json(&fehler)["befunde"]
            .to_string()
            .contains("applet.sandbox"),
        "{fehler}"
    );
    assert_eq!(abbild(d.path()), vorher);

    let out = json(
        &w.applet_schreiben(Ziel::Vault, "neu", &m, CODE, &NEU())
            .unwrap(),
    );
    assert_eq!(out["gespeichert"], true, "{out}");
    assert_eq!(out["datei"], "applets/neu/");
    assert_eq!(
        fs::read_to_string(d.path().join("applets/neu/applet.js")).unwrap(),
        CODE
    );
    assert!(lektion::lade_applet(&d.path().join("applets/neu")).is_ok());
    let namen: Vec<_> = fs::read_dir(d.path().join("applets"))
        .unwrap()
        .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
        .collect();
    assert!(!namen.iter().any(|n| n.starts_with('.')), "{namen:?}");

    // A new version needs the explicit request and a higher number.
    let stand = out["stand"].as_str().unwrap();
    assert!(w
        .applet_schreiben(Ziel::Vault, "neu", &m, CODE, &NEU())
        .unwrap_err()
        .contains("still"));
    let v = json(
        &w.applet_schreiben(Ziel::Vault, "neu", &m, CODE, &aendern(stand))
            .unwrap_err(),
    );
    assert!(v["befunde"].to_string().contains("applet.version"), "{v}");
    let m2 = meta(d.path(), "neu", 2);
    let out = json(
        &w.applet_schreiben(Ziel::Vault, "neu", &m2, CODE, &aendern(stand))
            .unwrap(),
    );
    assert_eq!(out["aktion"], "geaendert", "{out}");
    assert!(
        out["vorher"].as_str().unwrap().contains("neu-meta.json"),
        "{out}"
    );

    assert!(w
        .applet_schreiben(Ziel::Vault, "../x", &m, CODE, &NEU())
        .is_err());
    assert!(w
        .applet_schreiben(Ziel::Vault, "Neu", &m, CODE, &NEU())
        .is_err());
}

#[test]
fn new_applet_cleans_staging_dir_on_success_and_rename_conflict() {
    let (d, w) = beispiel();
    let m = meta(d.path(), "konflikt", 1);

    // A non-empty target folder without meta.json/applet.js makes the atomic directory rename fail;
    // the staging folder `.neu-<key>` must be cleaned up and the existing file left untouched.
    let ziel = d.path().join("applets/konflikt");
    fs::create_dir_all(&ziel).unwrap();
    fs::write(ziel.join("fremd.txt"), "bleibt").unwrap();
    let err = w
        .applet_schreiben(Ziel::Vault, "konflikt", &m, CODE, &NEU())
        .unwrap_err();
    assert!(err.contains("Fehler (Schreiben):"), "{err}");
    assert!(!d.path().join("applets/.neu-konflikt").exists());
    assert_eq!(
        fs::read_to_string(ziel.join("fremd.txt")).unwrap(),
        "bleibt"
    );

    // A leftover staging folder from an earlier crash must not block creating a new applet.
    let m_ok = meta(d.path(), "frisch", 1);
    let alt_bau = d.path().join("applets/.neu-frisch");
    fs::create_dir_all(&alt_bau).unwrap();
    fs::write(alt_bau.join("alt.txt"), "rest").unwrap();
    let out = json(
        &w.applet_schreiben(Ziel::Vault, "frisch", &m_ok, CODE, &NEU())
            .unwrap(),
    );
    assert_eq!(out["gespeichert"], true, "{out}");
    assert!(!alt_bau.exists());
    assert!(!d.path().join("applets/frisch/alt.txt").exists());
    assert_eq!(
        fs::read_to_string(d.path().join("applets/frisch/applet.js")).unwrap(),
        CODE
    );
}

fn png(breite: u32) -> Vec<u8> {
    let mut b = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR".to_vec();
    b.extend(breite.to_be_bytes());
    b.extend(100u32.to_be_bytes());
    b
}

fn base64(bytes: &[u8]) -> String {
    const ZEICHEN: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    bytes
        .chunks(3)
        .flat_map(|c| {
            let n = (u32::from(c[0]) << 16)
                | (u32::from(*c.get(1).unwrap_or(&0)) << 8)
                | u32::from(*c.get(2).unwrap_or(&0));
            (0..=c.len()).map(move |i| ZEICHEN[((n >> (18 - 6 * i)) & 63) as usize] as char)
        })
        .collect()
}

#[test]
fn images_are_checked_before_they_are_stored() {
    let (d, w) = beispiel();
    let out = json(
        &w.bild_schreiben("anhang/neu/skizze.svg", Some(SVG), None, &NEU())
            .unwrap(),
    );
    assert_eq!(out["gespeichert"], true, "{out}");
    assert_eq!(out["einbinden"], "![Beschreibung](anhang/neu/skizze.svg)");
    assert_eq!(
        fs::read_to_string(d.path().join("anhang/neu/skizze.svg")).unwrap(),
        SVG
    );

    let raster = base64(&png(640));
    let out = json(
        &w.bild_schreiben("anhang/foto.png", None, Some(&raster), &NEU())
            .unwrap(),
    );
    assert_eq!(out["pixel"]["breite"], 640);
    assert_eq!(
        fs::read(d.path().join("anhang/foto.png")).unwrap(),
        png(640)
    );

    let vorher = abbild(d.path());
    let zu_breit = base64(&png(bruecke::MAX_BILD_KANTE + 1));
    let jpg_gelogen = base64(&png(10));
    for (pfad, svg, b64, teil) in [
        ("bilder/a.svg", Some(SVG), None, "anhang"),
        ("anhang/../vault.svg", Some(SVG), None, ".."),
        ("anhang/A.svg", Some(SVG), None, "a-z"),
        ("anhang/a b.svg", Some(SVG), None, "Leerzeichen"),
        ("anhang/a.gif", None, Some(raster.as_str()), "Endungen"),
        ("anhang/a.png", Some(SVG), None, "`svg` passt nur"),
        (
            "anhang/a.svg",
            Some("<svg xmlns=\"http://www.w3.org/2000/svg\"><script>x</script></svg>"),
            None,
            "<script>",
        ),
        ("anhang/con/a.svg", Some(SVG), None, "reservierter"),
        ("anhang/con.txt.svg", Some(SVG), None, "reservierter"),
        ("anhang/NUL.svg", Some(SVG), None, "a-z"),
        ("anhang/a.png", None, Some("@@@"), "Base64"),
        ("anhang/a.png", None, None, "Genau eines"),
        ("anhang/a.png", None, Some(zu_breit.as_str()), "Pixel"),
        (
            "anhang/a.jpg",
            None,
            Some(jpg_gelogen.as_str()),
            "kein JPEG",
        ),
    ] {
        let fehler = w.bild_schreiben(pfad, svg, b64, &NEU()).unwrap_err();
        assert!(fehler.contains(teil), "{pfad}: {fehler}");
    }
    assert_eq!(abbild(d.path()), vorher);

    // Replacing needs the request and the state.
    assert!(w
        .bild_schreiben("anhang/neu/skizze.svg", Some(SVG), None, &NEU())
        .unwrap_err()
        .contains("still"));
    let stand = bruecke::stand(SVG.as_bytes());
    let anders = SVG.replace("M0 0", "M1 1");
    let out = json(
        &w.bild_schreiben(
            "anhang/neu/skizze.svg",
            Some(&anders),
            None,
            &aendern(&stand),
        )
        .unwrap(),
    );
    assert_eq!(out["aktion"], "geaendert");
    assert_eq!(
        bruecke::spur_lesen(&w.vault, 1).unwrap()[0]
            .stand_vorher
            .as_deref(),
        Some(stand.as_str())
    );
}

#[test]
fn the_file_name_can_never_be_chosen_by_the_text() {
    let (d, w) = beispiel();
    for titel in [
        "../../vault",
        "..\\..\\x",
        "C:\\x",
        ".lern/mcp",
        "CON",
        "/etc/passwd",
    ] {
        let text = notiz_text().replace("Freie Notiz", &format!("'{titel}'"));
        let out = json(
            &w.text_schreiben(Art::Notiz, Ziel::Vault, &text, &NEU())
                .unwrap(),
        );
        let datei = out["datei"].as_str().unwrap();
        let name = datei.strip_prefix("notizen/").unwrap();
        assert!(!name.contains(['/', '\\', ':']), "{datei}");
        assert!(d.path().join(datei).is_file());
    }
}

#[test]
fn symlinks_are_not_followed() {
    let (d, w) = beispiel();
    let draussen = tempfile::tempdir().unwrap();
    let link = d.path().join("anhang/raus");
    #[cfg(unix)]
    let ok = std::os::unix::fs::symlink(draussen.path(), &link).is_ok();
    #[cfg(windows)]
    let ok = std::process::Command::new("cmd")
        .args(["/C", "mklink", "/J"])
        .arg(link.to_string_lossy().replace('/', "\\"))
        .arg(draussen.path().to_string_lossy().replace('/', "\\"))
        .output()
        .is_ok_and(|o| o.status.success());
    if !ok {
        eprintln!("Verknüpfungen nicht erlaubt, Test übersprungen");
        return;
    }
    assert!(w
        .bild_schreiben("anhang/raus/a.svg", Some(SVG), None, &NEU())
        .is_err());
    assert_eq!(fs::read_dir(draussen.path()).unwrap().count(), 0);
}

#[test]
fn a_file_in_the_way_stops_the_write_without_a_trace() {
    let (d, w) = beispiel();
    fs::remove_dir_all(d.path().join("anhang")).unwrap();
    schreibe(d.path(), "anhang", "eine Datei statt eines Ordners");
    assert!(w
        .bild_schreiben("anhang/a.svg", Some(SVG), None, &NEU())
        .is_err());
    assert!(bruecke::spur_lesen(&w.vault, 1).unwrap().is_empty());
}

#[test]
fn herkunft_counts_by_its_key() {
    let (d, w) = beispiel();
    // The app locks an object as soon as the key is there, whatever stands behind it.
    for wert in ["herkunft: 1", "herkunft:", "herkunft: \"\"", "herkunft: x"] {
        let text = thema_text().replace("nr: 1", &format!("nr: 1\n{wert}"));
        let v = json(
            &w.text_schreiben(Art::Thema, Ziel::Vault, &text, &NEU())
                .unwrap_err(),
        );
        assert!(
            v["befunde"].to_string().contains("lektion.herkunft"),
            "{wert}: {v}"
        );
    }
    for wert in ["herkunft: 1", "herkunft:", "herkunft: \"\""] {
        let id = Id::new();
        let text = format!("---\nid: {id}\n{}", &thema_text()[4..])
            .replace("nr: 1", &format!("nr: 1\n{wert}"));
        schreibe(d.path(), &format!("{FACH_ORDNER}/themen/{id}-x.md"), &text);
        let ohne = text.replace(&format!("{wert}\n"), "");
        let stand = bruecke::stand(text.as_bytes());
        let fehler = w
            .text_schreiben(Art::Thema, Ziel::Vault, &ohne, &aendern(&stand))
            .unwrap_err();
        assert!(fehler.contains("Import"), "{wert}: {fehler}");
    }
}

#[test]
fn ids_stand_exactly_as_they_print() {
    let (d, w) = beispiel();
    let vorher = abbild(d.path());
    let id = Id::new().to_string();
    for falsch in [id.to_lowercase(), format!("'{id} '"), format!("' {id}'")] {
        let text = format!("---\nid: {falsch}\n{}", &notiz_text()[4..]);
        let v = json(
            &w.text_schreiben(Art::Notiz, Ziel::Vault, &text, &NEU())
                .unwrap_err(),
        );
        assert_eq!(v["gespeichert"], false, "{falsch}");
        assert!(
            v["befunde"].to_string().contains("üblichen Form"),
            "{falsch}: {v}"
        );
    }
    // A confirmed object cannot be doubled under a spelling the index does not find.
    let gleich = format!(
        "---\nid: {}\n{}",
        KNOTEN.to_lowercase(),
        &knoten_text()[4..]
    );
    assert!(w
        .text_schreiben(Art::Knoten, Ziel::Eingang, &gleich, &NEU())
        .is_err());
    // References are compared as text too.
    for text in [
        thema_text().replace(FACH, &FACH.to_lowercase()),
        karte_text().replace(THEMA, &THEMA.to_lowercase()),
        format!("---\ntyp: notiz\nschema: 1\ntitel: N\nthemen: ['{THEMA} ']\n---\n"),
    ] {
        let art = match text.contains("typ: thema") {
            true => Art::Thema,
            false if text.contains("typ: karte") => Art::Karte,
            false => Art::Notiz,
        };
        let v = json(
            &w.text_schreiben(art, Ziel::Vault, &text, &NEU())
                .unwrap_err(),
        );
        assert!(v["befunde"].to_string().contains("üblichen Form"), "{v}");
    }
    assert_eq!(abbild(d.path()), vorher);
}

#[test]
fn names_windows_keeps_are_no_applet_keys() {
    let (d, w) = beispiel();
    for key in ["nul", "con", "com1", "lpt9", "aux"] {
        let m = meta(d.path(), key, 1);
        let fehler = w
            .applet_schreiben(Ziel::Vault, key, &m, CODE, &NEU())
            .unwrap_err();
        assert!(fehler.contains("ungültig"), "{key}: {fehler}");
    }
    let m = meta(d.path(), "console", 1);
    assert!(w
        .applet_schreiben(Ziel::Vault, "console", &m, CODE, &NEU())
        .is_ok());
}

#[test]
fn the_limit_is_for_what_is_stored() {
    let (d, w) = beispiel();
    let kopf = notiz_text();
    // Fits as sent, but `id` and `quelle` push it over: it could never be read back.
    let knapp = format!("{kopf}{}\n", "x".repeat(bruecke::MAX_TEXT - kopf.len() - 1));
    assert_eq!(knapp.len(), bruecke::MAX_TEXT);
    let fehler = w
        .text_schreiben(Art::Notiz, Ziel::Vault, &knapp, &NEU())
        .unwrap_err();
    assert!(fehler.contains("256 KiB"), "{fehler}");
    // At the limit once they are in: stored, and readable.
    let platz = "id: 01JC8Z5Q6V3T9X0M2K4N7R8S1A\nquelle: mcp\n".len();
    let passt = format!(
        "{kopf}{}\n",
        "x".repeat(bruecke::MAX_TEXT - kopf.len() - platz - 1)
    );
    let out = json(
        &w.text_schreiben(Art::Notiz, Ziel::Vault, &passt, &NEU())
            .unwrap(),
    );
    let datei = out["datei"].as_str().unwrap();
    assert_eq!(
        fs::metadata(d.path().join(datei)).unwrap().len() as usize,
        bruecke::MAX_TEXT
    );
    assert!(w.lies(None, Some(datei)).is_ok());
    // CRLF that shrinks below the limit is no reason to refuse.
    let crlf = format!(
        "---\r\ntyp: notiz\r\nschema: 1\r\ntitel: Lang\r\n---\r\n{}",
        "ab\r\n".repeat(bruecke::MAX_TEXT / 4 + 100)
    );
    assert!(crlf.len() > bruecke::MAX_TEXT);
    let kurz = crlf.replace("\r\n", "\n");
    assert!(kurz.len() < bruecke::MAX_TEXT);
    assert!(w
        .text_schreiben(Art::Notiz, Ziel::Vault, &crlf, &NEU())
        .is_ok());
}

/// Makes the next line of the trail impossible: a file where its folder belongs.
fn spur_kaputt(d: &Path) {
    let ordner = d.join(bruecke::SPUR_ORDNER);
    if ordner.exists() {
        fs::remove_dir_all(&ordner).unwrap();
    }
    schreibe(d, bruecke::SPUR_ORDNER, "eine Datei statt eines Ordners");
}

#[test]
fn without_a_trail_every_write_is_taken_back() {
    let (d, w) = beispiel();
    let feedback = "01JD0000000000000000000001";
    schreibe(
        d.path(),
        &format!("eingang/feedback/{feedback}-x.md"),
        &format!("---\nid: {feedback}\ntyp: feedback\nschema: 1\ntitel: T\nerstellt: 2026-10-30T09:00:00+01:00\n---\nT\n"),
    );
    schreibe(
        d.path(),
        "ideen.md",
        "---\nid: 01JD0000000000000000000010\ntyp: ideen\nschema: 1\ntitel: Ideen\n---\n",
    );
    // Things to change, while the trail still works.
    let thema = json(
        &w.text_schreiben(Art::Thema, Ziel::Vault, &thema_text(), &NEU())
            .unwrap(),
    );
    let m1 = meta(d.path(), "neu", 1);
    let applet = json(
        &w.applet_schreiben(Ziel::Vault, "neu", &m1, CODE, &NEU())
            .unwrap(),
    );
    let bild = json(
        &w.bild_schreiben("anhang/alt.svg", Some(SVG), None, &NEU())
            .unwrap(),
    );

    spur_kaputt(d.path());
    let vorher = abbild(d.path());
    let mut faelle = alle_schreibaktionen(&w, d.path(), &NEU());
    faelle.pop(); // the idea comes again below with a file that exists
    faelle.drain(12..14); // the applets: one exists, one is refused, neither reaches the trail
    let text = fs::read_to_string(d.path().join(thema["datei"].as_str().unwrap())).unwrap();
    faelle.push(w.text_schreiben(
        Art::Thema,
        Ziel::Vault,
        &text.replace("Text.", "Neu."),
        &aendern(thema["stand"].as_str().unwrap()),
    ));
    faelle.push(w.applet_schreiben(
        Ziel::Vault,
        "neu",
        &meta(d.path(), "neu", 2),
        CODE,
        &aendern(applet["stand"].as_str().unwrap()),
    ));
    faelle.push(w.applet_schreiben(
        Ziel::Vault,
        "ganz-neu",
        &meta(d.path(), "ganz-neu", 1),
        CODE,
        &NEU(),
    ));
    faelle.push(w.bild_schreiben(
        "anhang/alt.svg",
        Some(&SVG.replace("M0 0", "M1 1")),
        None,
        &aendern(bild["stand"].as_str().unwrap()),
    ));
    faelle.push(w.feedback_beantworten(feedback, "erledigt", Some("Ja."), &NEU()));
    faelle.push(w.idee_vorschlagen("Idee", "x", None, &NEU()));
    assert_eq!(faelle.len(), 20);
    for r in faelle {
        let fehler = r.unwrap_err();
        assert!(fehler.contains("Spur"), "{fehler}");
        assert!(fehler.contains("zurückgenommen"), "{fehler}");
    }
    assert_eq!(abbild(d.path()), vorher, "kein Rest im Vault");
    let namen: Vec<_> = fs::read_dir(d.path().join("applets"))
        .unwrap()
        .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
        .collect();
    assert!(!namen.iter().any(|n| n == "ganz-neu"), "{namen:?}");

    // A proposal in a vault without `ideen.md` is taken back as a whole file.
    fs::remove_file(d.path().join("ideen.md")).unwrap();
    assert!(w.idee_vorschlagen("Idee", "x", None, &NEU()).is_err());
    assert!(!d.path().join("ideen.md").exists());
}

#[test]
fn a_failed_taking_back_says_what_stayed() {
    let d = tempfile::tempdir().unwrap();
    let datei = d.path().join("a.md");
    fs::write(&datei, "fremd").unwrap();
    // Someone else wrote in between: their text stays, and the answer says so.
    let grund = zuruecknehmen(&datei, b"meins", Some(b"alt")).unwrap_err();
    assert!(grund.contains("geändert"), "{grund}");
    assert_eq!(fs::read_to_string(&datei).unwrap(), "fremd");
    let text = spur_gescheitert("kaputt", &[format!("a.md ({grund})")]);
    assert!(
        text.contains("a.md") && text.contains("liegen geblieben"),
        "{text}"
    );
    assert!(!text.contains("nichts geändert"), "{text}");
    assert!(spur_gescheitert("kaputt", &[]).contains("zurückgenommen"));

    fs::write(&datei, "meins").unwrap();
    zuruecknehmen(&datei, b"meins", Some(b"alt")).unwrap();
    assert_eq!(fs::read_to_string(&datei).unwrap(), "alt");
    fs::write(&datei, "meins").unwrap();
    zuruecknehmen(&datei, b"meins", None).unwrap();
    assert!(!datei.exists());
}

#[test]
fn the_first_file_goes_back_when_the_second_one_fails() {
    let d = tempfile::tempdir().unwrap();
    let meta_pfad = d.path().join("meta.json");
    let scheitert = |pfad: &Path, inhalt: &[u8]| {
        if pfad.ends_with("applet.js") {
            return Err("voll".to_string());
        }
        fs::write(pfad, inhalt).map_err(|e| e.to_string())
    };
    // There was no meta.json before: it must not stay.
    let dateien: [Datei; 2] = [
        ("meta.json", b"neu", None),
        ("applet.js", b"code", Some(b"alt")),
    ];
    let (fehler, liegen) = alle_oder_keine(d.path(), &dateien, scheitert).unwrap_err();
    assert_eq!(fehler, "voll");
    assert!(liegen.is_empty(), "{liegen:?}");
    assert!(!meta_pfad.exists());
    // There was one: it comes back.
    fs::write(&meta_pfad, "alt").unwrap();
    let dateien: [Datei; 2] = [
        ("meta.json", b"neu", Some(b"alt")),
        ("applet.js", b"code", None),
    ];
    assert!(alle_oder_keine(d.path(), &dateien, scheitert).is_err());
    assert_eq!(fs::read_to_string(&meta_pfad).unwrap(), "alt");
    // The file the write replaces is read once more: the app does not take the lock.
    assert!(noch_dieselbe(&meta_pfad, "meta.json", b"alt").is_ok());
    assert!(noch_dieselbe(&meta_pfad, "meta.json", b"anders")
        .unwrap_err()
        .contains("gerade geändert"));
}

/// Two servers on one vault, as with two stdio clients: one change wins, the other one learns
/// that it built on an old version. No lost update, whatever the order.
#[test]
fn two_instances_cannot_both_replace_one_version() {
    let (d, w) = beispiel();
    let w2 = Werkzeuge::new(lern_core::Vault::open(d.path()).unwrap());
    let erst = json(
        &w.text_schreiben(Art::Thema, Ziel::Vault, &thema_text(), &NEU())
            .unwrap(),
    );
    let datei = erst["datei"].as_str().unwrap().to_string();
    let mut stand = erst["stand"].as_str().unwrap().to_string();
    for runde in 0..6 {
        let text = fs::read_to_string(d.path().join(&datei)).unwrap();
        let a = text.replace("Text", &format!("Text a{runde}"));
        let b = text.replace("Text", &format!("Text b{runde}"));
        let (ra, rb) = std::thread::scope(|s| {
            let ta = s.spawn(|| w.text_schreiben(Art::Thema, Ziel::Vault, &a, &aendern(&stand)));
            let tb = s.spawn(|| w2.text_schreiben(Art::Thema, Ziel::Vault, &b, &aendern(&stand)));
            (ta.join().unwrap(), tb.join().unwrap())
        });
        let (sieger, verlierer) = match (ra, rb) {
            (Ok(s), Err(v)) | (Err(v), Ok(s)) => (s, v),
            (a, b) => panic!("genau einer gewinnt: {a:?} {b:?}"),
        };
        assert!(verlierer.contains("hat sich geändert"), "{verlierer}");
        stand = json(&sieger)["stand"].as_str().unwrap().to_string();
    }
    // Rules that look at the whole vault hold across instances too.
    let fach =
        |nr: u32| format!("---\ntyp: fach\nschema: 1\ntitel: Fach {nr}\nkurz: gleich\n---\n");
    let (ra, rb) = std::thread::scope(|s| {
        let ta = s.spawn(|| w.text_schreiben(Art::Fach, Ziel::Vault, &fach(1), &NEU()));
        let tb = s.spawn(|| w2.text_schreiben(Art::Fach, Ziel::Vault, &fach(2), &NEU()));
        (ta.join().unwrap(), tb.join().unwrap())
    });
    assert!(ra.is_ok() != rb.is_ok(), "{ra:?} {rb:?}");
}

fn fach_notiz() -> String {
    format!("---\ntyp: notiz\nschema: 1\ntitel: Zum Fach\nfach: {FACH}\n---\nText.\n")
}

#[test]
fn a_note_goes_to_the_folder_of_its_subject_and_can_be_changed_there() {
    let (d, w) = beispiel();
    let vorher = json(
        &w.text_schreiben(Art::Notiz, Ziel::Vault, &fach_notiz(), &NEU())
            .unwrap(),
    );
    let datei = vorher["datei"].as_str().unwrap();
    assert_eq!(
        datei.matches('/').count(),
        1,
        "no folder carries it: {datei}"
    );

    let ordner =
        format!("---\nid: {KNOTEN}\ntyp: ordner\nschema: 1\ntitel: M\nfach: {FACH}\n---\n");
    schreibe(d.path(), "notizen/Mechanik/ordner.md", &ordner);
    let neu = json(
        &w.text_schreiben(Art::Notiz, Ziel::Vault, &fach_notiz(), &NEU())
            .unwrap(),
    );
    let datei = neu["datei"].as_str().unwrap();
    assert!(datei.starts_with("notizen/Mechanik/"), "{datei}");

    // Without a subject it stays at the top; the bridge never touches the description.
    let frei = json(
        &w.text_schreiben(Art::Notiz, Ziel::Vault, &notiz_text(), &NEU())
            .unwrap(),
    );
    assert_eq!(frei["datei"].as_str().unwrap().matches('/').count(), 1);
    assert_eq!(
        fs::read_to_string(d.path().join("notizen/Mechanik/ordner.md")).unwrap(),
        ordner
    );

    // A note the learner moved stays where it is and can still be changed.
    let text = fs::read_to_string(d.path().join(datei)).unwrap();
    let out = json(
        &w.text_schreiben(
            Art::Notiz,
            Ziel::Vault,
            &text.replace("Text.", "Neu."),
            &aendern(neu["stand"].as_str().unwrap()),
        )
        .unwrap(),
    );
    assert_eq!(out["datei"].as_str(), Some(datei), "{out}");
}

#[test]
fn a_model_writes_short_links_and_the_file_has_the_long_ones() {
    let (d, w) = beispiel();
    let text = format!("---\ntyp: notiz\nschema: 1\ntitel: Mit Link\nknoten: [{KNOTEN}]\n---\nSiehe [[{KNOTEN}|Knoten]].\n");
    let out = json(
        &w.text_schreiben(Art::Notiz, Ziel::Vault, &text, &NEU())
            .unwrap(),
    );
    assert_eq!(out["gespeichert"], true, "{out}");
    let gespeichert = fs::read_to_string(d.path().join(out["datei"].as_str().unwrap())).unwrap();
    assert!(
        gespeichert.contains(&format!("[[{KNOTEN}-")),
        "{gespeichert}"
    );
    assert!(gespeichert.contains("|Knoten]]."), "{gespeichert}");
    assert_eq!(
        out["stand"].as_str().unwrap(),
        bruecke::stand(gespeichert.as_bytes())
    );
}

#[test]
fn priority_and_uni_stay_with_the_learner() {
    let (d, w) = beispiel();
    for feld in [
        "prio: hoch
",
        "uni: true
",
    ] {
        let neu = format!(
            "---
typ: fach
schema: 1
titel: Sterne
{feld}---
"
        );
        let v = json(
            &w.text_schreiben(Art::Fach, Ziel::Vault, &neu, &Wunsch::default())
                .unwrap_err(),
        );
        assert!(v["befunde"].to_string().contains("setzt der Nutzer"), "{v}");
    }

    let id = "01M61H2E0000000000000000F1";
    let text = format!(
        "---
id: {id}
typ: fach
schema: 1
titel: Optik
prio: hoch
uni: true
---
"
    );
    schreibe(d.path(), &format!("faecher/{id}-optik/fach.md"), &text);
    let stand = bruecke::stand(text.as_bytes());

    // Left out, changed or set: only the same lines go through.
    for neu in [
        text.replace(
            "prio: hoch
",
            "",
        ),
        text.replace(
            "prio: hoch
",
            "prio: niedrig
",
        ),
        text.replace(
            "uni: true
",
            "",
        ),
    ] {
        let v = json(
            &w.text_schreiben(Art::Fach, Ziel::Vault, &neu, &aendern(&stand))
                .unwrap_err(),
        );
        assert!(
            v["befunde"]
                .to_string()
                .contains("muss bei einer Änderung bleiben"),
            "{v}"
        );
    }
    let neu = text.replace("Optik", "Optik 2");
    let v = json(
        &w.text_schreiben(Art::Fach, Ziel::Vault, &neu, &aendern(&stand))
            .unwrap(),
    );
    assert_eq!(v["gespeichert"], true, "{v}");
}

#[test]
fn a_reading_plan_lands_beside_the_subject_and_the_app_reads_it() {
    let (d, w) = beispiel();
    let out = json(
        &w.text_schreiben(Art::Leseplan, Ziel::Vault, &leseplan_text(), &NEU())
            .unwrap(),
    );
    assert_eq!(out["gespeichert"], true, "{out}");
    let datei = format!("{FACH_ORDNER}/leseplan.md");
    assert_eq!(out["datei"], datei.as_str());
    assert!(d.path().join(&datei).is_file());

    let plan = lern_core::leseplan::lies(&w.vault, FACH).unwrap().unwrap();
    assert_eq!(plan.naechster.as_deref(), Some("1"));
    assert_eq!(plan.abschnitte[0].themen[0].id, THEMA);

    // `faecher` names it, and `lies` reads it by path and by id.
    let f = json(&w.faecher().unwrap());
    assert_eq!(f["faecher"][0]["leseplan"], datei.as_str());
    let per_pfad = json(&w.lies(None, Some(&datei)).unwrap());
    assert_eq!(per_pfad["typ"], "leseplan");
    assert_eq!(per_pfad["stand"], out["stand"]);
    let id = out["id"].as_str().unwrap();
    assert_eq!(
        json(&w.lies(Some(id), None).unwrap())["pfad"],
        datei.as_str()
    );

    assert_eq!(
        bruecke::spur_lesen(&w.vault, 5).unwrap()[0].werkzeug,
        "leseplan_schreiben"
    );
}

#[test]
fn a_subject_has_one_plan_and_a_change_names_its_state() {
    let (d, w) = beispiel();
    let out = json(
        &w.text_schreiben(Art::Leseplan, Ziel::Vault, &leseplan_text(), &NEU())
            .unwrap(),
    );
    let stand = out["stand"].as_str().unwrap();
    let id = out["id"].as_str().unwrap();
    let datei = format!("{FACH_ORDNER}/leseplan.md");
    let vorher = fs::read_to_string(d.path().join(&datei)).unwrap();

    // A second one with a new id: the answer says how to change the first.
    let fehler = w
        .text_schreiben(Art::Leseplan, Ziel::Vault, &leseplan_text(), &NEU())
        .unwrap_err();
    assert!(fehler.contains("schon einen Leseplan"), "{fehler}");
    assert!(fehler.contains(stand), "{fehler}");

    let gekuerzt = format!(
        "---\nid: {id}\ntyp: leseplan\nschema: 1\ntitel: Skript\nfach: {FACH}\nabschnitte:\n- nr: '1'\n  titel: Eins, neu\n---\n"
    );
    let fehler = w
        .text_schreiben(Art::Leseplan, Ziel::Vault, &gekuerzt, &NEU())
        .unwrap_err();
    assert!(fehler.contains("aendern"), "{fehler}");
    assert!(w
        .text_schreiben(Art::Leseplan, Ziel::Vault, &gekuerzt, &aendern("alt"))
        .is_err());
    assert_eq!(fs::read_to_string(d.path().join(&datei)).unwrap(), vorher);

    let neu = json(
        &w.text_schreiben(Art::Leseplan, Ziel::Vault, &gekuerzt, &aendern(stand))
            .unwrap(),
    );
    assert_eq!(neu["ersetzt"], true, "{neu}");
    assert!(neu["vorher"]
        .as_str()
        .unwrap()
        .starts_with("papierkorb/mcp/"));
    assert!(neu["befunde"][0]["text"]
        .as_str()
        .unwrap()
        .contains("Abschnitt `2` fehlt"));

    // The file stays with its subject.
    let anderes = gekuerzt.replace(FACH, "01M61H2CE45YKR6N0PCTWSMM3D");
    assert!(w
        .text_schreiben(
            Art::Leseplan,
            Ziel::Vault,
            &anderes,
            &aendern(neu["stand"].as_str().unwrap())
        )
        .is_err());
}

#[test]
fn a_reading_plan_is_refused_before_anything_is_written() {
    let (d, w) = beispiel();
    let anderes = "01M61H2CE45YKR6N0PCTWSMM3E";
    let fremd = "01M61H2CE45YKR6N0PCTWSMM3F";
    schreibe(
        d.path(),
        &format!("faecher/{anderes}-x/fach.md"),
        &format!("---\nid: {anderes}\ntyp: fach\nschema: 1\ntitel: X\n---\n"),
    );
    schreibe(
        d.path(),
        &format!("faecher/{anderes}-x/themen/{fremd}-t.md"),
        &format!("---\nid: {fremd}\ntyp: thema\nschema: 1\ntitel: T\nfach: {anderes}\n---\n"),
    );
    let kopf = format!("---\ntyp: leseplan\nschema: 1\ntitel: Skript\nfach: {FACH}\nabschnitte:\n");
    let vorher = abbild(d.path());
    for (text, teil) in [
        (
            format!("{kopf}- nr: '1'\n  titel: A\n  link: tool.exe\n---\n"),
            "`link`",
        ),
        (
            format!("{kopf}- nr: 1.10\n  titel: A\n---\n"),
            "Anführungszeichen",
        ),
        (
            format!("{kopf}- nr: '1'\n  titel: A\n  themen: [{LEKTION}]\n---\n"),
            "kein thema",
        ),
        (
            format!("{kopf}- nr: '1'\n  titel: A\n  themen: [{fremd}]\n---\n"),
            "anderen Fach",
        ),
        (
            "---\ntyp: leseplan\nschema: 1\ntitel: S\nabschnitte:\n- nr: '1'\n  titel: A\n---\n"
                .into(),
            "`fach` fehlt",
        ),
        (
            "---\ntyp: leseplan\nschema: 1\ntitel: S\nfach: 01M61H2CE45YKR6N0PCTWSMM3G\n---\n"
                .into(),
            "`abschnitte` fehlt",
        ),
    ] {
        let fehler = w
            .text_schreiben(Art::Leseplan, Ziel::Vault, &text, &NEU())
            .unwrap_err();
        assert!(fehler.contains(teil), "{teil}: {fehler}");
    }
    assert_eq!(abbild(d.path()), vorher);
    let unbekannt = format!("{kopf}- nr: '1'\n  titel: A\n  ziel: 3\nfeld: x\n---\n");
    let v = json(
        &w.text_schreiben(Art::Leseplan, Ziel::Vault, &unbekannt, &trocken())
            .unwrap(),
    );
    assert!(
        v["befunde"][0]["text"].as_str().unwrap().contains("`feld`"),
        "{v}"
    );

    let mit_notation = format!(
        "{kopf}- nr: '1'\n  titel: A\n  ziel: 3\nnotation:\n- symbol: '\\vec F'\n  nicht: ['\\mathbf F']\n---\n"
    );
    let v_not = json(
        &w.text_schreiben(Art::Leseplan, Ziel::Vault, &mit_notation, &trocken())
            .unwrap(),
    );
    assert!(
        v_not["befunde"].as_array().is_none_or(|b| b.is_empty()),
        "{v_not}"
    );

    let fehlerhaft = format!(
        "---\nid: 01M61H2CE45YKR6N0PCTWSMM3G\ntyp: leseplan\nschema: 1\ntitel: Skript\nfach: {FACH}\nabschnitte:\n- nr: '1'\n  titel: A\n  ziel: 3\nnotation:\n- bedeutung: Kraft\n---\n"
    );
    let err = w
        .text_schreiben(Art::Leseplan, Ziel::Vault, &fehlerhaft, &NEU())
        .unwrap_err();
    assert!(err.contains("`symbol` fehlt"), "{err}");
    let v_err = json(
        &w.text_schreiben(Art::Leseplan, Ziel::Vault, &fehlerhaft, &trocken())
            .unwrap_err(),
    );
    let notation_zeile = fehlerhaft
        .lines()
        .position(|z| z.starts_with("notation:"))
        .map(|i| i + 1)
        .unwrap();
    assert_eq!(
        v_err["befunde"][0]["zeile"].as_u64().unwrap() as usize,
        notation_zeile,
        "{v_err}"
    );
}

#[test]
fn what_the_app_reads_the_bridge_takes() {
    // Refused before FELDREGELN-KERN, shown by the app all along.
    let (_d, w) = beispiel();
    for feld in [
        "formelsammlung: A4-Zettel, Taschenrechner\n",
        "notenschluessel: [87, 75, 63, 0]\n",
        "datum: 2027-01-20T10:00\n",
    ] {
        let neu = format!("---\ntyp: fach\nschema: 1\ntitel: Sterne\n{feld}---\n");
        let v = json(
            &w.text_schreiben(Art::Fach, Ziel::Vault, &neu, &trocken())
                .unwrap(),
        );
        assert_eq!(v["fehler"], 0, "{feld}: {v}");
    }
}

#[test]
fn what_the_app_writes_the_bridge_takes() {
    use lern_core::angaben::{Hilfsmittel, Termin};
    use lern_core::{anlegen, bearbeiten, uebersicht};
    let (_d, w) = beispiel();
    let id = anlegen::fach_anlegen(&w.vault, "Sterne", true).unwrap();
    let tag = |s: &str| s.parse().unwrap();
    bearbeiten::setze_pruefungsdatum(&w.vault, &id, Some(tag("2027-01-20"))).unwrap();
    bearbeiten::setze_lernbeginn(&w.vault, &id, Some(tag("2026-10-01"))).unwrap();
    bearbeiten::setze_prio(&w.vault, &id, Some(uebersicht::Prio::Hoch)).unwrap();
    bearbeiten::setze_pruefer(&w.vault, &id, "Beispiel").unwrap();
    let h = Hilfsmittel {
        modus: Some("eigene".into()),
        text: Some("A4, Taschenrechner".into()),
    };
    bearbeiten::setze_hilfsmittel(&w.vault, &id, &h).unwrap();
    let termine = [Termin {
        datum: tag("2027-02-05"),
        text: Some("2. Antritt".into()),
    }];
    bearbeiten::setze_termine(&w.vault, &id, &termine).unwrap();
    bearbeiten::benenne_fach_um(&w.vault, &id, "Sterne und Galaxien").unwrap();

    let datei = uebersicht::fach_verzeichnis(&w.vault, &id)
        .unwrap()
        .unwrap()
        .join("fach.md");
    let text = fs::read_to_string(&datei).unwrap();
    let stand = bruecke::stand(text.as_bytes());
    let neu = format!("{text}Worum es geht.\n");
    let v = json(
        &w.text_schreiben(Art::Fach, Ziel::Vault, &neu, &aendern(&stand))
            .unwrap(),
    );
    assert_eq!(
        (v["fehler"].clone(), v["warnungen"].clone()),
        (json!(0), json!(0)),
        "{v}"
    );
    assert!(fs::read_to_string(&datei)
        .unwrap()
        .ends_with("Worum es geht.\n"));
}

#[test]
fn an_old_mistake_the_change_leaves_alone_is_only_a_warning() {
    let (d, w) = beispiel();
    let id = "01M61H2E0000000000000000F2";
    let text = format!("---\nid: {id}\ntyp: fach\nschema: 1\ntitel: Optik\nects: viele\n---\n");
    schreibe(d.path(), &format!("faecher/{id}-optik/fach.md"), &text);
    let stand = bruecke::stand(text.as_bytes());
    let neu = text.replace("titel: Optik", "titel: Optik I");
    let v = json(
        &w.text_schreiben(Art::Fach, Ziel::Vault, &neu, &aendern(&stand))
            .unwrap(),
    );
    assert_eq!(
        (v["fehler"].clone(), v["warnungen"].clone()),
        (json!(0), json!(1)),
        "{v}"
    );

    // Touching the field makes the mistake the text's own.
    let stand = v["stand"].as_str().unwrap().to_string();
    let neu = neu.replace("ects: viele", "ects: -1");
    let fehler = w
        .text_schreiben(Art::Fach, Ziel::Vault, &neu, &aendern(&stand))
        .unwrap_err();
    assert!(fehler.contains("`ects`"), "{fehler}");
}

/// 0.8.20, T2 (`docs/format/fach.md`): editing exam details via `fach_schreiben` logs
/// `angabe_geaendert` with `quelle: bruecke` in `journal/`.
#[test]
fn fach_schreiben_logs_changed_exam_details_with_bruecke() {
    let (d, w) = beispiel();
    w.vault().set_device("pc").unwrap();
    let id = "01M61H2E0000000000000000F3";
    let text =
        format!("---\nid: {id}\ntyp: fach\nschema: 1\ntitel: Optik\ntaschenrechner: false\n---\n");
    schreibe(d.path(), &format!("faecher/{id}-optik/fach.md"), &text);
    let stand = bruecke::stand(text.as_bytes());
    let neu = text.replace("taschenrechner: false", "taschenrechner: true");
    w.text_schreiben(Art::Fach, Ziel::Vault, &neu, &aendern(&stand))
        .unwrap();
    let ev = lern_core::log::read_all(&w.vault().path("journal"))
        .unwrap()
        .events;
    let zeile = ev
        .iter()
        .find(|e| e["art"] == lern_core::fachformat::ART_ANGABE_GEAENDERT)
        .expect("angabe_geaendert logged");
    assert_eq!(zeile["fach"], id);
    assert_eq!(zeile["feld"], "taschenrechner");
    assert_eq!(zeile["vorher"], false);
    assert_eq!(zeile["nachher"], true);
    assert_eq!(zeile["quelle"], "bruecke");
}

/// 0.8.21, G2b (`docs/format/fach.md`): switching the notation via `fach_schreiben` logs
/// `schalter_geaendert` with `quelle: bruecke`.
#[test]
fn fach_schreiben_logs_changed_switch_with_bruecke() {
    let (d, w) = beispiel();
    w.vault().set_device("pc").unwrap();
    let id = "01M61H2E0000000000000000F3";
    let text = format!("---\nid: {id}\ntyp: fach\nschema: 1\ntitel: Optik\n---\n");
    schreibe(d.path(), &format!("faecher/{id}-optik/fach.md"), &text);
    let stand = bruecke::stand(text.as_bytes());
    let neu = text.replace("titel: Optik\n", "titel: Optik\nnotation: eigen\n");
    w.text_schreiben(Art::Fach, Ziel::Vault, &neu, &aendern(&stand))
        .unwrap();
    let ev = lern_core::log::read_all(&w.vault().path("journal"))
        .unwrap()
        .events;
    let zeile = ev
        .iter()
        .find(|e| e["art"] == lern_core::fachformat::ART_SCHALTER_GEAENDERT)
        .expect("schalter_geaendert logged");
    assert_eq!(zeile["fach"], id);
    assert_eq!(zeile["feld"], "notation");
    assert!(zeile.get("vorher").is_none());
    assert_eq!(zeile["nachher"], "eigen");
    assert_eq!(zeile["quelle"], "bruecke");
}

#[test]
fn gueltige_felder_fuer_fach_karte_und_leseplan_ohne_warnung() {
    let (_d, w) = beispiel();

    let fach = "---\ntyp: fach\nschema: 1\ntitel: Optik\nfarbe: '#3a6ea5'\n---\n";
    let out_fach = json(
        &w.text_schreiben(Art::Fach, Ziel::Vault, fach, &trocken())
            .unwrap(),
    );
    assert_eq!(out_fach["warnungen"], 0, "{out_fach}");

    let karte = format!(
        "---\ntyp: karte\nschema: 1\ntitel: Frage\nart: mc\nfach: {FACH}\nthema: {THEMA}\n\
         eintippen: '42'\ntiefe: koennen\nbearbeitet: false\nbezug: {LEKTION}\n\
         bild_verdeckung:\n  bild_pfad: anhang/skizze.svg\n  felder:\n  - id: f1\n    x: 0.1\n    y: 0.1\n    breite: 0.2\n    hoehe: 0.2\n    loesung: Brennweite\n---\n\
         :::frage\nWas?\n\n- [ ] a\n- [x] b\n:::\n"
    );
    let out_karte = json(
        &w.text_schreiben(Art::Karte, Ziel::Vault, &karte, &trocken())
            .unwrap(),
    );
    assert_eq!(out_karte["warnungen"], 0, "{out_karte}");

    let leseplan = format!(
        "---\ntyp: leseplan\nschema: 1\ntitel: Skript\nfach: {FACH}\nrangfolge: [haupt.pdf]\n\
         abschnitte:\n- nr: '1'\n  titel: Eins\n  themen: [{THEMA}]\n---\n"
    );
    let out_plan = json(
        &w.text_schreiben(Art::Leseplan, Ziel::Vault, &leseplan, &trocken())
            .unwrap(),
    );
    assert_eq!(out_plan["warnungen"], 0, "{out_plan}");
}
