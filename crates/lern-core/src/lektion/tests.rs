use std::path::{Path, PathBuf};

use super::*;

/// Frontmatter of 10 lines; the body starts at line 11.
const KOPF: &str = "---
id: 01M61H2CRWABBTQCJQ6750P1X2
typ: lektion
schema: 1
titel: Test
fach: 01M61H2CE45YKR6N0PCTWSMM3C
applet: test-feder
knoten: [01M61H2CXWNDKDPCMWBTHB7E1W]
ki: geprueft
---
";
const KNOTEN: &str = "01M61H2CXWNDKDPCMWBTHB7E1W";

fn beispiel_root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../docs/beispiel/vault")
}

fn beispiel_lektion() -> PathBuf {
    let dir =
        beispiel_root().join("faecher/01M61H2CE45YKR6N0PCTWSMM3C-testfach-mechanik/lektionen");
    dir.join("01M61H2CRWABBTQCJQ6750P1X2-federpendel-beispiel.md")
}

fn befunde(body: &str) -> Vec<Befund> {
    parse(&format!("{KOPF}{body}")).1
}

#[track_caller]
fn hat(body: &str, schwere: Schwere, teil: &str) -> Befund {
    let b = befunde(body);
    b.iter()
        .find(|x| x.schwere == schwere && x.text.contains(teil))
        .cloned()
        .unwrap_or_else(|| panic!("no {schwere} containing {teil:?} in {b:#?}"))
}

#[track_caller]
fn fehler(body: &str, teil: &str) -> Befund {
    hat(body, Schwere::Fehler, teil)
}

#[track_caller]
fn warnung(body: &str, teil: &str) -> Befund {
    hat(body, Schwere::Warnung, teil)
}

#[track_caller]
fn sauber(body: &str) -> Lektion {
    let (l, b) = parse(&format!("{KOPF}{body}"));
    assert!(b.is_empty(), "{b:#?}");
    l
}

fn copy_dir(from: &Path, to: &Path) {
    std::fs::create_dir_all(to).unwrap();
    for e in std::fs::read_dir(from).unwrap() {
        let e = e.unwrap();
        let target = to.join(e.file_name());
        if e.path().is_dir() {
            copy_dir(&e.path(), &target);
        } else {
            std::fs::copy(e.path(), target).unwrap();
        }
    }
}

// ---------- Structure ----------

#[test]
fn stufe_order_and_masks() {
    assert!(Stufe::C < Stufe::H && Stufe::H < Stufe::A);
    for s in Stufe::ALL {
        assert_eq!(s.to_string().parse::<Stufe>().unwrap(), s);
    }
    assert!("B".parse::<Stufe>().is_err());
    let s = Schritt {
        verdeckt_ab: Some(Stufe::H),
        ..Schritt::default()
    };
    assert!(!s.ist_verdeckt(Stufe::C));
    assert!(s.ist_verdeckt(Stufe::H));
    assert!(s.ist_verdeckt(Stufe::A));
    assert!(!Schritt::default().ist_verdeckt(Stufe::A));
    assert_eq!(serde_json::to_string(&Stufe::H).unwrap(), "\"H\"");
}

#[test]
// The example lesson really expects 3.1416, not `PI`.
#[allow(clippy::approx_constant)]
fn example_lesson_parses_into_typed_blocks() {
    let text = std::fs::read_to_string(beispiel_lektion()).unwrap();
    let (l, b) = parse(&text);
    assert!(b.is_empty(), "{b:#?}");
    assert_eq!(l.id().unwrap().to_string(), "01M61H2CRWABBTQCJQ6750P1X2");
    assert!(l.einleitung.starts_with("Synthetische Beispiel-Lektion"));
    let ids: Vec<_> = l.schritte.iter().map(|s| s.id.as_str()).collect();
    assert_eq!(
        ids,
        [
            "s-wette",
            "s-ansatz",
            "s-periode",
            "s-auswahl",
            "s-abschluss"
        ]
    );

    let wette = l.schritt("s-wette").unwrap();
    assert_eq!(wette.titel, "Erst raten");
    assert_eq!(wette.verdeckt_ab, None);
    let szene = wette.szene.as_ref().unwrap();
    assert_eq!(szene.preset.as_deref(), Some("grundzustand"));
    assert_eq!(szene.fest, ["A"]);
    let w = wette.wette.as_ref().unwrap();
    assert_eq!(
        (w.messgroesse.as_str(), w.preset.as_str()),
        ("T", "masse-x4")
    );
    let WettRegel::Bereich(optionen) = &w.regel else {
        panic!("{:?}", w.regel)
    };
    assert_eq!(optionen.len(), 4);
    assert_eq!(optionen[0].von, None);
    assert_eq!(optionen[3].bis, None);
    // T = 2π·sqrt(4/4) ≈ 6.28 s falls into "Sie verdoppelt sich".
    let richtig: Vec<_> = optionen.iter().filter(|o| o.enthaelt(6.28)).collect();
    assert_eq!(richtig.len(), 1);
    assert_eq!(richtig[0].text, "Sie verdoppelt sich.");
    assert!(wette.erklaerung.contains("$D = 4\\,\\mathrm{N/m}$"));
    assert!(!wette.erklaerung.contains("preset"));

    let ansatz = l.schritt("s-ansatz").unwrap();
    assert_eq!(ansatz.verdeckt_ab, Some(Stufe::H));
    assert_eq!(ansatz.lehrt.len(), 2);
    let frage = ansatz.frage.as_ref().unwrap();
    assert!(frage.text.starts_with("Für welches $\\omega$"));
    assert!(!frage.text.contains("antwort"));
    match &frage.antwort {
        Antwort::Ausdruck {
            ausdruck,
            symbole,
            einheit,
        } => {
            assert_eq!(ausdruck, "sqrt(D/m)");
            assert_eq!(symbole["D"], "kg s^-2");
            assert_eq!(einheit, "s^-1");
        }
        a => panic!("{a:?}"),
    }
    let fehlbilder: Vec<_> = frage
        .fehlbilder
        .iter()
        .map(|f| (f.antwort.as_str(), f.typ))
        .collect();
    assert_eq!(
        fehlbilder,
        [
            ("2*sqrt(D/m)", Fehlertyp::Faktor),
            ("sqrt(m/D)", Fehlertyp::Konzept)
        ]
    );
    // The example of "Sitzungs-Ereignisse" in FORMAT.md.
    assert_eq!(frage.pruefe("2\\sqrt{D/m}").unwrap().fehlbild, Some(0));
    let hinweise = ansatz.hinweise.as_ref().unwrap();
    assert_eq!(hinweise.len(), 3);
    assert!(hinweise[0].starts_with("Leite $x(t)$"));
    assert!(ansatz.loesung.as_ref().unwrap().contains("$$\\omega"));
    let checks: Vec<_> = ansatz
        .kontrolle
        .as_ref()
        .unwrap()
        .iter()
        .map(|c| c.art.buchstabe())
        .collect();
    assert_eq!(checks, ['E', 'G', 'V']);

    let periode = l.schritt("s-periode").unwrap();
    assert_eq!(periode.szene.as_ref().unwrap().fest, ["m", "D"]);
    assert!(periode.ist_verdeckt(Stufe::C));
    assert_eq!(
        periode.frage.as_ref().unwrap().antwort,
        Antwort::Zahl {
            wert: 3.1416,
            einheit: "s".into(),
            toleranz: Some("1%".into())
        }
    );

    let auswahl = l.schritt("s-auswahl").unwrap();
    let Antwort::Auswahl(o) = &auswahl.frage.as_ref().unwrap().antwort else {
        panic!()
    };
    let richtig: Vec<_> = o.iter().map(|o| o.richtig).collect();
    assert_eq!(richtig, [false, true, false]);
    assert_eq!(o[0].text, "von der Amplitude $A$");
    assert_eq!(
        auswahl.frage.as_ref().unwrap().text,
        "Wovon hängt die Periodendauer ab?"
    );
    let f = auswahl.frage.as_ref().unwrap();
    assert!(!f.fehlbilder.is_empty());
    assert_eq!(f.pruefe("0").unwrap().fehlbild, Some(0));

    let abschluss = l.schritt("s-abschluss").unwrap();
    assert!(abschluss
        .kernaussage
        .as_ref()
        .unwrap()
        .contains("Amplitude"));
    assert!(abschluss.erklaerung.is_empty());
}

#[test]
fn example_vault_has_no_findings() {
    let v = Vault::open(&beispiel_root()).unwrap();
    let (lektionen, _) = objekte::list(&v, Typ::Lektion).unwrap();
    assert!(!lektionen.is_empty());
    for l in lektionen {
        let b = pruefe_lektion(Some(&v), &l.path);
        assert!(b.is_empty(), "{}: {b:#?}", l.path.display());
    }
    assert!(pruefe_applet(&v.path("applets").join("test-feder")).is_empty());
}

#[test]
fn crlf_and_bom_parse_like_lf() {
    let text = std::fs::read_to_string(beispiel_lektion()).unwrap();
    let crlf = format!("\u{feff}{}", text.replace('\n', "\r\n"));
    let (a, ba) = parse(&text);
    let (b, bb) = parse(&crlf);
    assert!(bb.is_empty(), "{bb:#?}");
    assert_eq!(ba, bb);
    assert_eq!(a.schritte, b.schritte);
    assert_eq!(a.einleitung, b.einleitung);
    assert!(!b.schritte.iter().any(|s| s.erklaerung.contains('\r')));
}

#[test]
fn step_ids_are_stable_across_edits() {
    let body = "## Eins {#s-eins}\n\nA\n\n## Zwei {#s-zwei verdeckt_ab=C}\n\nB\n";
    let l = sauber(body);
    let ids: Vec<_> = l.schritte.iter().map(|s| s.id.clone()).collect();
    assert_eq!(ids, ["s-eins", "s-zwei"]);
    // A renamed title and a new step in between keep every existing ID.
    let edited = "## Erstens {#s-eins}\n\nA\n\n## Neu {#s-neu}\n\nN\n\n## Zweitens {#s-zwei verdeckt_ab=C}\n\nB\n";
    let l2 = sauber(edited);
    for id in &ids {
        let alt = l.schritt(id).unwrap();
        let neu = l2.schritt(id).unwrap();
        assert_eq!(alt.erklaerung, neu.erklaerung);
        assert_eq!(alt.verdeckt_ab, neu.verdeckt_ab);
    }
    // The ID written in the file is the ID the logs use.
    for s in &l2.schritte {
        assert!(edited.contains(&format!("{{#{}", s.id)));
        assert!(ist_schritt_id(&s.id));
    }
}

#[test]
fn findings_carry_file_line_numbers() {
    let body = "Einleitung\n\n## A {#s-a}\n\n:::hinweis\nx\n:::\n";
    // Body line 1 is file line 11, so `:::hinweis` is on line 15.
    assert_eq!(fehler(body, "unbekannter Block").zeile, Some(15));
    let (l, _) = parse(&format!("{KOPF}{body}"));
    assert_eq!(l.schritte[0].zeile, 13);
    // YAML errors point into the block.
    let yaml = "## A {#s-a}\n\n```szene\npreset: grundzustand\nfest: [A\n```\n";
    let b = fehler(yaml, "kein gültiges YAML");
    assert!(b.zeile.unwrap() >= 14, "{b:?}");
}

#[test]
fn code_blocks_belong_to_the_explanation() {
    let body = "## A {#s-a}\n\n```python\n## kein Schritt\n:::frage\n```\n\nText\n";
    let l = sauber(body);
    assert_eq!(l.schritte.len(), 1);
    assert!(l.schritte[0].erklaerung.contains("## kein Schritt"));
    assert!(l.schritte[0].erklaerung.contains("```python"));
    assert!(l.schritte[0].frage.is_none());
}

