//! `lern pruefe` end to end: output format and exit code.

use std::path::{Path, PathBuf};
use std::process::{Command, Output};

use lern_core::Vault;

fn lern(args: &[&Path]) -> Output {
    Command::new(env!("CARGO_BIN_EXE_lern"))
        .arg("pruefe")
        .args(args)
        .output()
        .expect("lern runs")
}

fn stdout(o: &Output) -> String {
    String::from_utf8_lossy(&o.stdout).into_owned()
}

fn beispiel() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../docs/beispiel/vault")
}

const LEKTION: &str = "---
id: 01M61H2CRWABBTQCJQ6750P1X2
typ: lektion
schema: 1
titel: Test
fach: 01M61H2CE45YKR6N0PCTWSMM3C
---
Einleitung.

## Schritt {#s-eins}

Text.
";

const NAME: &str = "01M61H2CRWABBTQCJQ6750P1X2-test.md";

#[test]
fn example_vault_passes_without_findings() {
    let out = lern(&[&beispiel()]);
    let text = stdout(&out);
    assert!(out.status.success(), "{text}");
    assert!(
        text.contains("1 Lektion(en) und 3 Knoten geprüft: 0 Fehler, 0 Warnung(en)."),
        "{text}"
    );
    assert!(text.contains("1 Brett(er) geprüft."), "{text}");
}

#[test]
fn brett_zeige_prints_the_computed_state() {
    let out = Command::new(env!("CARGO_BIN_EXE_lern"))
        .args(["brett", "zeige", "01M75B3740M9S346Q3D25VT4F5", "--vault"])
        .arg(beispiel())
        .output()
        .expect("lern runs");
    let text = stdout(&out);
    assert!(out.status.success(), "{text}");
    assert!(text.contains("\"titel\": \"Brewster-Winkel\""), "{text}");
    assert!(text.contains("\"fremde\": []"), "{text}");
}

#[test]
fn errors_give_exit_code_1_and_point_at_the_line() {
    let dir = tempfile::tempdir().unwrap();
    let v = Vault::init(dir.path()).unwrap();
    let lektionen = v.path("faecher").join("x").join("lektionen");
    std::fs::create_dir_all(&lektionen).unwrap();
    let datei = lektionen.join("kaputt.md");
    std::fs::write(&datei, LEKTION.replace("{#s-eins}", "{#s-Eins}")).unwrap();
    // Not a lesson: must be skipped when checking a folder.
    std::fs::write(
        v.path("notizen").join("n.md"),
        "---\ntyp: notiz\n---\nText\n",
    )
    .unwrap();

    let out = lern(&[dir.path()]);
    let text = stdout(&out);
    assert_eq!(out.status.code(), Some(1), "{text}");
    let erwartet = format!("{}:10: Fehler: ungültige Schritt-ID", datei.display());
    assert!(text.contains(&erwartet), "{text}");
    // The fach does not exist in this vault, so the reference check found it.
    assert!(text.contains("gibt es im Vault nicht"), "{text}");
    assert!(!text.contains("n.md"), "{text}");
    assert!(
        text.contains("1 Lektion(en) und 0 Knoten geprüft"),
        "{text}"
    );
}

#[test]
fn broken_answers_and_fehlbilder_are_reported() {
    let dir = tempfile::tempdir().unwrap();
    let datei = dir.path().join("lektion.md");
    let frage = "## Frage {#s-frage}

:::frage
Wie lang?

```antwort
art: zahl
wert: 3.14
einheit: sek
```
:::

## Ausdruck {#s-ausdruck}

:::frage
Welche Frequenz?

```antwort
art: ausdruck
ausdruck: sqrt(D/m
symbole:
  D: N/m
  m: kg
einheit: s^-1
```
:::

## Fehlbild {#s-fehlbild}

:::frage
Wovon?

- [ ] a
- [x] b
:::

:::fehlbilder
- `1` (lesen): Wirklich?
:::
";
    std::fs::write(&datei, format!("{LEKTION}\n{frage}")).unwrap();
    let out = lern(&[&datei]);
    let text = stdout(&out);
    assert_eq!(out.status.code(), Some(1), "{text}");
    let pfad = datei.display();
    assert!(
        text.contains(&format!("{pfad}:19: Fehler: ```antwort: Einheit „sek“")),
        "{text}"
    );
    assert!(
        text.contains(&format!("{pfad}:31: Fehler: ```antwort: ")),
        "{text}"
    );
    assert!(
        text.contains(&format!("{pfad}:51: Fehler: Fehlbild `1`: ")),
        "{text}"
    );
}

