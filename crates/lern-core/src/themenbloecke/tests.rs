use chrono::{DateTime, FixedOffset, NaiveDate};

use super::{aufgabe_ziel, themen_bloecke, Herkunft, Kaestchen, ThemenBlock};
use crate::atomic::write_atomic;
use crate::blatt::{self, TeilStand};
use crate::fachformat::Zweck;
use crate::frontmatter::{self, Document};
use crate::plan::{
    self, FachWoche, Hintergrund, Plan, Posten, PostenStand, Tagesart, Weitere, Woche,
};
use crate::uebungsstand::UebungStand;
use crate::{slug, Id, Vault};

fn vault() -> (tempfile::TempDir, Vault) {
    let dir = tempfile::tempdir().unwrap();
    let v = Vault::init(dir.path()).unwrap();
    v.set_device("pc").unwrap();
    (dir, v)
}

fn tag(s: &str) -> NaiveDate {
    s.parse().unwrap()
}

fn zeit(s: &str) -> DateTime<FixedOffset> {
    DateTime::parse_from_rfc3339(s).unwrap()
}

fn fach(v: &Vault) -> (Id, std::path::PathBuf) {
    let id = Id::new();
    let d = v.path("faecher").join(format!("{id}-t3"));
    frontmatter::write(&d.join("fach.md"), &Document::new(id, "fach", "T3")).unwrap();
    (id, d)
}

fn thema(d: &std::path::Path, fach: Id, titel: &str, kapitel: u32) -> Id {
    let id = Id::new();
    let mut doc = Document::new(id, "thema", titel);
    doc.set("fach", fach.to_string());
    doc.set("kapitel", kapitel.to_string());
    frontmatter::write(&d.join("themen").join(slug::file_name(&id, titel)), &doc).unwrap();
    id
}

fn objekt(
    d: &std::path::Path,
    ordner: &str,
    typ: &str,
    fach: Id,
    titel: &str,
    felder: &[(&str, String)],
) -> Id {
    let id = Id::new();
    let mut doc = Document::new(id, typ, titel);
    doc.set("fach", fach.to_string());
    for (k, w) in felder {
        doc.set(k, w.clone());
    }
    frontmatter::write(&d.join(ordner).join(slug::file_name(&id, titel)), &doc).unwrap();
    id
}

/// A sheet (`art: uebung`) or past exam with parts `(nr, topic, zweck, link, lektion)`.
fn pruefung(
    d: &std::path::Path,
    fach: Id,
    titel: &str,
    kopf: &str,
    teile: &[(&str, Id, &str, &str, &str)],
) -> Id {
    let id = Id::new();
    let mut y = format!("---\nid: {id}\ntyp: pruefung\nschema: 1\ntitel: {titel}\nfach: {fach}\n{kopf}teilaufgaben:\n");
    for (nr, thema, zweck, link, lektion) in teile {
        y.push_str(&format!("- nr: '{nr}'\n  punkte: 1\n  themen: [{thema}]\n"));
        if !zweck.is_empty() {
            y.push_str(&format!("  zweck: {zweck}\n"));
        }
        if !link.is_empty() {
            y.push_str(&format!("  link: {link}\n"));
        }
        if !lektion.is_empty() {
            y.push_str(&format!("  lektionen: [{lektion}]\n"));
        }
    }
    y.push_str("---\n");
    write_atomic(
        &d.join("pruefungen").join(slug::file_name(&id, titel)),
        y.as_bytes(),
    )
    .unwrap();
    id
}

fn block(b: &[ThemenBlock], id: Id) -> &ThemenBlock {
    b.iter().find(|x| x.id == id.to_string()).unwrap()
}

fn posten(thema: Option<Id>, pruefung: Option<Id>, nr: Option<&str>) -> Posten {
    Posten {
        id: Id::new(),
        thema,
        lektion: None,
        pruefung,
        nr: nr.map(str::to_string),
        datei: None,
        seite: None,
        text: None,
        tag: None,
        farbe: None,
        zeichen: None,
        weitere: Weitere::new(),
    }
}

fn plan_schreiben(v: &Vault, fach: Id, posten: Vec<Posten>) {
    let plan = Plan {
        id: Id::new(),
        titel: "Semesterplan".into(),
        wochen: vec![Woche {
            ab: tag("2026-12-07"),
            titel: None,
            tage: [(tag("2026-12-07"), Tagesart::Ganz)].into_iter().collect(),
            faecher: vec![FachWoche {
                fach,
                lerntage: 1.0,
                posten,
                weitere: Weitere::new(),
            }],
            weitere: Weitere::new(),
        }],
        meilensteine: Vec::new(),
        streichen: Vec::new(),
        hintergrund: Hintergrund::default(),
        text: String::new(),
    };
    plan::schreiben(v, &plan, None).unwrap();
}