#[test]
fn closing_marker_inside_code_block_does_not_close() {
    let body = "## A {#s-a verdeckt_ab=H}\n\n:::loesung\n```text\n:::\n```\nEnde\n:::\n";
    let l = sauber(body);
    let loesung = l.schritte[0].loesung.as_ref().unwrap();
    assert!(loesung.contains(":::"));
    assert!(loesung.ends_with("Ende"));
}

#[test]
fn code_block_in_container_starts_nothing() {
    let body = "## A {#s-a verdeckt_ab=H}\n\n:::loesung\n```python\n## kein Schritt\n:::frage\n```szene\n:::\n```\n:::\n";
    let l = sauber(body);
    assert_eq!(l.schritte.len(), 1);
    let loesung = l.schritte[0].loesung.as_ref().unwrap();
    assert!(loesung.contains("## kein Schritt\n:::frage\n```szene\n:::"));
    assert!(l.schritte[0].frage.is_none() && l.schritte[0].szene.is_none());
}

#[test]
fn open_ends_at_end_of_file_are_errors() {
    let b = fehler(
        "## A {#s-a verdeckt_ab=H}\n\n:::loesung\nx\n",
        "nicht mit `:::` geschlossen",
    );
    assert_eq!(b.zeile, Some(13));
    let b = fehler(
        "## A {#s-a}\n\n```szene\npreset: grundzustand\n",
        "Code-Block wird nicht geschlossen",
    );
    assert_eq!(b.zeile, Some(13));
}

#[test]
fn container_with_space_after_colons() {
    let l = sauber("## A {#s-a}\n\n::: frage\nWie?\n:::\n\n::: loesung\nSo.\n:::\n");
    assert_eq!(
        l.schritte[0].frage.as_ref().unwrap().antwort,
        Antwort::Selbstvergleich
    );
}

#[test]
fn setext_headings_are_not_steps() {
    let l = sauber("## A {#s-a}\n\nUnterteil\n---\n\n### Tiefer\n\nText\n");
    assert_eq!(l.schritte.len(), 1);
    assert!(l.schritte[0].erklaerung.contains("### Tiefer"));
}

#[test]
fn unit_written_as_bare_number_is_text() {
    let body = "## A {#s-a}\n\n:::frage\nVerhältnis?\n```antwort\nart: zahl\nwert: 2\neinheit: 1\ntoleranz: 0.1\n```\n:::\n";
    let l = sauber(body);
    assert_eq!(
        l.schritte[0].frage.as_ref().unwrap().antwort,
        Antwort::Zahl {
            wert: 2.0,
            einheit: "1".into(),
            toleranz: Some("0.1".into())
        }
    );
}

// ---------- Frontmatter ----------

fn mit_kopf(alt: &str, neu: &str) -> Vec<Befund> {
    let kopf = KOPF.replacen(alt, neu, 1);
    assert_ne!(kopf, KOPF, "{alt}");
    parse(&format!("{kopf}## A {{#s-a}}\n")).1
}

#[track_caller]
fn kopf_fehler(alt: &str, neu: &str, teil: &str) {
    let b = mit_kopf(alt, neu);
    assert!(
        b.iter()
            .any(|x| x.schwere == Schwere::Fehler && x.text.contains(teil)),
        "{teil:?} in {b:#?}"
    );
}

#[test]
fn frontmatter_rules() {
    kopf_fehler("typ: lektion", "typ: thema", "`typ` ist `thema`");
    kopf_fehler("typ: lektion\n", "", "`typ: lektion` fehlt");
    kopf_fehler("schema: 1", "schema: 2", "`schema`");
    kopf_fehler("schema: 1\n", "", "`schema` fehlt");
    kopf_fehler(
        "id: 01M61H2CRWABBTQCJQ6750P1X2",
        "id: xyz",
        "`id` ist keine gültige ID",
    );
    kopf_fehler("titel: Test\n", "", "`titel`");
    kopf_fehler("fach: 01M61H2CE45YKR6N0PCTWSMM3C\n", "", "`fach` fehlt");
    kopf_fehler("ki: geprueft", "ki: ja", "`ki`");
    kopf_fehler(
        "ki: geprueft",
        "ki: geprueft\ndauer_min: 1.5",
        "`dauer_min`",
    );
    kopf_fehler(
        "ki: geprueft",
        "ki: geprueft\ndauer_min: zehn",
        "`dauer_min`",
    );
    kopf_fehler("ki: geprueft", "ki: geprueft\nthema: kaputt", "`thema`");
    kopf_fehler("applet: test-feder", "applet: Test Feder", "`applet`");
    kopf_fehler(
        "knoten: [01M61H2CXWNDKDPCMWBTHB7E1W]",
        "knoten: [nein]",
        "`knoten`",
    );
    // The finding points at the offending key.
    let b = mit_kopf("ki: geprueft", "ki: ja");
    assert_eq!(b[0].zeile, Some(9));
}

#[test]
fn missing_or_broken_frontmatter() {
    let (_, b) = parse("## A {#s-a}\n");
    assert!(b[0].text.contains("Frontmatter fehlt"));
    let (_, b) = parse("---\ntyp: lektion\n## A {#s-a}\n");
    assert!(b[0].text.contains("nicht mit `---` geschlossen"));
    let (_, b) = parse("---\n- a\n---\n## A {#s-a}\n");
    assert!(b[0].text.contains("Frontmatter ist ungültig"));
}

// ---------- Steps and attributes ----------

#[test]
fn step_id_rules() {
    fehler("## Ohne\n", "Schritt ohne ID");
    fehler("## Gross {#s-Gross}\n", "ungültige Schritt-ID");
    fehler("## Doppelstrich {#s-a--b}\n", "ungültige Schritt-ID");
    fehler("## Rand {#s-a-}\n", "ungültige Schritt-ID");
    fehler("## Kein Präfix {#ansatz}\n", "ungültige Schritt-ID");
    let lang = format!("## Lang {{#s-{}}}\n", "a".repeat(41));
    fehler(&lang, "ungültige Schritt-ID");
    sauber(&format!("## Genau 40 {{#s-{}}}\n", "a".repeat(40)));
    fehler("## A {#s-a #s-b}\n", "mehr als eine ID");
    let b = fehler("## A {#s-a}\n\n## B {#s-a}\n", "gibt es schon in Zeile 11");
    assert_eq!(b.zeile, Some(13));
}

#[test]
fn verdeckt_ab_and_lehrt_rules() {
    fehler("## A {#s-a verdeckt_ab=B}\n", "`verdeckt_ab=B`");
    fehler("## A {#s-a verdeckt_ab=h}\n", "`verdeckt_ab=h`");
    fehler(
        "## A {#s-a lehrt=keine-id}\n",
        "`lehrt` enthält keine gültige ID",
    );
    fehler(
        &format!("## A {{#s-a lehrt={KNOTEN},}}\n"),
        "`lehrt` enthält keine gültige ID",
    );
    let l = sauber(&format!("## A {{#s-a lehrt={KNOTEN}}}\n"));
    assert_eq!(l.schritte[0].lehrt[0].to_string(), KNOTEN);
    // `lehrt` IDs belong into the frontmatter `knoten` too.
    warnung(
        "## A {#s-a lehrt=01M61H2D6QG3Q2ZTRYJQDJR2K0}\n",
        "nicht im Frontmatter `knoten`",
    );
}

#[test]
fn unknown_attributes_warn_and_are_kept() {
    let body = "## A {#s-a farbe=rot}\n";
    let w = warnung(body, "unbekanntes Attribut `farbe=rot`");
    assert_eq!(w.zeile, Some(11));
    let (l, _) = parse(&format!("{KOPF}{body}"));
    assert_eq!(l.schritte[0].attribute, ["farbe=rot"]);
    assert_eq!(l.schritte[0].id, "s-a");
    assert_eq!(l.schritte[0].titel, "A");
}

// ---------- Blocks ----------

#[test]
fn block_structure_rules() {
    let zweimal =
        "## A {#s-a}\n\n:::frage\nWie?\n:::\n\n:::frage\nNoch?\n:::\n\n:::loesung\nSo.\n:::\n";
    fehler(zweimal, "Block `frage` steht schon in Zeile 13");
    let szene2 = "## A {#s-a}\n\n```szene\npreset: grundzustand\n```\n\n```szene\npreset: grundzustand\n```\n";
    fehler(szene2, "Block `szene` steht schon");
    let kern2 = "## A {#s-a}\n\n:::kernaussage\nX\n:::\n\n## B {#s-b}\n\n:::kernaussage\nY\n:::\n";
    fehler(kern2, "eine pro Lektion");
    fehler(
        "## A {#s-a}\n\n:::hinweis\nx\n:::\n",
        "unbekannter Block `:::hinweis`",
    );
    fehler(
        "## A {#s-a}\n\n:::loesung\nx\n",
        "`:::loesung` wird nicht mit `:::` geschlossen",
    );
    fehler(
        "## A {#s-a}\n\n```python\nx = 1\n",
        "Code-Block wird nicht geschlossen",
    );
    fehler(
        "## A {#s-a}\n\nText\n:::\n",
        "`:::` schließt keinen offenen Block",
    );
    let verschachtelt = "## A {#s-a verdeckt_ab=H}\n\n:::loesung\n:::hinweise\n1. a\n:::\n";
    fehler(verschachtelt, "Blöcke werden nicht verschachtelt");
    // A step heading inside an open container is an error, and the next step still parses.
    let offen = "## A {#s-a verdeckt_ab=H}\n\n:::loesung\nx\n\n## B {#s-b}\n\nText B\n";
    let b = fehler(offen, "nicht mit `:::` geschlossen");
    assert_eq!(b.zeile, Some(13));
    let (l, _) = parse(&format!("{KOPF}{offen}"));
    assert_eq!(l.schritte[1].erklaerung, "Text B");
}

#[test]
fn blocks_in_wrong_places() {
    fehler(
        "## A {#s-a}\n\n```antwort\nart: zahl\n```\n",
        "gehört in einen `:::frage`-Block",
    );
    let in_loesung = "## A {#s-a verdeckt_ab=H}\n\n:::loesung\n```antwort\nart: zahl\n```\n:::\n";
    fehler(in_loesung, "```antwort gehört nicht in `:::loesung`");
    let szene_in_frage = "## A {#s-a}\n\n:::frage\nWie?\n```szene\npreset: grundzustand\n```\n:::\n\n:::loesung\nSo.\n:::\n";
    fehler(szene_in_frage, "```szene gehört nicht in `:::frage`");
    fehler(
        ":::frage\nWie?\n:::\n\n## A {#s-a}\n",
        "vor dem ersten Schritt",
    );
    fehler(
        "```szene\npreset: grundzustand\n```\n\n## A {#s-a}\n",
        "vor dem ersten Schritt",
    );
}

#[test]
fn yaml_block_rules() {
    let dollar = "## A {#s-a}\n\n```szene\npreset: grundzustand\nparameter: {m: 1}  # $m$\n```\n";
    assert_eq!(fehler(dollar, "enthält `$`").zeile, Some(15));
    fehler("## A {#s-a}\n\n```szene\n- a\n```\n", "`schlüssel: wert`");
    fehler("## A {#s-a}\n\n```szene\n```\n", "ist leer");
    fehler(
        "## A {#s-a}\n\n```szene\nparameter: [1]\n```\n",
        "`parameter` muss",
    );
    fehler("## A {#s-a}\n\n```szene\nfest: A\n```\n", "`fest` muss");
    warnung(
        "## A {#s-a}\n\n```szene\npreset: grundzustand\nfarbe: rot\n```\n",
        "unbekannter Schlüssel `farbe`",
    );
}