#[test]
fn without_a_vault_references_are_skipped_with_a_warning() {
    let dir = tempfile::tempdir().unwrap();
    let datei = dir.path().join(NAME);
    std::fs::write(&datei, LEKTION).unwrap();
    let out = lern(&[&datei]);
    let text = stdout(&out);
    assert!(out.status.success(), "{text}");
    assert!(text.contains("kein Vault gefunden"), "{text}");
    assert!(text.contains("0 Fehler, 1 Warnung(en)"), "{text}");
}

#[test]
fn missing_path_fails() {
    let dir = tempfile::tempdir().unwrap();
    let out = lern(&[&dir.path().join("gibt-es-nicht.md")]);
    assert!(!out.status.success());
}

#[test]
fn every_md_in_a_lektionen_folder_is_checked() {
    let dir = tempfile::tempdir().unwrap();
    let lektionen = dir.path().join("lektionen");
    std::fs::create_dir_all(&lektionen).unwrap();
    // `typ` is missing: still a lesson by its folder, so the error shows up.
    let datei = lektionen.join(NAME);
    std::fs::write(&datei, LEKTION.replace("typ: lektion\n", "")).unwrap();
    let out = lern(&[dir.path()]);
    let text = stdout(&out);
    assert_eq!(out.status.code(), Some(1), "{text}");
    assert!(text.contains("`typ: lektion` fehlt"), "{text}");
    assert!(
        text.contains("1 Lektion(en) und 0 Knoten geprüft"),
        "{text}"
    );
}

#[test]
fn duplicate_lesson_ids_are_an_error() {
    let dir = tempfile::tempdir().unwrap();
    for sub in ["a", "b"] {
        let d = dir.path().join(sub).join("lektionen");
        std::fs::create_dir_all(&d).unwrap();
        std::fs::write(d.join(NAME), LEKTION).unwrap();
    }
    let out = lern(&[dir.path()]);
    let text = stdout(&out);
    assert_eq!(out.status.code(), Some(1), "{text}");
    let zweite = dir.path().join("b").join("lektionen").join(NAME);
    let erwartet = format!(
        "{}:2: Fehler: Lektions-ID 01M61H2CRWABBTQCJQ6750P1X2 gibt es schon in",
        zweite.display()
    );
    assert!(text.contains(&erwartet), "{text}");
}

#[test]
fn hidden_build_and_dependency_folders_are_skipped() {
    let dir = tempfile::tempdir().unwrap();
    for sub in [".git", "target", "node_modules"] {
        let d = dir.path().join(sub).join("lektionen");
        std::fs::create_dir_all(&d).unwrap();
        std::fs::write(d.join(NAME), "kaputt").unwrap();
    }
    let out = lern(&[dir.path()]);
    let text = stdout(&out);
    assert!(out.status.success(), "{text}");
    assert!(
        text.contains("keine Lektionen oder Knoten gefunden"),
        "{text}"
    );
}

#[cfg(unix)]
#[test]
fn symlinked_folders_are_not_followed() {
    let dir = tempfile::tempdir().unwrap();
    let d = dir.path().join("lektionen");
    std::fs::create_dir_all(&d).unwrap();
    std::fs::write(d.join(NAME), LEKTION).unwrap();
    // A link back to the root would loop forever if it were followed.
    std::os::unix::fs::symlink(dir.path(), d.join("schleife")).unwrap();
    let out = lern(&[dir.path()]);
    let text = stdout(&out);
    assert!(out.status.success(), "{text}");
    assert!(
        text.contains("1 Lektion(en) und 0 Knoten geprüft"),
        "{text}"
    );
}