/// Testpunkt 21: topics in chapter order, each a block with tasks from lessons, sheets and past
/// exams, their kind, the script pages, whiteboards and cards; kept-back exams stay hidden.
#[test]
fn bloecke_nach_kapitel_mit_aufgaben_dateien_und_ohne_aufgesparte() {
    let (_d, v) = vault();
    let (f, d) = fach(&v);
    let spaet = thema(&d, f, "Wärmeleitung", 2);
    let frueh = thema(&d, f, "Strahlung", 1);
    let pfad = objekt(
        &d,
        "lektionen",
        "lektion",
        f,
        "Lernpfad Strahlung",
        &[("thema", frueh.to_string())],
    );
    let uebung = objekt(
        &d,
        "lektionen",
        "lektion",
        f,
        "Übung Planck",
        &[("thema", frueh.to_string()), ("rolle", "uebung".into())],
    );
    // The text of an exam part: shown as the part, not a second time as a lesson.
    let altaufgabe = objekt(
        &d,
        "lektionen",
        "lektion",
        f,
        "Alt 1",
        &[("thema", frueh.to_string()), ("rolle", "altaufgabe".into())],
    );
    objekt(
        &d,
        "karten",
        "karte",
        f,
        "Wien",
        &[("thema", frueh.to_string()), ("art", "formel".into())],
    );
    let b9 = pruefung(
        &d,
        f,
        "Blatt 9",
        "art: uebung\nlink: blatt9.pdf#page=2\n",
        &[
            ("1", frueh, "verstehen", "skript.pdf#page=81", ""),
            ("2", frueh, "", "", ""),
            ("3", spaet, "", "", ""),
        ],
    );
    let alt = pruefung(
        &d,
        f,
        "SoSe 24",
        "art: pruefung\nunberuehrt: false\nlink: alt.pdf\n",
        &[("4", frueh, "", "alt.pdf#page=3", &altaufgabe.to_string())],
    );
    let geheim = pruefung(
        &d,
        f,
        "WiSe 25",
        "art: pruefung\nunberuehrt: true\nlink: geheim.pdf\n",
        &[("1", frueh, "", "", "")],
    );
    write_atomic(
        &d.join("leseplan.md"),
        format!("---\nid: {}\ntyp: leseplan\nschema: 1\nfach: {f}\nabschnitte:\n- nr: '4.2'\n  titel: Schwarzer Körper\n  seiten: 81-94\n  link: skript.pdf#page=81\n  themen: [{frueh}]\n---\n", Id::new()).as_bytes(),
    )
    .unwrap();

    let b = themen_bloecke(&v, f, tag("2026-12-08")).unwrap();
    assert_eq!(
        b.iter().map(|x| x.id.clone()).collect::<Vec<_>>(),
        [frueh.to_string(), spaet.to_string()]
    );
    let s = block(&b, frueh);
    assert_eq!(s.kapitel, Some(1));
    let a: Vec<_> = s
        .aufgaben
        .iter()
        .map(|a| (a.herkunft, a.titel.as_str(), a.zweck))
        .collect();
    assert_eq!(
        a,
        [
            (Herkunft::Lektion, "Lernpfad Strahlung", Zweck::Verstehen),
            (Herkunft::Lektion, "Übung Planck", Zweck::Koennen),
            (Herkunft::Blatt, "Blatt 9, 1", Zweck::Verstehen),
            (Herkunft::Blatt, "Blatt 9, 2", Zweck::Koennen),
            (Herkunft::Altpruefung, "SoSe 24, 4", Zweck::Koennen),
        ]
    );
    assert_eq!(s.aufgaben[0].lektion, Some(pfad.to_string()));
    assert_eq!(s.aufgaben[1].lektion, Some(uebung.to_string()));
    // The task text of a sheet is the sheet's PDF; the part's link is its script page.
    let blatt1 = &s.aufgaben[2];
    assert_eq!(
        (blatt1.pruefung.clone(), blatt1.nr.as_deref()),
        (Some(b9.to_string()), Some("1"))
    );
    assert_eq!(
        (blatt1.angabe.as_deref(), blatt1.seite),
        (Some("blatt9.pdf"), Some(2))
    );
    let alt4 = &s.aufgaben[4];
    assert_eq!(alt4.pruefung, Some(alt.to_string()));
    assert_eq!(
        (alt4.angabe.as_deref(), alt4.seite),
        (Some("alt.pdf"), Some(3))
    );
    assert!(s
        .aufgaben
        .iter()
        .all(|a| a.pruefung != Some(geheim.to_string())));
    assert_eq!(s.karten, 1);
    assert_eq!(s.skript.len(), 1);
    assert_eq!(s.skript[0].seiten.as_deref(), Some("81-94"));
    assert_eq!(block(&b, spaet).aufgaben.len(), 1);
    assert_eq!(block(&b, spaet).karten, 0);
}