const WETTE: &str = "## A {#s-a}\n\n```wette\nfrage: Was passiert?\nmessgroesse: T\npreset: masse-x4\nregel: bereich\noptionen:\n  - text: wenig\n    bereich: [null, 2]\n  - text: viel\n    bereich: [2, null]\n```\n";

#[test]
fn wette_rules() {
    let l = sauber(WETTE);
    assert!(l.schritte[0].wette.is_some());
    let eine = WETTE.replace("  - text: viel\n    bereich: [2, null]\n", "");
    fehler(&eine, "mindestens 2 Optionen");
    fehler(
        &WETTE.replace("[2, null]", "[1.5, null]"),
        "überschneiden sich",
    );
    fehler(&WETTE.replace("[null, 2]", "[3, 2]"), "ist leer");
    fehler(
        &WETTE.replace("[null, 2]", "[null]"),
        "`bereich: [min, max]`",
    );
    fehler(&WETTE.replace("preset: masse-x4\n", ""), "`preset` fehlt");
    fehler(
        &WETTE.replace("messgroesse: T\n", ""),
        "`messgroesse` fehlt",
    );
    fehler(
        &WETTE.replace("regel: bereich", "regel: mehrheit"),
        "`regel` muss",
    );
    fehler(&WETTE.replace("regel: bereich\n", ""), "`regel` fehlt");
    let zahl = "## A {#s-a}\n\n```wette\nfrage: Wie lang?\nmessgroesse: T\npreset: masse-x4\nregel: zahl\ntoleranz: 10%\n```\n";
    let l = sauber(zahl);
    assert_eq!(
        l.schritte[0].wette.as_ref().unwrap().regel,
        WettRegel::Zahl {
            toleranz: Some("10%".into())
        }
    );
    // A bet needs an applet to measure.
    let ohne_applet = KOPF.replace("applet: test-feder\n", "");
    let (_, b) = parse(&format!("{ohne_applet}{WETTE}"));
    assert!(
        b.iter().any(|x| x.text.contains("braucht `applet`")),
        "{b:#?}"
    );
}

#[test]
fn wette_ranges_are_half_open() {
    let o = WettOption {
        text: String::new(),
        von: Some(2.0),
        bis: Some(4.0),
    };
    assert!(o.enthaelt(2.0));
    assert!(o.enthaelt(3.9));
    assert!(!o.enthaelt(4.0));
    assert!(!o.enthaelt(1.9));
}

#[test]
fn frage_rules() {
    let beides = "## A {#s-a}\n\n:::frage\nWie?\n- [x] so\n- [ ] anders\n```antwort\nart: zahl\nwert: 1\neinheit: s\n```\n:::\n";
    fehler(beides, "genau eine Antwortform");
    let zwei = "## A {#s-a}\n\n:::frage\nWie?\n```antwort\nart: zahl\nwert: 1\neinheit: s\n```\n```antwort\nart: zahl\nwert: 2\neinheit: s\n```\n:::\n";
    fehler(zwei, "mehr als einen ```antwort");
    fehler(
        "## A {#s-a}\n\n:::frage\nWie?\n- [x] so\n:::\n",
        "mindestens 2 Optionen",
    );
    fehler(
        "## A {#s-a}\n\n:::frage\nWie?\n- [ ] so\n- [ ] anders\n:::\n",
        "mindestens eine richtige",
    );
    fehler(
        "## A {#s-a}\n\n:::frage\nWie?\n:::\n",
        "braucht `:::loesung`",
    );
    fehler(
        "## A {#s-a}\n\n:::frage\n- [x] so\n- [ ] anders\n:::\n",
        "keine Fragestellung",
    );
    let antwort =
        |yaml: &str| format!("## A {{#s-a}}\n\n:::frage\nWie?\n```antwort\n{yaml}\n```\n:::\n");
    fehler(&antwort("art: vektor"), "`art` muss");
    fehler(&antwort("wert: 1"), "`art` fehlt");
    fehler(
        &antwort("art: zahl\nwert: 3,14\neinheit: s"),
        "Punkt als Dezimaltrenner",
    );
    fehler(&antwort("art: zahl\nwert: 3"), "`einheit` fehlt");
    fehler(&antwort("art: ausdruck\neinheit: s"), "`ausdruck` fehlt");
    fehler(
        &antwort("art: ausdruck\nausdruck: x\neinheit: s\nsymbole: [x]"),
        "`symbole` muss",
    );
    fehler(
        &antwort("art: zahl\nwert: 1\neinheit: s\ntoleranz: $1$"),
        "enthält `$`",
    );
    // Several checked options are fine, multi-line options keep their text.
    let mehrere =
        "## A {#s-a}\n\n:::frage\nWelche?\n- [x] eins\n  und mehr\n- [X] zwei\n- [ ] drei\n:::\n";
    let l = sauber(mehrere);
    let Antwort::Auswahl(o) = &l.schritte[0].frage.as_ref().unwrap().antwort else {
        panic!()
    };
    assert_eq!(o[0].text, "eins\nund mehr");
    assert!(o[1].richtig);
}

#[test]
fn hinweise_rules() {
    let zwei = "## A {#s-a verdeckt_ab=H}\n\n:::hinweise\n1. eins\n2. zwei\n:::\n";
    assert_eq!(warnung(zwei, "2 Stufen").zeile, Some(13));
    let vier = "## A {#s-a verdeckt_ab=H}\n\n:::hinweise\n1. a\n2. b\n3. c\n4. d\n:::\n";
    warnung(vier, "4 Stufen");
    fehler(
        "## A {#s-a}\n\n:::hinweise\n1. a\n2. b\n3. c\n:::\n",
        "`:::hinweise` braucht im Schritt",
    );
    fehler(
        "## A {#s-a}\n\n:::loesung\nSo.\n:::\n",
        "`:::loesung` braucht im Schritt",
    );
    fehler(
        "## A {#s-a verdeckt_ab=H}\n\n:::hinweise\nVorweg\n1. a\n2. b\n3. c\n:::\n",
        "gehört zu keinem Listenpunkt",
    );
    // Indented lines and code blocks belong to their level.
    let mehrzeilig = "## A {#s-a verdeckt_ab=H}\n\n:::hinweise\n1. eins\n   weiter\n\n   noch\n2. zwei\n   ```text\n   :::\n   ```\n3. drei\n:::\n";
    let l = sauber(mehrzeilig);
    let h = l.schritte[0].hinweise.as_ref().unwrap();
    assert_eq!(h[0], "eins\nweiter\n\nnoch");
    assert_eq!(h[1], "zwei\n```text\n:::\n```");
}

#[test]
fn a_task_lesson_may_have_fewer_hints() {
    // One exercise (`rolle`) often comes with a single tip; that is no defect.
    let mit_rolle = KOPF.replace("ki: geprueft\n", "ki: geprueft\nrolle: uebung\n");
    let eine = "## A {#s-a verdeckt_ab=C}\n\n:::hinweise\n1. eins\n:::\n";
    let (_, b) = parse(&format!("{mit_rolle}{eine}"));
    assert!(b.is_empty(), "{b:#?}");
    let vier = "## A {#s-a verdeckt_ab=C}\n\n:::hinweise\n1. a\n2. b\n3. c\n4. d\n:::\n";
    let (_, b) = parse(&format!("{mit_rolle}{vier}"));
    assert!(b.iter().any(|x| x.text.contains("4 Stufen")), "{b:#?}");
    // A learning path still needs the full ladder.
    warnung(eine, "1 Stufen");
}

#[test]
fn kontrolle_rules() {
    let k = |liste: &str| format!("## A {{#s-a}}\n\n:::kontrolle\n{liste}\n:::\n");
    fehler(&k("- X: falsch"), "`E:`, `G:`, `V:` oder `O:`");
    fehler(&k("- Einheit passt"), "`E:`, `G:`, `V:` oder `O:`");
    let doppelt = fehler(&k("- E: a\n- E: b"), "Check `E` steht schon in Zeile 14");
    assert_eq!(doppelt.zeile, Some(15));
    fehler(&k(""), "enthält keine Checks");
    let l = sauber(&k("- O: klein\n- G: D → 0"));
    let c = l.schritte[0].kontrolle.as_ref().unwrap();
    assert_eq!(c[0].art, CheckArt::Groessenordnung);
    assert_eq!(c[1].text, "D → 0");
}

// ---------- Fehlbilder and the answer checker ----------

/// A step whose question expects `sqrt(D/m)`; it ends in line 23.
const FEDER: &str = "## A {#s-a}\n\n:::frage\nWie groß ist $\\omega$?\n```antwort\nart: ausdruck\nausdruck: sqrt(D/m)\nsymbole:\n  D: kg s^-2\n  m: kg\neinheit: s^-1\n```\n:::\n";

fn mit_fehlbildern(liste: &str) -> String {
    format!("{FEDER}:::fehlbilder\n{liste}\n:::\n")
}

#[test]
fn fehlertyp_names() {
    let namen: Vec<_> = Fehlertyp::ALL.iter().map(|t| t.as_str()).collect();
    assert_eq!(
        namen,
        [
            "modell",
            "gueltigkeit",
            "konzept",
            "faktor",
            "einheit",
            "mathe",
            "lesen",
            "zeit"
        ]
    );
    for t in Fehlertyp::ALL {
        assert_eq!(t.to_string().parse::<Fehlertyp>().unwrap(), t);
    }
    assert!("vorzeichen".parse::<Fehlertyp>().is_err());
}

#[test]
fn fehlbilder_parse_into_the_question() {
    let l = sauber(&mit_fehlbildern(
        "- `2*sqrt(D/m)` (faktor): Woher kommt die 2?\n  Leite $x(t)$ zweimal ab.\n* `\\sqrt{m/D}` (einheit): Prüf die Einheit.",
    ));
    let f = l.schritte[0].frage.as_ref().unwrap();
    assert_eq!(
        f.fehlbilder,
        [
            Fehlbild {
                antwort: "2*sqrt(D/m)".into(),
                typ: Fehlertyp::Faktor,
                rueckfrage: "Woher kommt die 2?\nLeite $x(t)$ zweimal ab.".into(),
                zeile: 25,
            },
            Fehlbild {
                antwort: "\\sqrt{m/D}".into(),
                typ: Fehlertyp::Einheit,
                rueckfrage: "Prüf die Einheit.".into(),
                zeile: 27,
            },
        ]
    );
    let b = f.pruefe("2 \\sqrt{D/m}").unwrap();
    assert_eq!(
        (b.ergebnis, b.fehlbild),
        (pruefen::Ergebnis::FaktorVorzeichen, Some(0))
    );
    assert_eq!(f.pruefe("sqrt(m/D)").unwrap().fehlbild, Some(1));
    let b = f.pruefe("sqrt(D/m)").unwrap();
    assert_eq!((b.ergebnis, b.fehlbild), (pruefen::Ergebnis::Richtig, None));

    // The block may stand before the question.
    let vorher = "## A {#s-a}\n\n:::fehlbilder\n- `2*sqrt(D/m)` (mathe): Wirklich?\n:::\n"
        .to_string()
        + FEDER.trim_start_matches("## A {#s-a}\n\n");
    let l = sauber(&vorher);
    assert_eq!(l.schritte[0].frage.as_ref().unwrap().fehlbilder.len(), 1);
}