const KNOTEN_A: &str = "01M61H2D00000000000000000A";
const KNOTEN_B: &str = "01M61H2D00000000000000000B";
const FEHLT: &str = "01M61H2D00000000000000000Z";

fn knoten(v: &Vault, id: &str, rest: &str) -> PathBuf {
    let datei = v.path("knoten").join(format!("{id}-k.md"));
    std::fs::write(
        &datei,
        format!(
            "---
id: {id}
typ: knoten
schema: 1
titel: K
art: formel
{rest}---
Text
"
        ),
    )
    .unwrap();
    datei
}

#[test]
fn nodes_of_the_vault_are_checked_too() {
    let dir = tempfile::tempdir().unwrap();
    let v = Vault::init(dir.path()).unwrap();
    knoten(&v, KNOTEN_A, "");
    let b = knoten(
        &v,
        KNOTEN_B,
        &format!(
            "folgt_aus:
- - {KNOTEN_A}
  - {FEHLT}
quellen:
- Skript
"
        ),
    );

    let out = lern(&[dir.path()]);
    let text = stdout(&out);
    assert_eq!(out.status.code(), Some(1), "{text}");
    let pfad = dir.path().join("knoten").join(format!("{KNOTEN_B}-k.md"));
    assert_eq!(pfad, b);
    assert!(
        text.contains(&format!(
            "{}:9: Fehler: folgt_aus: Knoten {FEHLT} gibt es im Vault nicht",
            pfad.display()
        )),
        "{text}"
    );
    assert!(
        text.contains(&format!(
            "{}:11: Warnung: quellen: unbekannte Form",
            pfad.display()
        )),
        "{text}"
    );
    // Besides the one above: neither node has a topic, so neither ever comes as a card.
    assert!(
        text.contains("0 Lektion(en) und 2 Knoten geprüft: 1 Fehler, 3 Warnung(en)."),
        "{text}"
    );
}

#[test]
fn one_node_file_checks_only_that_node() {
    let dir = tempfile::tempdir().unwrap();
    let v = Vault::init(dir.path()).unwrap();
    let a = knoten(&v, KNOTEN_A, "");
    knoten(
        &v,
        KNOTEN_B,
        &format!(
            "themen:
- {FEHLT}
"
        ),
    );

    let out = lern(&[&a]);
    let text = stdout(&out);
    assert!(out.status.success(), "{text}");
    assert!(!text.contains(KNOTEN_B), "{text}");
    assert!(
        text.contains("0 Lektion(en) und 1 Knoten geprüft: 0 Fehler, 0 Warnung(en)."),
        "{text}"
    );

    let b = v.path("knoten").join(format!("{KNOTEN_B}-k.md"));
    let out = lern(&[&b]);
    let text = stdout(&out);
    assert_eq!(out.status.code(), Some(1), "{text}");
    assert!(
        text.contains(&format!(
            "{}:8: Fehler: themen: Thema {FEHLT} gibt es im Vault nicht",
            b.display()
        )),
        "{text}"
    );
}

#[test]
fn a_lesson_folder_does_not_report_nodes_elsewhere() {
    let dir = tempfile::tempdir().unwrap();
    let v = Vault::init(dir.path()).unwrap();
    knoten(
        &v,
        KNOTEN_B,
        &format!(
            "themen:
- {FEHLT}
"
        ),
    );
    let lektionen = v.path("faecher").join("x").join("lektionen");
    std::fs::create_dir_all(&lektionen).unwrap();
    std::fs::write(lektionen.join(NAME), LEKTION).unwrap();

    let text = stdout(&lern(&[&lektionen]));
    assert!(!text.contains(KNOTEN_B), "{text}");
    assert!(
        text.contains("1 Lektion(en) und 0 Knoten geprüft"),
        "{text}"
    );
}