/// Testpunkt 21: understanding is done after one pass, mastering needs "alone"; the box of a
/// topic is filled when every task to master sits, otherwise with help, due this week, or open.
#[test]
fn stand_je_aufgabe_und_kaestchen_je_thema() {
    let (_d, v) = vault();
    let (f, d) = fach(&v);
    let a = thema(&d, f, "A", 1);
    let b = thema(&d, f, "B", 1);
    let c = thema(&d, f, "C", 1);
    let leer = thema(&d, f, "D", 1);
    let blatt = pruefung(
        &d,
        f,
        "Blatt 1",
        "art: uebung\n",
        &[
            ("1", a, "verstehen", "", ""),
            ("2", a, "", "", ""),
            ("3", b, "", "", ""),
            ("4", c, "", "", ""),
        ],
    );
    plan_schreiben(&v, f, vec![posten(None, Some(blatt), Some("4"))]);
    let heute = tag("2026-12-08");

    let k: Vec<_> = themen_bloecke(&v, f, heute)
        .unwrap()
        .iter()
        .map(|x| x.kaestchen)
        .collect();
    assert_eq!(
        k,
        [
            Kaestchen::Offen,
            Kaestchen::Offen,
            Kaestchen::DieseWoche,
            Kaestchen::Offen
        ]
    );

    let t = zeit("2026-12-08T10:00:00+01:00");
    let id = blatt.to_string();
    blatt::stand_setzen(&v, &id, "1", TeilStand::Hilfe, t).unwrap();
    blatt::stand_setzen(&v, &id, "2", TeilStand::Hilfe, t).unwrap();
    blatt::stand_setzen(&v, &id, "3", TeilStand::Allein, t).unwrap();
    blatt::stand_setzen(&v, &id, "4", TeilStand::Hilfe, t).unwrap();
    let bl = themen_bloecke(&v, f, heute).unwrap();
    let sa = block(&bl, a);
    assert_eq!(
        sa.aufgaben[0].stand,
        PostenStand::Allein,
        "verstehen: einmal durch ist fertig"
    );
    assert_eq!(sa.aufgaben[1].stand, PostenStand::MitHilfe);
    assert_eq!(sa.kaestchen, Kaestchen::MitHilfe);
    assert_eq!(block(&bl, b).kaestchen, Kaestchen::Sitzt);
    // Done with help outranks "due this week".
    assert_eq!(block(&bl, c).kaestchen, Kaestchen::MitHilfe);
    assert_eq!(block(&bl, leer).kaestchen, Kaestchen::Offen);
    assert!(block(&bl, leer).aufgaben.is_empty());
}

/// "Verweis öffnet Blatt bei einer Nummer": a reference to a part names its subject, sheet,
/// number and the page of the task text; unknown and kept-back parts lead nowhere.
#[test]
fn verweis_auf_blatt_mit_nummer() {
    let (_d, v) = vault();
    let (f, d) = fach(&v);
    let t = thema(&d, f, "A", 1);
    let b = pruefung(
        &d,
        f,
        "Blatt 9",
        "art: uebung\nlink: blatt9.pdf\n",
        &[("2a", t, "", "skript.pdf#page=81", "")],
    );
    let alt = pruefung(
        &d,
        f,
        "SoSe 24",
        "art: pruefung\nunberuehrt: false\n",
        &[("3", t, "", "alt.pdf#page=7", "")],
    );
    let geheim = pruefung(
        &d,
        f,
        "WiSe 25",
        "art: pruefung\nunberuehrt: true\n",
        &[("1", t, "", "", "")],
    );

    let z = aufgabe_ziel(&v, b, Some("2a")).unwrap().unwrap();
    assert_eq!(z.fach, f.to_string());
    assert_eq!(z.herkunft, Herkunft::Blatt);
    assert_eq!(z.nr.as_deref(), Some("2a"));
    assert_eq!((z.angabe.as_deref(), z.seite), (Some("blatt9.pdf"), None));
    let z = aufgabe_ziel(&v, alt, Some("3")).unwrap().unwrap();
    assert_eq!(
        (z.herkunft, z.angabe.as_deref(), z.seite),
        (Herkunft::Altpruefung, Some("alt.pdf"), Some(7))
    );
    let ganz = aufgabe_ziel(&v, b, None).unwrap().unwrap();
    assert_eq!(ganz.nr, None);
    assert!(aufgabe_ziel(&v, b, Some("9")).unwrap().is_none());
    assert!(aufgabe_ziel(&v, geheim, Some("1")).unwrap().is_none());
    assert!(aufgabe_ziel(&v, Id::new(), None).unwrap().is_none());
}