#[test]
fn fehlbilder_for_numbers_and_choices() {
    let zahl = "## A {#s-a}\n\n:::frage\nWie lang?\n```antwort\nart: zahl\nwert: 3.1416\neinheit: s\ntoleranz: 1%\n```\n:::\n\n:::fehlbilder\n- `6,28 s` (faktor): Ist das eine volle Schwingung?\n- `3.14` (einheit): Und die Einheit?\n:::\n";
    let f = sauber(zahl).schritte[0].frage.clone().unwrap();
    assert_eq!(f.pruefe("6283 ms").unwrap().fehlbild, Some(0));
    assert_eq!(f.pruefe("3,14").unwrap().fehlbild, Some(1));
    assert_eq!(f.pruefe("2 s").unwrap().fehlbild, None);

    let auswahl = "## A {#s-a}\n\n:::frage\nWovon?\n- [ ] a\n- [x] b\n- [ ] c\n:::\n\n:::fehlbilder\n- `0` (konzept): Wirklich a?\n- `0, 2` (lesen): Beides?\n:::\n";
    let f = sauber(auswahl).schritte[0].frage.clone().unwrap();
    assert_eq!(f.pruefe("0").unwrap().fehlbild, Some(0));
    assert_eq!(f.pruefe("2 0").unwrap().fehlbild, Some(1));
    assert_eq!(f.pruefe("2").unwrap().fehlbild, None);
    assert_eq!(f.pruefe("1").unwrap().ergebnis, pruefen::Ergebnis::Richtig);
}

#[test]
fn fehlbild_entry_syntax() {
    let form = "die Form „- `Antwort` (Typ): Rückfrage“";
    for kaputt in [
        "- 2*sqrt(D/m) (faktor): Woher?",
        "- `2*sqrt(D/m) (faktor): Woher?",
        "- `2*sqrt(D/m)`: Woher?",
        "- `2*sqrt(D/m)` (faktor) Woher?",
        "- `2*sqrt(D/m)` (faktor Woher?",
    ] {
        let b = fehler(&mit_fehlbildern(kaputt), form);
        assert_eq!(b.zeile, Some(25), "{kaputt}");
    }
    fehler(
        &mit_fehlbildern("- `2*sqrt(D/m)` (vorzeichen): Woher?"),
        "unbekannter Fehlertyp `vorzeichen` (erlaubt: modell, gueltigkeit, konzept, faktor, einheit, mathe, lesen, zeit)",
    );
    fehler(
        &mit_fehlbildern("- `2*sqrt(D/m)` (faktor):"),
        "hat keine Rückfrage",
    );
    fehler(&mit_fehlbildern("- `` (faktor): Woher?"), "ohne Antwort");
    fehler(&mit_fehlbildern(""), "enthält keine Fehlbilder");
    fehler(
        &mit_fehlbildern("Vorweg\n- `2*sqrt(D/m)` (faktor): Woher?"),
        "gehört zu keinem Listenpunkt",
    );
    fehler(
        &mit_fehlbildern("- `2*sqrt(D/m)` (faktor): Woher?\n```antwort\nart: zahl\n```"),
        "```antwort gehört nicht in `:::fehlbilder`",
    );
}

#[test]
fn fehlbilder_need_a_checkable_question() {
    let ohne = "## A {#s-a verdeckt_ab=H}\n\n:::fehlbilder\n- `1` (mathe): Wirklich?\n:::\n";
    let b = fehler(ohne, "`:::fehlbilder` braucht im Schritt eine `:::frage`");
    assert_eq!(b.zeile, Some(13));
    let selbst = "## A {#s-a}\n\n:::frage\nWas tut $\\hat H$?\n:::\n\n:::loesung\nSo.\n:::\n\n:::fehlbilder\n- `1` (konzept): Wirklich?\n:::\n";
    fehler(selbst, "Selbstvergleich");
    let doppelt = mit_fehlbildern("- `2*sqrt(D/m)` (faktor): Woher?")
        + ":::fehlbilder\n- `D/m` (mathe): Wurzel?\n:::\n";
    fehler(&doppelt, "Block `fehlbilder` steht schon in Zeile 24");
}

#[test]
fn fehlbilder_are_checked_like_answers() {
    // A Fehlbild that is right would never be shown.
    let b = fehler(
        &mit_fehlbildern("- `2*sqrt(D/m)` (faktor): Woher?\n- `\\sqrt{\\frac{D}{m}}` (mathe): Hm?"),
        "richtige Antwort",
    );
    assert_eq!(b.zeile, Some(26));
    fehler(
        &mit_fehlbildern("- `sqrt(k/m)` (lesen): Wo steht k?"),
        "Fehlbild `sqrt(k/m)`: ",
    );
    fehler(
        &mit_fehlbildern("- `D + m` (einheit): Hm?"),
        "Fehlbild `D + m`",
    );
    // A Fehlbild behind an equal one is never found.
    let w = warnung(
        &mit_fehlbildern("- `2*sqrt(D/m)` (faktor): Woher?\n- `sqrt(4 D/m)` (mathe): Hm?"),
        "wird nie erkannt",
    );
    assert_eq!(w.zeile, Some(26));
    assert!(w.text.contains("Zeile 25"), "{}", w.text);

    let auswahl = "## A {#s-a}\n\n:::frage\nWovon?\n- [ ] a\n- [x] b\n:::\n\n:::fehlbilder\n- `2` (lesen): Wo?\n- `1` (lesen): Wo?\n- `a` (lesen): Wo?\n:::\n";
    fehler(auswahl, "Option 2 gibt es nicht");
    fehler(
        auswahl,
        "Fehlbild `1`: Das Fehlbild gilt selbst als richtige Antwort",
    );
    fehler(auswahl, "Fehlbild `a`: Bei einer Auswahl");
}

#[test]
fn answers_are_validated_by_the_checker() {
    let antwort =
        |yaml: &str| format!("## A {{#s-a}}\n\n:::frage\nWie?\n```antwort\n{yaml}\n```\n:::\n");
    let b = fehler(
        &antwort("art: zahl\nwert: 3.14\neinheit: sek"),
        "```antwort: Einheit „sek“",
    );
    assert_eq!(b.zeile, Some(15));
    // What the YAML checks already report is not repeated by the checker.
    for (yaml, teil) in [
        (
            "art: zahl\nwert: 3.14\neinheit: s\ntoleranz: viel",
            "`toleranz` muss",
        ),
        (
            "art: ausdruck\nausdruck: sqrt(D/M)\nsymbole:\n  D: N/m\n  m: kg\neinheit: s^-1",
            "`ausdruck` nutzt `M`",
        ),
    ] {
        let b = befunde(&antwort(yaml));
        assert_eq!(b.len(), 1, "{b:#?}");
        assert!(b[0].text.contains(teil), "{b:#?}");
    }
    fehler(
        &antwort("art: zahl\nwert: 0\neinheit: s\ntoleranz: 0%"),
        "absolute Toleranz",
    );
    fehler(
        &antwort("art: ausdruck\nausdruck: sqrt(D/m\nsymbole:\n  D: N/m\n  m: kg\neinheit: s^-1"),
        "```antwort: ",
    );
    fehler(
        &antwort("art: ausdruck\nausdruck: sqrt(D/m)\nsymbole:\n  D: N/m\n  m: kg\neinheit: s"),
        "angegeben ist s",
    );
    fehler(
        &antwort("art: ausdruck\nausdruck: x\nsymbole:\n  x: sek\neinheit: s"),
        "Symbol „x“",
    );
    fehler(
        &antwort("art: ausdruck\nausdruck: ln(-x)\nsymbole:\n  x: 1\neinheit: 1"),
        "Zufallspunkten",
    );
}

#[test]
fn answer_converts_to_the_checker() {
    let l = sauber(FEDER);
    let f = l.schritte[0].frage.as_ref().unwrap();
    assert_eq!(
        f.antwort.erwartet(),
        Some(pruefen::Erwartet::Ausdruck {
            ausdruck: "sqrt(D/m)".into(),
            symbole: [("D".into(), "kg s^-2".into()), ("m".into(), "kg".into())].into(),
            einheit: "s^-1".into(),
        })
    );
    let auswahl = Antwort::Auswahl(vec![
        AuswahlOption {
            text: "a".into(),
            richtig: true,
        },
        AuswahlOption {
            text: "b".into(),
            richtig: false,
        },
        AuswahlOption {
            text: "c".into(),
            richtig: true,
        },
    ]);
    assert_eq!(
        auswahl.erwartet(),
        Some(pruefen::Erwartet::Auswahl {
            richtig: vec![0, 2]
        })
    );
    assert_eq!(Antwort::Selbstvergleich.erwartet(), None);
    let selbst = Frage {
        zeile: 1,
        text: "Was?".into(),
        antwort: Antwort::Selbstvergleich,
        fehlbilder: Vec::new(),
    };
    assert_eq!(selbst.pruefe("so"), None);
}

// ---------- References (vault) ----------

fn temp_vault() -> (tempfile::TempDir, Vault, PathBuf) {
    let dir = tempfile::tempdir().unwrap();
    copy_dir(&beispiel_root(), dir.path());
    let v = Vault::open(dir.path()).unwrap();
    let pfad = dir
        .path()
        .join(beispiel_lektion().strip_prefix(beispiel_root()).unwrap());
    (dir, v, pfad)
}

#[track_caller]
fn verweis_fehler(alt: &str, neu: &str, teil: &str) {
    let (_dir, v, pfad) = temp_vault();
    let text = std::fs::read_to_string(&pfad).unwrap();
    let geaendert = text.replacen(alt, neu, 1);
    assert_ne!(text, geaendert, "{alt}");
    std::fs::write(&pfad, geaendert).unwrap();
    let b = pruefe_lektion(Some(&v), &pfad);
    assert!(
        b.iter()
            .any(|x| x.schwere == Schwere::Fehler && x.text.contains(teil)),
        "{teil:?} in {b:#?}"
    );
    // Without a vault the same file has no reference findings.
    assert!(!pruefe_lektion(None, &pfad)
        .iter()
        .any(|x| x.text.contains(teil)));
}

#[test]
fn references_into_the_applet() {
    verweis_fehler(
        "applet: test-feder",
        "applet: gibt-es-nicht",
        "Applet `gibt-es-nicht` gibt es nicht",
    );
    verweis_fehler(
        "preset: grundzustand",
        "preset: unbekannt",
        "Preset `unbekannt`",
    );
    verweis_fehler("preset: masse-x4", "preset: nirgends", "Preset `nirgends`");
    verweis_fehler("messgroesse: T", "messgroesse: E", "Messgröße `E`");
    verweis_fehler("fest: [A]", "fest: [Q]", "`fest` nennt den Parameter `Q`");
    verweis_fehler("fest: [A]", "parameter: {k: 1}", "Parameter `k`");
    verweis_fehler(
        "fest: [A]",
        "parameter: {m: 9}",
        "`m` = 9 liegt nicht zwischen 0.25 und 8",
    );
}

#[test]
fn references_to_objects() {
    let fremd = "01M61H2CE45YKR6N0PCTWSMM3D";
    verweis_fehler(
        "fach: 01M61H2CE45YKR6N0PCTWSMM3C",
        &format!("fach: {fremd}"),
        "gibt es im Vault nicht",
    );
    // The thema ID points at a knoten.
    verweis_fehler(
        "thema: 01M61H2CKRFX9D24ABQ3HJ2CND",
        "thema: 01M61H2CXWNDKDPCMWBTHB7E1W",
        "kein thema, sondern knoten",
    );
    verweis_fehler(
        "- 01M61H2D6QG3Q2ZTRYJQDJR2K0",
        &format!("- {fremd}"),
        "`knoten` verweist",
    );
    verweis_fehler(
        "lehrt=01M61H2D6QG3Q2ZTRYJQDJR2K0}",
        &format!("lehrt={fremd}}}"),
        "`lehrt` verweist",
    );
}