#[test]
fn a_node_file_without_valid_id_or_typ_is_an_error() {
    let dir = tempfile::tempdir().unwrap();
    let v = Vault::init(dir.path()).unwrap();
    for (name, kopf, zeile) in [
        (
            "ohne-id.md",
            "typ: knoten
schema: 1
"
            .to_string(),
            2,
        ),
        (
            "tippfehler.md",
            format!(
                "id: {KNOTEN_A}
typ: knotn
schema: 1
"
            ),
            3,
        ),
    ] {
        let datei = v.path("knoten").join(name);
        std::fs::write(
            &datei,
            format!(
                "---
{kopf}---
Text
"
            ),
        )
        .unwrap();
        let out = lern(&[&datei]);
        let text = stdout(&out);
        assert_eq!(out.status.code(), Some(1), "{text}");
        assert!(
            text.contains(&format!("{}:{zeile}: Fehler:", datei.display())),
            "{text}"
        );
        assert!(
            text.contains("0 Lektion(en) und 1 Knoten geprüft: 1 Fehler"),
            "{text}"
        );
    }
}

#[test]
fn an_id_in_two_files_is_an_error_and_a_folder_description_is_not() {
    let dir = tempfile::tempdir().unwrap();
    let v = Vault::init(dir.path()).unwrap();
    let id = "01M61H2CRWABBTQCJQ6750P1X2";
    let notiz = format!("---\nid: {id}\ntyp: notiz\nschema: 1\ntitel: Doppelt\n---\nText\n");
    let ordner = "---\nid: 01M61H2CXWNDKDPCMWBTHB7E1W\ntyp: ordner\nschema: 1\ntitel: A\n---\n";
    std::fs::create_dir_all(v.path("notizen/a")).unwrap();
    std::fs::write(v.path("notizen/a/ordner.md"), ordner).unwrap();

    std::fs::write(v.path("notizen/a").join(format!("{id}-n.md")), &notiz).unwrap();
    let out = lern(&[dir.path()]);
    assert!(!stdout(&out).contains("Fehler:"), "{}", stdout(&out));

    std::fs::write(v.path("notizen").join(format!("{id}-n.md")), &notiz).unwrap();
    let out = lern(&[dir.path()]);
    let text = stdout(&out);
    assert_eq!(out.status.code(), Some(1), "{text}");
    assert!(
        text.contains(&format!("ID {id} steht in 2 Dateien")),
        "{text}"
    );
    assert!(text.contains("notizen/a/"), "{text}");
    assert!(text.contains("1 Fehler"), "{text}");
}

#[test]
fn tafels_of_the_vault_are_checked_too() {
    let tmp = tempfile::tempdir().unwrap();
    let v = Vault::init(tmp.path()).unwrap();
    let jetzt = chrono::DateTime::parse_from_rfc3339("2026-11-09T18:00:00+01:00").unwrap();
    let neu = lern_core::tafeln::neu(
        &v,
        "Gitter",
        lern_core::tafeln::Quelle::Html("<p>$d$</p>"),
        None,
        &[],
        jetzt,
    )
    .unwrap();
    let t = lern_core::tafeln::schreiben(&v, &neu).unwrap();
    let out = lern(&[tmp.path()]);
    assert!(out.status.success(), "{}", stdout(&out));
    assert!(
        stdout(&out).contains("1 Datei(en) von Tafeln und Vorlagen geprüft."),
        "{}",
        stdout(&out)
    );

    let datei = tmp.path().join(&t.ordner).join("tafel.md");
    let text = std::fs::read_to_string(&datei).unwrap();
    std::fs::write(&datei, format!("{text}<img src=\"https://x.org/b.png\">\n")).unwrap();
    let out = lern(&[tmp.path()]);
    let text = stdout(&out);
    assert_eq!(out.status.code(), Some(1), "{text}");
    assert!(text.contains("tafel.md: Fehler: `src=`"), "{text}");
}