#[test]
fn unbekanntes_fach_wird_abgelehnt() {
    let (_d, v) = vault();
    assert!(themen_bloecke(&v, Id::new(), tag("2026-12-08")).is_err());
}

/// 0.8.21, K3 (test points 1, 14, 22): the switch of the subject decides the kind of a sheet's
/// parts, never of a past exam's; a part to understand is done once explained, and each part of
/// a sheet carries its state from the whiteboard.
#[test]
fn switch_of_the_subject_and_state_from_the_whiteboard() {
    let (_d, v) = vault();
    let (f, d) = fach(&v);
    let t = thema(&d, f, "Linsen", 1);
    let b8 = pruefung(
        &d,
        f,
        "Blatt 8",
        "art: uebung\nlink: blatt8.pdf\n",
        &[("1a", t, "", "", ""), ("1b", t, "", "", "")],
    );
    pruefung(
        &d,
        f,
        "SoSe 24",
        "art: pruefung\nunberuehrt: false\n",
        &[("4", t, "", "", "")],
    );
    crate::bearbeiten::setze_uebung_zweck(&v, &f.to_string(), Some(Zweck::Verstehen)).unwrap();
    for e in [
        serde_json::json!({"art": "wb_plan", "brett": "b", "plan": "P", "ablauf": "uebung",
            "blatt": "blatt8.pdf", "selbst": true, "t": "2026-12-04T10:00:00+01:00",
            "schritte": [{"titel": "Aufgabe 1", "teile": ["a) Bild", "b) Größe"]}]}),
        serde_json::json!({"art": "wb_teilaufgabe", "brett": "b", "plan": "P", "schritt": 0,
            "teil": 0, "hilfe": 1, "t": "2026-12-04T10:10:00+01:00"}),
        serde_json::json!({"art": "wb_erklaeren", "brett": "b", "plan": "P", "schritt": 0,
            "teil": 0, "urteil": "mit_korrektur", "t": "2026-12-04T10:12:00+01:00"}),
        serde_json::json!({"art": "wb_teilaufgabe", "brett": "b", "plan": "P", "schritt": 0,
            "teil": 1, "hilfe": 0, "t": "2026-12-04T10:20:00+01:00"}),
    ] {
        crate::log::append(&v.path("sitzungen"), "pc", e.as_object().unwrap().clone()).unwrap();
    }

    let b = themen_bloecke(&v, f, tag("2026-12-08")).unwrap();
    let a: Vec<_> = block(&b, t)
        .aufgaben
        .iter()
        .map(|a| (a.titel.as_str(), a.zweck, a.uebung, a.stand))
        .collect();
    assert_eq!(
        a,
        [
            (
                "Blatt 8, 1a",
                Zweck::Verstehen,
                Some(UebungStand::Erklaert),
                PostenStand::Allein
            ),
            // Worked out alone, but to understand it is done only once explained.
            (
                "Blatt 8, 1b",
                Zweck::Verstehen,
                Some(UebungStand::Gerechnet),
                PostenStand::MitHilfe
            ),
            ("SoSe 24, 4", Zweck::Koennen, None, PostenStand::Offen),
        ]
    );
    // The sheet back on "muss ich können": alone is alone.
    crate::fachformat::setze_zweck(&v, b8, None, Some(Zweck::Koennen)).unwrap();
    let b = themen_bloecke(&v, f, tag("2026-12-08")).unwrap();
    let s = &block(&b, t).aufgaben[1];
    assert_eq!((s.zweck, s.stand), (Zweck::Koennen, PostenStand::Allein));
}