#[track_caller]
fn meta_fehler(alt: &str, neu: &str, teil: &str) {
    let (_dir, v, pfad) = temp_vault();
    let meta = v.path("applets").join("test-feder").join("meta.json");
    let text = std::fs::read_to_string(&meta).unwrap();
    let geaendert = text.replacen(alt, neu, 1);
    assert_ne!(text, geaendert, "{alt}");
    std::fs::write(&meta, geaendert).unwrap();
    let direkt = pruefe_applet(&v.path("applets").join("test-feder"));
    assert!(
        direkt.iter().any(|x| x.text.contains(teil)),
        "{teil:?} in {direkt:#?}"
    );
    let ueber_lektion = pruefe_lektion(Some(&v), &pfad);
    let b = ueber_lektion
        .iter()
        .find(|x| x.text.contains(teil))
        .unwrap_or_else(|| panic!("{teil:?} in {ueber_lektion:#?}"));
    assert!(b.text.starts_with("applets/test-feder/meta.json: "));
    // Points at the `applet:` line of the lesson.
    assert_eq!(b.zeile, Some(8));
}

#[test]
fn applet_meta_rules() {
    meta_fehler(
        "\"key\": \"test-feder\"",
        "\"key\": \"feder\"",
        "der Ordner heißt aber `test-feder`",
    );
    meta_fehler(
        "\"protokoll\": 1",
        "\"protokoll\": 2",
        "`protokoll` muss 1 sein",
    );
    meta_fehler(
        "\"m\": 4",
        "\"m\": 40",
        "`m` = 40 liegt nicht zwischen 0.25 und 8",
    );
    meta_fehler("\"version\": 1", "\"version\": 1.5", "`version`");
    meta_fehler(
        "\"D\": 4,\n        \"m\": 1",
        "\"Q\": 4,\n        \"m\": 1",
        "unbekannten Parameter `Q`",
    );
    meta_fehler("\"T\": {", "\"2T\": {", "ungültiger Name `2T`");
    meta_fehler("{", "[", "kein gültiges JSON");
}

#[test]
fn applet_meta_kit_2_fields() {
    let masse = "\"titel\": \"Masse\"";
    meta_fehler(
        masse,
        "\"titel\": \"Masse\", \"optionen\": [{\"wert\": 1}, {\"wert\": 20}]",
        "`optionen[1].wert` = 20 liegt nicht zwischen 0.25 und 8",
    );
    meta_fehler(
        masse,
        "\"titel\": \"Masse\", \"optionen\": [{\"titel\": \"leicht\"}]",
        "`optionen[0].wert` muss eine endliche Zahl sein",
    );
    meta_fehler(
        masse,
        "\"titel\": \"Masse\", \"optionen\": []",
        "nicht leere Liste",
    );
    meta_fehler(
        masse,
        "\"titel\": \"Masse\", \"regler\": \"nein\"",
        "`regler` muss true oder false sein",
    );
    meta_fehler(
        masse,
        "\"titel\": \"Masse\", \"hinweis\": 3",
        "`hinweis` muss Text sein",
    );
    let protokoll = "\"protokoll\": 1,";
    meta_fehler(
        protokoll,
        "\"gruppen\": [{\"titel\": \"Feder\", \"parameter\": [\"D \"]}], \"protokoll\": 1,",
        "unbekannten Parameter `D `",
    );
    meta_fehler(
        protokoll,
        "\"gruppen\": {\"Feder\": [\"D\"]}, \"protokoll\": 1,",
        "`gruppen` muss eine Liste sein",
    );
    meta_fehler(
        protokoll,
        "\"theorie\": 3, \"protokoll\": 1,",
        "`theorie` muss Text sein",
    );
    meta_fehler(
        protokoll,
        "\"info\": [\"x\"], \"protokoll\": 1,",
        "`info` muss Text sein",
    );
}

#[test]
fn applet_meta_valid_kit_2_fields_pass() {
    let (_dir, v, _pfad) = temp_vault();
    let ordner = v.path("applets").join("test-feder");
    let meta = ordner.join("meta.json");
    let text = std::fs::read_to_string(&meta)
        .unwrap()
        .replacen(
            "\"titel\": \"Masse\"",
            "\"titel\": \"Masse\", \"regler\": false, \"hinweis\": \"Nur über Presets\", \
             \"optionen\": [{\"wert\": 1, \"titel\": \"leicht\"}, {\"wert\": 4, \"titel\": \"schwer\"}]",
            1,
        )
        .replacen(
            "\"protokoll\": 1,",
            "\"gruppen\": [{\"titel\": \"Feder\", \"parameter\": [\"D\", \"m\"]}], \
             \"theorie\": \"$T = 2\\\\pi\\\\sqrt{m/D}$\", \"info\": \"Ein Pendel.\", \"protokoll\": 1,",
            1,
        );
    std::fs::write(&meta, text).unwrap();
    let befunde = pruefe_applet(&ordner);
    assert!(
        befunde.iter().all(|x| x.schwere != Schwere::Fehler),
        "{befunde:#?}"
    );
}

// ---------- Second review round ----------

fn antwort_block(yaml: &str) -> String {
    format!("## A {{#s-a}}\n\n:::frage\nWie?\n```antwort\n{yaml}\n```\n:::\n")
}

#[test]
fn toleranz_is_percent_or_non_negative_number() {
    // `wert: 10`: an absolute tolerance as big as the value is an error of the
    // answer checker.
    for gut in ["1%", "2.5 %", "0", "0.1", "\"3\""] {
        sauber(&antwort_block(&format!(
            "art: zahl\nwert: 10\neinheit: s\ntoleranz: {gut}"
        )));
    }
    for schlecht in ["1,5%", "-1", "abc", "\"%\"", "-2%"] {
        fehler(
            &antwort_block(&format!(
                "art: zahl\nwert: 1\neinheit: s\ntoleranz: {schlecht}"
            )),
            "`toleranz` muss",
        );
    }
    let wette = "## A {#s-a}\n\n```wette\nfrage: Wie lang?\nmessgroesse: T\npreset: masse-x4\nregel: zahl\ntoleranz: viel\n```\n";
    fehler(wette, "`toleranz` muss");
}

#[test]
fn numbers_must_be_finite() {
    fehler(
        &antwort_block("art: zahl\nwert: .inf\neinheit: s"),
        "endliche Zahl",
    );
    fehler(
        &antwort_block("art: zahl\nwert: .nan\neinheit: s"),
        "endliche Zahl",
    );
    fehler(&WETTE.replace("[2, null]", "[2, .inf]"), "endlichen Zahlen");
    fehler(&WETTE.replace("[null, 2]", "[.nan, 2]"), "endlichen Zahlen");
    fehler(
        "## A {#s-a}\n\n```szene\nparameter: {m: .nan}\n```\n",
        "endliche Zahl",
    );
}

#[test]
fn ausdruck_needs_symbole_for_every_name() {
    fehler(
        &antwort_block("art: ausdruck\nausdruck: sqrt(D/m)\neinheit: s^-1"),
        "`symbole` fehlt",
    );
    let fehlt = fehler(
        &antwort_block(
            "art: ausdruck\nausdruck: sqrt(D/m) * x\nsymbole:\n  D: kg s^-2\n  m: kg\neinheit: s^-1",
        ),
        "`ausdruck` nutzt `x`",
    );
    assert_eq!(fehlt.zeile, Some(17));
    // Functions, pi, e and number exponents are no symbols.
    sauber(&antwort_block(
        "art: ausdruck\nausdruck: 2 pi sqrt(m/D) * (3e8 x_0 - 1.5E-3 exp(-x_0) + e)\nsymbole:\n  D: kg s^-2\n  m: kg\n  x_0: 1\neinheit: s",
    ));
    sauber(&antwort_block(
        "art: ausdruck\nausdruck: 2 pi\nsymbole: {}\neinheit: 1",
    ));
    fehler(
        &antwort_block("art: ausdruck\nausdruck: x\nsymbole:\n  x-1: s\n  x: s\neinheit: s"),
        "Symbol `x-1` ist ungültig",
    );
}

#[test]
fn empty_loesung_is_an_error_empty_kernaussage_a_warning() {
    fehler(
        "## A {#s-a verdeckt_ab=H}\n\n:::loesung\n\n:::\n",
        "`:::loesung` ist leer",
    );
    warnung(
        "## A {#s-a}\n\n:::kernaussage\n:::\n",
        "`:::kernaussage` ist leer",
    );
}

#[test]
fn indented_lists_are_lists() {
    let auswahl =
        "## A {#s-a}\n\n:::frage\nWelche?\n  - [ ] eins\n  - [x] zwei\n   - [ ] drei\n:::\n";
    let l = sauber(auswahl);
    let Antwort::Auswahl(o) = &l.schritte[0].frage.as_ref().unwrap().antwort else {
        panic!()
    };
    assert_eq!(o.len(), 3);
    assert!(o[1].richtig);

    let hinweise =
        "## A {#s-a verdeckt_ab=H}\n\n:::hinweise\n 1. a\n 2. b\n    1. unter b\n 3. c\n:::\n";
    let l = sauber(hinweise);
    let h = l.schritte[0].hinweise.as_ref().unwrap();
    assert_eq!(h.len(), 3);
    assert_eq!(h[1], "b\n1. unter b");

    let kontrolle = "## A {#s-a}\n\n:::kontrolle\n  - E: a\n  - G: b\n:::\n";
    let l = sauber(kontrolle);
    assert_eq!(l.schritte[0].kontrolle.as_ref().unwrap().len(), 2);
}

#[test]
fn gaps_and_code_blocks_named_like_containers_warn() {
    warnung(&WETTE.replace("[2, null]", "[3, null]"), "Lücke zwischen");
    let w = warnung(
        "## A {#s-a}\n\n```loesung\nDie Antwort.\n```\n",
        "meintest du `:::loesung`?",
    );
    assert_eq!(w.zeile, Some(13));
    warnung(
        "```frage\nx\n```\n\n## A {#s-a}\n",
        "meintest du `:::frage`?",
    );
}

#[test]
fn lade_rejects_lessons_with_errors() {
    let text = std::fs::read_to_string(beispiel_lektion()).unwrap();
    let l = lade(&text).unwrap();
    assert_eq!(l.schritte.len(), 5);
    // Warnings alone do not block playing.
    assert!(lade(&format!("{KOPF}## A {{#s-a farbe=rot}}\n")).is_ok());
    let err = lade(&format!("{KOPF}## A {{#s-A}}\n")).unwrap_err();
    assert!(err.iter().any(|b| b.schwere == Schwere::Fehler));
}

#[test]
fn lade_applet_gives_typed_meta() {
    let meta = lade_applet(&beispiel_root().join("applets/test-feder")).unwrap();
    assert_eq!(meta.key, "test-feder");
    assert_eq!(meta.version, 1);
    assert_eq!(meta.messgroessen["T"].einheit, "s");
    assert_eq!(meta.parameter["m"].min, 0.25);
    assert_eq!(meta.parameter["m"].standard, Some(1.0));
    assert_eq!(meta.presets["masse-x4"].parameter["m"], 4.0);

    let (_dir, v, _) = temp_vault();
    let ordner = v.path("applets").join("test-feder");
    let pfad = ordner.join("meta.json");
    let text = std::fs::read_to_string(&pfad).unwrap();
    let ohne = text.replacen("\"einheit\": \"s\",\n", "", 1);
    assert_ne!(ohne, text);
    std::fs::write(&pfad, ohne).unwrap();
    let err = lade_applet(&ordner).unwrap_err();
    assert!(
        err.iter()
            .any(|b| b.text.contains("Messgröße `T` braucht `einheit`")),
        "{err:#?}"
    );
}