#[test]
fn plans_of_the_vault_are_checked_too() {
    let tmp = tempfile::tempdir().unwrap();
    Vault::init(tmp.path()).unwrap();
    let fach = tmp.path().join("faecher/01KB6X6K0M4R0B9D6N2Q3S5T71-t3");
    std::fs::create_dir_all(&fach).unwrap();
    std::fs::write(
        fach.join("fach.md"),
        "---\nid: 01KB6X6K0M4R0B9D6N2Q3S5T71\ntyp: fach\nschema: 1\ntitel: T3\nfarbe: '#3a6ea5'\n---\n",
    )
    .unwrap();
    let plaene = tmp.path().join("plaene");
    std::fs::create_dir_all(&plaene).unwrap();
    let datei = plaene.join("01KB6X6K0M4R0B9D6N2Q3S5T7V-jaenner.md");
    let plan = "---\nid: 01KB6X6K0M4R0B9D6N2Q3S5T7V\ntyp: plan\nschema: 1\ntitel: Jänner\nwochen:\n\
- ab: 2026-12-07\n  tage: {2026-12-09: ganz}\n  faecher:\n  - fach: 01KB6X6K0M4R0B9D6N2Q3S5T71\n    \
lerntage: 1\n    posten:\n    - {id: 01KB6X6K0M4R0B9D6N2Q3S5T72, text: WSP-Vortrag}\n---\n";
    std::fs::write(&datei, plan).unwrap();
    let out = lern(&[tmp.path()]);
    assert!(out.status.success(), "{}", stdout(&out));
    assert!(
        stdout(&out).contains("1 Plan/Pläne geprüft."),
        "{}",
        stdout(&out)
    );

    std::fs::write(&datei, plan.replace("2026-12-07", "2026-12-08")).unwrap();
    let out = lern(&[tmp.path()]);
    let text = stdout(&out);
    assert_eq!(out.status.code(), Some(1), "{text}");
    assert!(
        text.contains("-jaenner.md: Fehler: Woche ab 2026-12-08: `ab` ist kein Montag."),
        "{text}"
    );
}

#[test]
fn subject_format_of_the_vault_is_checked_too() {
    let tmp = tempfile::tempdir().unwrap();
    Vault::init(tmp.path()).unwrap();
    let fach = tmp.path().join("faecher/01KB6X6K0M4R0B9D6N2Q3S5T71-t3");
    std::fs::create_dir_all(fach.join("pruefungen")).unwrap();
    let kopf = "---\nid: 01KB6X6K0M4R0B9D6N2Q3S5T71\ntyp: fach\nschema: 1\ntitel: T3\n";
    std::fs::write(
        fach.join("fach.md"),
        format!("{kopf}taschenrechner: false\nform: {{art: schriftlich, dauer: 90}}\n---\n"),
    )
    .unwrap();
    let blatt = fach.join("pruefungen/01KB6X6K0M4R0B9D6N2Q3S5T72-blatt.md");
    let text = "---\nid: 01KB6X6K0M4R0B9D6N2Q3S5T72\ntyp: pruefung\nschema: 1\ntitel: Blatt 1\n\
fach: 01KB6X6K0M4R0B9D6N2Q3S5T71\nart: uebung\nteilaufgaben:\n- {nr: '1', punkte: 1, zweck: verstehen}\n---\n";
    std::fs::write(&blatt, text).unwrap();
    let out = lern(&[tmp.path()]);
    assert!(out.status.success(), "{}", stdout(&out));

    std::fs::write(&blatt, text.replace("zweck: verstehen", "zweck: lesen")).unwrap();
    std::fs::write(
        fach.join("fach.md"),
        format!("{kopf}taschenrechner: ja\n---\n"),
    )
    .unwrap();
    let out = lern(&[tmp.path()]);
    let text = stdout(&out);
    assert_eq!(out.status.code(), Some(1), "{text}");
    assert!(
        text.contains("fach.md: Fehler: `taschenrechner` ist true oder false"),
        "{text}"
    );
    assert!(
        text.contains("-blatt.md: Fehler: Teilaufgabe 1: `zweck` ist `verstehen` oder `koennen`"),
        "{text}"
    );
}