#[test]
fn file_name_and_folder_follow_the_id() {
    let (dir, v, pfad) = temp_vault();
    assert!(pruefe_lektion(Some(&v), &pfad).is_empty());

    // Wrong file name: the app could not find the lesson by ID.
    let falsch = pfad.with_file_name("federpendel.md");
    std::fs::rename(&pfad, &falsch).unwrap();
    let b = pruefe_lektion(None, &falsch);
    let f = b
        .iter()
        .find(|x| {
            x.text
                .contains("Dateiname muss mit `01M61H2CRWABBTQCJQ6750P1X2-`")
        })
        .unwrap_or_else(|| panic!("{b:#?}"));
    assert_eq!((f.schwere, f.zeile), (Schwere::Fehler, Some(2)));

    // Right name, wrong folder: a warning.
    let anderswo = dir.path().join("faecher").join(pfad.file_name().unwrap());
    std::fs::rename(&falsch, &anderswo).unwrap();
    let b = pruefe_lektion(Some(&v), &anderswo);
    assert_eq!(b.len(), 1, "{b:#?}");
    assert_eq!(b[0].schwere, Schwere::Warnung);
    assert!(b[0].text.contains("nicht im Ordner ihres Fachs"), "{b:#?}");
}

// ---------- Images ----------

#[test]
fn image_blocks_parse_with_caption_and_level() {
    let l = sauber(
        "## Gitter {#s-gitter verdeckt_ab=A}

Text davor.

:::bild anhang/gitter.svg
Gitter + Basis = **Kristall**.
:::

:::bild  anhang/e4/zelle.png   verdeckt_ab=A
:::

Text danach.
",
    );
    let s = &l.schritte[0];
    assert_eq!(s.erklaerung, "Text davor.\n\n\n\nText danach.");
    assert_eq!(
        s.bilder,
        [
            Bild {
                pfad: "anhang/gitter.svg".into(),
                text: "Gitter + Basis = **Kristall**.".into(),
                verdeckt_ab: None,
                zeile: 15,
            },
            Bild {
                pfad: "anhang/e4/zelle.png".into(),
                text: String::new(),
                verdeckt_ab: Some(Stufe::A),
                zeile: 19,
            }
        ]
    );
    assert!(!s.bilder[1].ist_verdeckt(Stufe::H));
    assert!(s.bilder[1].ist_verdeckt(Stufe::A));
}

#[test]
fn image_block_needs_a_valid_path() {
    let f = fehler("## A {#s-a}\n\n:::bild\nText\n:::\n", "braucht den Pfad");
    assert_eq!(f.zeile, Some(13));
    for (pfad, teil) in [
        ("../geheim.png", "`..`"),
        ("/home/a.png", "keine absoluten Pfade"),
        ("bilder/a.png", "unter `anhang/`"),
        (
            "anhang/a.gif",
            "erlaubt sind die Endungen png, jpg, jpeg, webp, svg",
        ),
        ("https://x.org/a.png", "keine absoluten Pfade"),
    ] {
        let f = fehler(&format!("## A {{#s-a}}\n\n:::bild {pfad}\n:::\n"), teil);
        assert!(f.text.contains(pfad), "{f}");
    }
    // A broken image block makes the lesson unplayable, like any broken block.
    assert!(lade(&format!(
        "{KOPF}## A {{#s-a}}\n\n:::bild anhang/a.gif\n:::\n"
    ))
    .is_err());
}

#[test]
fn image_block_attributes() {
    fehler(
        "## A {#s-a}\n\n:::bild anhang/a.svg verdeckt_ab=B\n:::\n",
        "`verdeckt_ab=B` ist ungültig",
    );
    fehler(
        "## A {#s-a verdeckt_ab=C}\n\n:::bild anhang/a.svg verdeckt_ab=A verdeckt_ab=H\n:::\n",
        "`verdeckt_ab` steht doppelt",
    );
    warnung(
        "## A {#s-a}\n\n:::bild anhang/mein bild.svg\n:::\n",
        "unbekannte Angabe `bild.svg`",
    );
}

#[test]
fn several_images_per_step_are_fine_but_other_blocks_take_no_argument() {
    let l = sauber("## A {#s-a}\n\n:::bild anhang/a.svg\n:::\n\n:::bild anhang/b.svg\n:::\n");
    assert_eq!(l.schritte[0].bilder.len(), 2);
    fehler(
        "## A {#s-a}\n\n:::loesung anhang/a.svg\nX\n:::\n",
        "`:::loesung` hat keine Angaben hinter dem Namen",
    );
    fehler(
        "## A {#s-a}\n\n:::bilder anhang/a.svg\n:::\n",
        "unbekannter Block `:::bilder`",
    );
    fehler(
        ":::loesung\nX\n:::\n\n## A {#s-a}\n",
        "`:::loesung` steht vor dem ersten Schritt",
    );
    warnung(
        "## A {#s-a}\n\n```bild\nanhang/a.svg\n```\n",
        "meintest du `:::bild`?",
    );
}

#[test]
fn a_covered_image_needs_a_gate_wherever_it_is_covered() {
    let fehlt = "braucht im Schritt eine `:::frage` oder `verdeckt_ab` bis A";
    fehler(
        "## A {#s-a}\n\n:::bild anhang/a.svg verdeckt_ab=A\n:::\n",
        fehlt,
    );
    // The step is only covered from A on; on H the image would wait for nothing.
    fehler(
        "## A {#s-a verdeckt_ab=A}\n\n:::bild anhang/a.svg verdeckt_ab=H\n:::\n",
        "bis H",
    );
    sauber("## A {#s-a verdeckt_ab=H}\n\n:::bild anhang/a.svg verdeckt_ab=A\n:::\n");
    sauber(
        "## A {#s-a}\n\n:::bild anhang/a.svg verdeckt_ab=C\n:::\n\n:::frage\nWarum?\n:::\n\n:::loesung\nDarum.\n:::\n",
    );
}

#[test]
fn markdown_images_with_bad_paths_only_warn() {
    let w = warnung(
        "## A {#s-a}\n\nSieh ![Gitter](../gitter.png) an.\n",
        "Bild `../gitter.png`",
    );
    assert_eq!(w.zeile, Some(13));
    warnung(
        "Einleitung ![x](https://x.org/a.png)\n\n## A {#s-a}\n",
        "keine absoluten Pfade",
    );
    // Inside code, nothing is an image.
    sauber("## A {#s-a}\n\n```text\n![x](../a.png)\n```\n\nUnd `![x](../a.png)`.\n");
    // The lesson still plays.
    assert!(lade(&format!("{KOPF}## A {{#s-a}}\n\n![x](bild.png)\n")).is_ok());
}

#[test]
fn vault_check_finds_missing_and_large_images() {
    let (dir, v, pfad) = temp_vault();
    let text = std::fs::read_to_string(&pfad).unwrap();
    let mit = text.replacen(
        "## Abschluss {#s-abschluss}\n",
        "## Abschluss {#s-abschluss}\n\n![Feder](anhang/federpendel-skizze.svg) und ![fehlt](anhang/fehlt.png)\n\n:::bild anhang/gross.png\nGroß.\n:::\n\n:::bild anhang/weg.svg\n:::\n",
        1,
    );
    assert_ne!(mit, text);
    std::fs::write(&pfad, &mit).unwrap();
    let gross = std::fs::File::create(dir.path().join("anhang/gross.png")).unwrap();
    gross.set_len(anhang::GROESSE_WARNUNG + 1).unwrap();

    let b = pruefe_lektion(Some(&v), &pfad);
    let texte: Vec<String> = b
        .iter()
        .map(|x| format!("{} {}", x.schwere, x.text))
        .collect();
    assert_eq!(b.len(), 3, "{texte:#?}");
    assert!(b.iter().any(|x| x.schwere == Schwere::Fehler
        && x.text == "Bild `anhang/fehlt.png`: die Datei gibt es im Vault nicht"));
    assert!(b.iter().any(|x| x.schwere == Schwere::Fehler
        && x.text == "Bild `anhang/weg.svg`: die Datei gibt es im Vault nicht"));
    assert!(b
        .iter()
        .any(|x| x.schwere == Schwere::Warnung
            && x.text.contains("`anhang/gross.png` ist 2,0 MB groß")));
    // The same from an editor's text, and nothing of it without a vault.
    assert_eq!(pruefe_text(Some(&v), &mit).len(), 3);
    assert!(pruefe_lektion(None, &pfad).is_empty());

    let zu_gross = std::fs::File::create(dir.path().join("anhang/gross.png")).unwrap();
    zu_gross.set_len(anhang::GROESSE_MAX + 1).unwrap();
    assert!(pruefe_lektion(Some(&v), &pfad)
        .iter()
        .any(|x| x.schwere == Schwere::Fehler && x.text.contains("lädt höchstens 10,0 MB")));
}

#[test]
fn example_lesson_shows_its_sketch() {
    let text = std::fs::read_to_string(beispiel_lektion()).unwrap();
    let l = lade(&text).unwrap();
    let b = &l.schritt("s-ansatz").unwrap().bilder;
    assert_eq!(b.len(), 1);
    assert_eq!(b[0].pfad, "anhang/federpendel-skizze.svg");
    let (_dir, v, _) = temp_vault();
    assert!(anhang::lies(&v, &b[0].pfad).unwrap().starts_with(b"<svg"));
}

#[test]
fn images_may_introduce_the_lesson_but_cannot_wait_there() {
    let l = sauber(
        "Ein Schachbrett als Gitter.

:::bild anhang/schachbrett.svg
Das **Schachbrett**: Gitter und Basis.
:::

![Detail](anhang/detail.png)

## A {#s-a}
",
    );
    assert_eq!(
        l.einleitung,
        "Ein Schachbrett als Gitter.\n\n\n![Detail](anhang/detail.png)"
    );
    assert_eq!(
        l.einleitung_bilder,
        [Bild {
            pfad: "anhang/schachbrett.svg".into(),
            text: "Das **Schachbrett**: Gitter und Basis.".into(),
            verdeckt_ab: None,
            zeile: 13,
        }]
    );
    let f = fehler(
        ":::bild anhang/a.svg verdeckt_ab=A\n:::\n\n## A {#s-a}\n",
        "`verdeckt_ab` geht bei einem `:::bild` vor dem ersten Schritt nicht",
    );
    assert_eq!(f.zeile, Some(11));
    fehler(
        ":::bild ../a.svg\n:::\n\n## A {#s-a}\n",
        "`:::bild ../a.svg`",
    );
}

#[test]
fn vault_check_covers_images_of_the_introduction() {
    let (_dir, v, pfad) = temp_vault();
    let text = std::fs::read_to_string(&pfad).unwrap();
    let mit = text.replacen(
        "\n## Erst raten",
        "\n:::bild anhang/weg.svg\n:::\n\n## Erst raten",
        1,
    );
    assert_ne!(mit, text);
    let b = pruefe_text(Some(&v), &mit);
    assert_eq!(b.len(), 1, "{b:#?}");
    assert_eq!(
        b[0].text,
        "Bild `anhang/weg.svg`: die Datei gibt es im Vault nicht"
    );
}

#[test]
fn lessons_without_images_parse_exactly_as_before() {
    // The example lesson as it was before images existed: no findings, no images,
    // the same steps and explanation.
    let mit = std::fs::read_to_string(beispiel_lektion()).unwrap();
    let block = ":::bild anhang/federpendel-skizze.svg\nDie Feder zieht die Masse $m$ zur Ruhelage zurück, $x$ zählt nach unten.\n:::\n\n";
    assert!(mit.contains(block));
    let ohne = mit.replacen(block, "", 1);
    let (alt, b) = parse(&ohne);
    assert!(b.is_empty(), "{b:#?}");
    assert!(alt.einleitung_bilder.is_empty());
    assert!(alt.schritte.iter().all(|s| s.bilder.is_empty()));
    let neu = lade(&mit).unwrap();
    for (a, n) in alt.schritte.iter().zip(&neu.schritte) {
        assert_eq!(a.erklaerung, n.erklaerung, "{}", a.id);
        // Line numbers move by the removed block; the content must not.
        let inhalt = |s: &Schritt| {
            s.frage
                .as_ref()
                .map(|f| (f.text.clone(), f.antwort.clone()))
        };
        assert_eq!(inhalt(a), inhalt(n), "{}", a.id);
        assert_eq!(a.loesung, n.loesung, "{}", a.id);
    }
    assert!(lade(&ohne).is_ok());
    // Text that was an error before stays one (only the wording changed).
    fehler(
        "## A {#s-a}\n\n:::frage xyz\nX\n:::\n",
        "`:::frage` hat keine Angaben",
    );
    // Markdown images outside anhang/ only warn, so they block nothing.
    let (_, b) = parse(&format!(
        "{KOPF}## A {{#s-a}}\n\n![x](https://x.org/a.png)\n"
    ));
    assert!(b.iter().all(|x| x.schwere == Schwere::Warnung), "{b:#?}");
}

#[test]
fn size_limits_are_the_documented_ones() {
    assert_eq!(anhang::GROESSE_WARNUNG, 2 * 1024 * 1024);
    assert_eq!(anhang::GROESSE_MAX, 10 * 1024 * 1024);
}

// ---------- Prerequisites and terms (docs/format/voraussetzungen.md) ----------

#[test]
fn prerequisites_must_be_confirmed_nodes() {
    let fremd = "01M61H2CE45YKR6N0PCTWSMM3D";
    verweis_fehler(
        "ki: geprueft",
        &format!("ki: geprueft\nvoraussetzungen: [{fremd}]"),
        "`voraussetzungen` verweist auf",
    );
    let (_dir, v, _) = temp_vault();
    let text = KOPF.replace("ki: geprueft", "voraussetzungen: kaputt");
    assert!(pruefe_text(Some(&v), &text)
        .iter()
        .any(|b| b.schwere == Schwere::Fehler && b.text.contains("`voraussetzungen` muss")));
}

#[test]
fn a_term_used_before_it_is_introduced_is_a_warning() {
    const FOURIER: &str = "01M61H2CXWNDKDPCMWBTHB7E1X";
    let (_dir, v, _) = temp_vault();
    std::fs::write(
        v.path("knoten").join(format!("{FOURIER}-fourier-ebene.md")),
        format!(
            "---\nid: {FOURIER}\ntyp: knoten\nschema: 1\ntitel: Fourier-Ebene\nart: begriff\n\
             aliase: [Brennebene]\nfach: 01M61H2CE45YKR6N0PCTWSMM3C\n---\n"
        ),
    )
    .unwrap();
    let warnungen = |text: &str| -> Vec<Befund> {
        pruefe_text(Some(&v), text)
            .into_iter()
            .filter(|b| b.text.contains("Fachbegriff"))
            .collect()
    };
    let schritte = "## Linse {#s-linse}\nIn den Fourier-Ebenen liegt das Spektrum.\n\n\
                    ## Filter {#s-filter}\nIn der Fourier-Ebene filtern.\n";

    let w = warnungen(&format!("{KOPF}{schritte}"));
    assert_eq!(w.len(), 1, "{w:#?}");
    assert_eq!(w[0].schwere, Schwere::Warnung);
    assert_eq!(w[0].zeile, Some(12));
    assert!(w[0].text.contains("„Fourier-Ebene“") && w[0].text.contains("`s-linse`"));

    // Named as a prerequisite, taught by the step, or marked as a new term: no warning.
    let voraus = KOPF.replace(
        "ki: geprueft",
        &format!("ki: geprueft\nvoraussetzungen: [{FOURIER}]"),
    );
    assert!(warnungen(&format!("{voraus}{schritte}")).is_empty());
    let gelehrt = schritte.replace("{#s-linse}", &format!("{{#s-linse lehrt={FOURIER}}}"));
    assert!(warnungen(&format!("{KOPF}{gelehrt}")).is_empty());
    let markiert = format!("{KOPF}Die ==Brennebene== einer Linse.\n\n{schritte}");
    assert!(warnungen(&markiert).is_empty());
    // Only at the start of a word.
    assert_eq!(
        warnungen(&format!("{KOPF}## A {{#s-a}}\nDie Nicht-Brennebene.\n")).len(),
        1
    );
    assert!(warnungen(&format!("{KOPF}## A {{#s-a}}\nDie Hauptbrennebene.\n")).is_empty());
}

#[test]
fn only_long_enough_terms_of_the_subject_that_are_no_tasks_count() {
    const FACH: &str = "01M61H2CE45YKR6N0PCTWSMM3C";
    let (_dir, v, _) = temp_vault();
    let knoten = [
        ("Brechzahl", FACH, "begriff"),
        ("Spektrallinie", "01M61H2CE45YKR6N0PCTWSMM3D", "begriff"),
        ("Spiegelaufgabe", FACH, "aufgabe"),
        ("Weg", FACH, "begriff"),
    ];
    for (titel, fach, art) in knoten {
        let id = crate::Id::new();
        std::fs::write(
            v.path("knoten").join(format!("{id}.md")),
            format!("---\nid: {id}\ntyp: knoten\nschema: 1\ntitel: {titel}\nart: {art}\nfach: {fach}\n---\n"),
        )
        .unwrap();
    }
    let text = format!("{KOPF}## A {{#s-a}}\nBrechzahl, Spektrallinie, Spiegelaufgabe und Weg.\n");
    let w: Vec<Befund> = pruefe_text(Some(&v), &text)
        .into_iter()
        .filter(|b| b.text.contains("Fachbegriff"))
        .collect();
    assert_eq!(w.len(), 1, "{w:#?}");
    assert!(w[0].text.contains("„Brechzahl“"));
}

// ---------- Notation of the script (docs/format/leseplan.md › Notation) ----------

#[test]
fn a_formula_against_the_script_notation_is_a_warning() {
    let (_dir, v, _) = temp_vault();
    let text = format!(
        "{KOPF}## A {{#s-a}}\nDie Kraft $\\mathbf {{F}} = m a$.\n\n$$\nW = \\mathbf{{F}} \\cdot s\n$$\n"
    );
    let notation = |text: &str| -> Vec<Befund> {
        pruefe_text(Some(&v), text)
            .into_iter()
            .filter(|x| x.text.starts_with("Notation"))
            .collect()
    };
    let ordner = crate::uebersicht::fach_verzeichnis(&v, "01M61H2CE45YKR6N0PCTWSMM3C")
        .unwrap()
        .unwrap();
    let plan = |notation: &str| {
        std::fs::write(
            ordner.join("leseplan.md"),
            format!(
                "---\nid: 01M61H2CRWABBTQCJQ6750P1X9\ntyp: leseplan\nschema: 1\n\
                 fach: 01M61H2CE45YKR6N0PCTWSMM3C\nabschnitte:\n- nr: '1'\n  titel: Eins\n{notation}---\n"
            ),
        )
        .unwrap()
    };
    // No plan, and a plan without `notation`: quiet.
    assert!(notation(&text).is_empty());
    plan("");
    assert!(notation(&text).is_empty());

    plan("notation:\n- symbol: '\\vec F'\n  bedeutung: Kraft\n  quelle: Skript S. 3\n  nicht: ['\\mathbf{F}']\n");
    let w = notation(&text);
    assert_eq!(w.len(), 2, "{w:#?}");
    assert!(w.iter().all(|x| x.schwere == Schwere::Warnung));
    assert_eq!(w[0].zeile, Some(12));
    assert_eq!(w[1].zeile, Some(15));
    assert!(
        w[0].text.contains("`\\vec F` (Kraft, Skript S. 3)"),
        "{}",
        w[0].text
    );
    // Text outside formulas is not checked.
    assert!(notation(&format!("{KOPF}## A {{#s-a}}\nIm Buch \\mathbf{{F}}.\n")).is_empty());

    // Braces do not prevent matches (\mathbf F vs \mathbf{F}).
    plan("notation:\n- symbol: '\\vec F'\n  nicht: ['\\mathbf F']\n");
    assert_eq!(notation(&text).len(), 2);

    // Soll 3: `nicht` that is a substring of `symbol` does not trigger inside `symbol`.
    plan("notation:\n- symbol: '\\mathrm{d}'\n  nicht: ['d']\n");
    let ok = format!("{KOPF}## A {{#s-a}}\nIntegral $\\int f(x) \\mathrm{{d}} x$.\n");
    assert!(notation(&ok).is_empty());
    let falsch = format!("{KOPF}## A {{#s-a}}\nIntegral $\\int f(x) d x$.\n");
    let w_d = notation(&falsch);
    assert_eq!(w_d.len(), 1);
    assert_eq!(w_d[0].zeile, Some(12));
    assert!(w_d[0]
        .text
        .contains("`d` weicht vom Skript ab, dort `\\mathrm{d}`"));
}

#[test]
fn lesen_returns_title_and_body_and_refuses_missing_or_kept_back() {
    let dir = tempfile::tempdir().unwrap();
    let v = Vault::init(dir.path()).unwrap();
    v.set_device("test-device").unwrap();
    let fach = objekte::create(&v, Typ::Fach, "Physik", None).unwrap();
    let fid = fach.id().unwrap();
    let lektion = objekte::create(&v, Typ::Lektion, "Gauß-Gesetz", Some(fid)).unwrap();
    let lid = lektion.id().unwrap();
    let geheim = objekte::create(&v, Typ::Lektion, "Geheime Aufgabe", Some(fid)).unwrap();
    let gid = geheim.id().unwrap();

    std::fs::write(
        &lektion.path,
        format!(
            "---\nid: {lid}\ntyp: lektion\nschema: 1\ntitel: Gauß-Gesetz\nfach: {fid}\n---\nDer Fluss ist $\\Phi = Q/\\varepsilon_0$.\n"
        ),
    )
    .unwrap();
    std::fs::write(
        &geheim.path,
        format!(
            "---\nid: {gid}\ntyp: lektion\nschema: 1\ntitel: Geheime Aufgabe\nfach: {fid}\n---\nGEHEIMER TEXT\n"
        ),
    )
    .unwrap();

    let inhalt = lesen(&v, &lid.to_string()).unwrap();
    assert_eq!(inhalt.id, lid.to_string());
    assert_eq!(inhalt.titel, "Gauß-Gesetz");
    assert!(inhalt.text.contains("$\\Phi = Q/\\varepsilon_0$"));
    assert!(!inhalt.text.contains("schema: 1"));

    assert!(lesen(&v, "keine-ulid").is_err());
    assert!(lesen(&v, &Id::new().to_string()).is_err());

    let pruefungen = fach.path.parent().unwrap().join("pruefungen");
    std::fs::create_dir_all(&pruefungen).unwrap();
    let pid = Id::new();
    std::fs::write(
        pruefungen.join(format!("{pid}-klausur.md")),
        format!(
            "---\nid: {pid}\ntyp: pruefung\nschema: 1\ntitel: Klausur\nfach: {fid}\nart: pruefung\nunberuehrt: true\nteilaufgaben:\n- nr: '1'\n  punkte: 5\n  lektionen: ['{gid}']\n---\n"
        ),
    )
    .unwrap();

    let err = lesen(&v, &gid.to_string()).unwrap_err().to_string();
    assert!(err.contains("zurückgehaltenen Prüfung"), "{err}");
    assert!(!err.contains("GEHEIMER TEXT"), "{err}");
    assert!(!err.contains("Geheime Aufgabe"), "{err}");
}

#[test]
fn lesetext_hides_solution_and_author_blocks_and_keeps_core_message_and_images() {
    let raw = format!(
        "{KOPF}Einleitung mit Bild.\n\n:::bild anhang/einl.svg\n:::\n\n## Kugel {{#s-flaeche}}\n\n### Detail {{#u-detail}}\n\nText zum Lesen.\n\n```szene\npreset: grundzustand\n```\n\n:::bild anhang/gauss-kugel.svg\nFeldlinien\n:::\n\n:::bild anhang/loesung-skizze.svg verdeckt_ab=C\nGeheime Skizze\n:::\n\n:::frage\nWas gilt für den Fluss?\n\n- [ ] Viermal kleiner\n- [x] Bleibt gleich\n:::\n\n:::frage\nBerechne $\\omega$.\n\n```antwort\nart: zahl\nwert: 2\n```\n:::\n\n:::fehlbilder\n- `4` (faktor): Prüfe\n:::\n\n:::hinweise\n1. Schritt 1\n:::\n\n:::loesung\nGEHEIME LOESUNG\n:::\n\n:::kontrolle\n- E: Dimension prüfen\n:::\n\n:::kernaussage\nDer Fluss hängt nur von der Ladung ab.\n:::\n"
    );

    let out = lesetext(&raw);
    assert!(out.contains("## Kugel"), "{out}");
    assert!(out.contains("### Detail"), "{out}");
    assert!(!out.contains("{#s-flaeche}"), "{out}");
    assert!(!out.contains("{#u-detail}"), "{out}");
    assert!(out.contains("![](anhang/einl.svg)"), "{out}");
    assert!(out.contains("![](anhang/gauss-kugel.svg)"), "{out}");
    assert!(!out.contains("loesung-skizze.svg"), "{out}");
    assert!(!out.contains("Geheime Skizze"), "{out}");
    assert!(out.contains("Was gilt für den Fluss?"), "{out}");
    assert!(out.contains("- Viermal kleiner"), "{out}");
    assert!(out.contains("- Bleibt gleich"), "{out}");
    assert!(!out.contains("[x]"), "{out}");
    assert!(!out.contains("[ ]"), "{out}");
    assert!(
        out.contains("Der Fluss hängt nur von der Ladung ab."),
        "{out}"
    );
    assert!(!out.contains("GEHEIME LOESUNG"), "{out}");
    assert!(!out.contains("Schritt 1"), "{out}");
    assert!(!out.contains("Dimension prüfen"), "{out}");
    assert!(!out.contains("Prüfe"), "{out}");
    assert!(!out.contains("szene"), "{out}");
    assert!(!out.contains("preset:"), "{out}");
    assert!(!out.contains("```antwort"), "{out}");
    assert!(!out.contains("art: zahl"), "{out}");
    assert!(!out.contains(":::"), "{out}");
}

#[test]
fn lesen_datei_prepares_lesson_checks_header_and_refuses_kept_back() {
    let dir = tempfile::tempdir().unwrap();
    let v = Vault::init(dir.path()).unwrap();
    v.set_device("test-device").unwrap();
    let fach = objekte::create(&v, Typ::Fach, "Physik", None).unwrap();
    let fid = fach.id().unwrap();
    let lid = Id::new();
    let gid = Id::new();

    let datei_dir = dir.path().join("datei-vault");
    let lektionen_dir = datei_dir.join("Physik/Lektionen");
    std::fs::create_dir_all(&lektionen_dir).unwrap();

    std::fs::write(
        lektionen_dir.join("Gaußsches Gesetz.md"),
        format!(
            "---\nid: {lid}\ntyp: lektion\nschema: 1\ntitel: Gaußsches Gesetz\nfach: {fid}\n---\n## Fluss {{#s-a}}\n\n:::frage\nStimmt es?\n\n- [x] Ja\n- [ ] Nein\n:::\n\n:::loesung\nGeheim\n:::\n"
        ),
    )
    .unwrap();
    std::fs::write(
        lektionen_dir.join("Geheim.md"),
        format!(
            "---\nid: {gid}\ntyp: lektion\nschema: 1\ntitel: Geheime Lektion\nfach: {fid}\n---\nTOP SECRET\n"
        ),
    )
    .unwrap();
    std::fs::write(
        lektionen_dir.join("Ohne Kopf.md"),
        "Nur Markdown ohne YAML-Kopf.\n",
    )
    .unwrap();

    let dv = crate::dateien::einrichten(&v, &datei_dir).unwrap();
    crate::dateien::schalter_setzen(&v, dv.id, "Physik", crate::dateien::Schalter::Cortex, true)
        .unwrap();
    crate::dateien::einlesen(&v, dv.id).unwrap();
    let liste = crate::dateien::dateien(&v, dv.id).unwrap();
    let kennung = |pfad: &str| liste.iter().find(|d| d.pfad == pfad).unwrap().kennung;

    let ok = lesen_datei(&v, dv.id, kennung("Physik/Lektionen/Gaußsches Gesetz.md")).unwrap();
    assert_eq!(ok.id, lid.to_string());
    assert_eq!(ok.titel, "Gaußsches Gesetz");
    assert!(ok.text.contains("## Fluss"), "{}", ok.text);
    assert!(ok.text.contains("- Ja"), "{}", ok.text);
    assert!(!ok.text.contains("[x]"), "{}", ok.text);
    assert!(!ok.text.contains("Geheim"), "{}", ok.text);

    assert!(lesen_datei(&v, dv.id, kennung("Physik/Lektionen/Ohne Kopf.md")).is_err());

    let pruefungen = fach.path.parent().unwrap().join("pruefungen");
    std::fs::create_dir_all(&pruefungen).unwrap();
    let pid = Id::new();
    std::fs::write(
        pruefungen.join(format!("{pid}-klausur.md")),
        format!(
            "---\nid: {pid}\ntyp: pruefung\nschema: 1\ntitel: Klausur\nfach: {fid}\nart: pruefung\nunberuehrt: true\nteilaufgaben:\n- nr: '1'\n  punkte: 5\n  lektionen: ['{gid}']\n---\n"
        ),
    )
    .unwrap();

    let err = lesen_datei(&v, dv.id, kennung("Physik/Lektionen/Geheim.md"))
        .unwrap_err()
        .to_string();
    assert!(err.contains("zurückgehaltenen Prüfung"), "{err}");
    assert!(!err.contains("TOP SECRET"), "{err}");
}

#[test]
fn unclosed_frontmatter_with_bom_crlf_does_not_leak_body_or_images_or_formulas() {
    let raw = "\u{feff}---\r\nid: 01M61H2CRWABBTQCJQ6750P1X2\r\ntyp: lektion\r\n![Bild](anhang/fehlt.png)\r\n$\\vec F = m a$\r\n## Schritt {#s-eins}\r\nText\r\n";
    let (l, b) = parse(raw);
    assert_eq!(b.len(), 1, "{b:#?}");
    assert!(b[0].text.contains("nicht mit `---` geschlossen"));
    assert!(l.einleitung.is_empty());
    assert!(l.schritte.is_empty());
    assert!(lade(raw).is_err());
    assert!(lesetext(raw).is_empty());

    let (_dir, v, _) = temp_vault();
    let vb = pruefe_text(Some(&v), raw);
    assert!(
        vb.iter().all(|x| !x.text.contains("anhang/fehlt.png")),
        "unclosed frontmatter must not be scanned for body images: {vb:#?}"
    );

    let (l_no_fm, b_no_fm) = parse("\u{feff}## Schritt {#s-eins}\r\nText\r\n");
    assert!(b_no_fm[0].text.contains("Frontmatter fehlt"));
    assert!(!l_no_fm.frontmatter.body.starts_with('\u{feff}'));
}

#[test]
fn broken_yaml_in_frontmatter_and_blocks_gives_clear_errors() {
    // Non-string typ and titel report clear errors on their own line.
    let b_typ = mit_kopf("typ: lektion", "typ: 123");
    assert!(b_typ.iter().any(|x| x.schwere == Schwere::Fehler
        && x.zeile == Some(3)
        && x.text.contains("`typ` ist `123`")));
    let b_titel = mit_kopf("titel: Test", "titel: [eins, zwei]");
    assert!(b_titel.iter().any(|x| x.schwere == Schwere::Fehler
        && x.zeile == Some(5)
        && x.text.contains("`titel` muss Text sein")));

    // Syntax error in frontmatter YAML (with CRLF + multibyte UTF-8).
    let kaputt_kopf = "\u{feff}---\r\nid: 01M61H2CRWABBTQCJQ6750P1X2\r\ntitel: [Übung ∑ 🚀\r\n---\r\n## A {#s-a}\r\n";
    let err = lade(kaputt_kopf).unwrap_err();
    assert!(err[0].text.contains("Frontmatter ist ungültig"), "{err:#?}");

    // Broken YAML and blank required names inside szene, wette, and antwort blocks.
    fehler(
        "## A {#s-a}\n```szene\npreset: \"   \"\n```\n",
        "`preset` muss ein Name sein",
    );
    fehler(
        "## A {#s-a}\n```szene\nparameter: [kaputt\n```\n",
        "kein gültiges YAML",
    );
    fehler(
        "## A {#s-a}\n```wette\nfrage: Test?\nmessgroesse: T\npreset: p\nregel: bereich\noptionen:\n  - text: \"  \"\n    bereich: [null, 1]\n  - text: B\n    bereich: [1, null]\n```\n",
        "1. Option braucht `text`",
    );
    fehler(
        "## A {#s-a}\n:::frage\nRechne.\n```antwort\nart: zahl\nwert: [kaputt\n```\n:::\n",
        "kein gültiges YAML",
    );
}

#[test]
fn multibyte_utf8_at_slice_boundaries_never_panics() {
    let body = "\
Einleitung mit Umlauten äöüß, Mathe ∑∫αβ∞≠≤≥ und Emoji 🚀.
Sieh ![Übersicht α→β 🚀](anhang/übersicht_∑.svg \"Größe äöü\") und `![Code](anhang/x.png)`.

## Übung {α} ∑ 🚀 {#s-utf8}

Erklärung mit ==Größe==, Straße und Formel $\\alpha + \\sum_i \\beta_i \\to \\infty$.

:::bild anhang/übersicht_∑.svg
Beschriftung mit äöüß, ∑ und 📐.
:::

:::frage
Welche Größe hat $\\Delta E$ für 🚀?
- [x] $E = \\hbar \\omega$ (Änderung ≥ 0)
- [ ] Keine Änderung 🚫
:::

:::fehlbilder
- `1` (konzept): Prüfe die Größe $\\Delta E$ 🔍
:::

:::hinweise
1. Überlege die Einheit von $\\hbar \\omega$ 🧠
2. Vergleiche mit äöüß und ∑
3. Ergebnis: erste Auswahl ✅
:::

:::kontrolle
- E: Einheit $\\mathrm{J}$ passt ✓
- G: Grenzfall $\\omega \\to 0$ ergibt $0$
:::

:::kernaussage
Quantenenergie $E = \\hbar \\omega$ 🚀
:::
";
    let full = format!("\u{feff}{}", format!("{KOPF}{body}").replace('\n', "\r\n"));
    let (l, b) = parse(&full);
    assert!(b.is_empty(), "{b:#?}");
    assert_eq!(l.schritte.len(), 1);
    assert_eq!(l.schritte[0].id, "s-utf8");
    assert_eq!(l.schritte[0].titel, "Übung {α} ∑ 🚀");
    assert_eq!(
        anhang::markdown_bilder("Text ![α→β 🚀](anhang/übersicht_∑.svg \"äöü\") Ende"),
        ["anhang/übersicht_∑.svg"]
    );
    let gelesen = lesetext(&full);
    assert!(gelesen.contains("## Übung {α} ∑ 🚀"), "{gelesen}");
    assert!(gelesen.contains("Quantenenergie"), "{gelesen}");

    // Expression with multibyte UTF-8 characters must not panic in identifier scan.
    let bad_expr = "## A {#s-a}\n:::frage\nAusdruck?\n```antwort\nart: ausdruck\nausdruck: α + β + 🚀\nsymbole: {}\neinheit: 1\n```\n:::\n";
    let (_, b_expr) = parse(&format!("{KOPF}{bad_expr}"));
    assert!(
        b_expr.iter().any(|x| x.schwere == Schwere::Fehler),
        "invalid UTF-8 math expression should produce a clear error: {b_expr:#?}"
    );
}
