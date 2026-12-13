use std::fs;
use std::path::PathBuf;

use serde_json::{json, Value};

use super::*;
use crate::blatt::{BlattEingabe, TeilEingabe};
use crate::gehirn::{Gewissheit, Koennen};
use crate::objekte::{self, Typ};
use crate::{log, Id};

fn um(t: &str) -> DateTime<FixedOffset> {
    DateTime::parse_from_rfc3339(&format!("{t}T12:00:00+01:00")).unwrap()
}

struct Fix {
    _dir: tempfile::TempDir,
    v: Vault,
    fach: String,
    thema: String,
    ordner: PathBuf,
}

fn fix() -> Fix {
    let dir = tempfile::tempdir().unwrap();
    let v = Vault::init(dir.path()).unwrap();
    v.set_device("pc").unwrap();
    let f = objekte::create(&v, Typ::Fach, "Optik", None).unwrap();
    let id = f.id().unwrap();
    let thema = objekte::create(&v, Typ::Thema, "Linsen", Some(id)).unwrap();
    Fix {
        fach: id.to_string(),
        thema: thema.id().unwrap().to_string(),
        ordner: f.path.parent().unwrap().to_path_buf(),
        _dir: dir,
        v,
    }
}

impl Fix {
    fn lektion(&self, titel: &str, mehr: &str) -> Id {
        let l = Id::new();
        let d = self.ordner.join("lektionen");
        fs::create_dir_all(&d).unwrap();
        fs::write(
            d.join(format!("{l}-l.md")),
            format!(
                "---\nid: {l}\ntyp: lektion\nschema: 1\ntitel: {titel}\nfach: {}\n{mehr}---\n",
                self.fach
            ),
        )
        .unwrap();
        l
    }

    fn logge(&self, e: Value) {
        let Value::Object(m) = e else { panic!() };
        log::append(&self.v.path("sitzungen"), "pc", m).unwrap();
    }

    fn regal(&self, thema: Option<&str>) -> Regal {
        regal(&self.v, &self.fach, thema, um("2026-11-11")).unwrap()
    }
}

#[test]
fn an_empty_subject_has_four_empty_compartments() {
    let f = fix();
    for thema in [None, Some(f.thema.as_str())] {
        let r = f.regal(thema);
        assert!(r.lernpfade.is_empty() && r.tafeln.is_empty(), "{r:?}");
        assert!(r.applets.is_empty() && r.unterlagen.is_empty(), "{r:?}");
        assert_eq!(r.thema.as_deref(), thema);
    }
    assert!(regal(&f.v, &Id::new().to_string(), None, um("2026-11-11")).is_err());
}

#[test]
fn lessons_say_open_begun_and_finished_and_stay_in_their_topic() {
    let f = fix();
    let t = format!("thema: {}\n", f.thema);
    let offen = f.lektion("Offen", &t);
    let begonnen = f.lektion("Begonnen", &t);
    let fertig = f.lektion("Fertig", &t);
    let ohne = f.lektion("Ohne Thema", "rolle: uebung\ndauer_min: 10\n");
    let start = |l: Id, s: &str| {
        f.logge(json!({"art":"start","modus":"lern","lektion":l.to_string(),"sitzung":s,"t":"2026-11-10T10:00:00+01:00"}));
    };
    start(begonnen, "S1");
    start(fertig, "S2");
    f.logge(json!({"art":"ende","grund":"fertig","lektion":fertig.to_string(),"sitzung":"S2","t":"2026-11-10T10:20:00+01:00"}));

    let r = f.regal(Some(&f.thema));
    let stand = |id: Id| {
        r.lernpfade
            .iter()
            .find(|d| d.ziel == id.to_string())
            .unwrap()
            .stand
    };
    assert_eq!(stand(offen), Some(DingStand::Offen));
    assert_eq!(stand(begonnen), Some(DingStand::Laeuft));
    // Finished, but nothing shown about its nodes yet: explained, not more.
    assert_eq!(stand(fertig), Some(DingStand::Erklaert));
    assert_eq!(r.lernpfade.len(), 3);

    let ganz = f.regal(None);
    assert_eq!(ganz.lernpfade.len(), 1);
    let d = &ganz.lernpfade[0];
    assert_eq!(
        (d.ziel.as_str(), d.titel.as_str()),
        (ohne.to_string().as_str(), "Ohne Thema")
    );
    assert_eq!(
        (d.rolle.as_deref(), d.dauer_min),
        (Some("uebung"), Some(10))
    );
}

#[test]
fn a_task_of_an_exam_kept_back_is_covered_and_the_exam_too() {
    let f = fix();
    let l = f.lektion(
        "Geheimaufgabe",
        &format!("thema: {}\nrolle: altaufgabe\n", f.thema),
    );
    let p = Id::new();
    fs::create_dir_all(f.ordner.join("pruefungen")).unwrap();
    fs::write(
        f.ordner.join("pruefungen").join(format!("{p}-p.md")),
        format!(
            "---\nid: {p}\ntyp: pruefung\nschema: 1\ntitel: Klausur Juni\nart: pruefung\nunberuehrt: true\n\
             link: juni.pdf#page=1\nteilaufgaben:\n- nr: '1'\n  punkte: 5\n  lektionen:\n  - {l}\n---\n"
        ),
    )
    .unwrap();
    let r = f.regal(Some(&f.thema));
    let text = serde_json::to_string(&r).unwrap();
    assert!(!text.contains("Geheim"), "{text}");
    assert!(r.lernpfade[0].verdeckt);

    let ganz = f.regal(None);
    let e = &ganz.unterlagen[0];
    assert_eq!(
        (e.art, e.verdeckt, e.stand),
        (DingArt::Pruefung, true, None)
    );
    assert_eq!(e.link, None);
}

#[test]
fn an_exam_is_open_again_once_its_mock_exam_was_handed_in() {
    let f = fix();
    let l = f.lektion(
        "Geheimaufgabe",
        &format!("thema: {}\nrolle: altaufgabe\n", f.thema),
    );
    let p = Id::new();
    fs::create_dir_all(f.ordner.join("pruefungen")).unwrap();
    fs::write(
        f.ordner.join("pruefungen").join(format!("{p}-p.md")),
        format!(
            "---\nid: {p}\ntyp: pruefung\nschema: 1\ntitel: Klausur Juni\nart: pruefung\nunberuehrt: true\n\
             link: juni.pdf#page=1\nteilaufgaben:\n- nr: '1'\n  punkte: 5\n  lektionen:\n  - {l}\n---\n"
        ),
    )
    .unwrap();
    let probe = Id::new().to_string();
    f.logge(json!({"art":"probe_start","probe":probe,"pruefung":p.to_string(),"limit_min":60,"t":"2026-11-10T10:00:00+01:00"}));
    f.logge(json!({"art":"probe_abgabe","probe":probe,"t":"2026-11-10T10:30:00+01:00"}));

    let r = f.regal(Some(&f.thema));
    assert!(!r.lernpfade[0].verdeckt);
    assert_eq!(r.lernpfade[0].titel, "Geheimaufgabe");
    let e = &f.regal(None).unterlagen[0];
    assert!(!e.verdeckt, "{e:?}");
    assert_eq!(e.link.as_deref(), Some("juni.pdf#page=1"));
}

#[test]
fn a_finished_lesson_is_practised_or_sits_by_its_nodes() {
    let f = fix();
    let l = f.lektion("Fertig", "");
    f.logge(json!({"art":"start","modus":"lern","lektion":l.to_string(),"sitzung":"S1","t":"2026-11-10T10:00:00+01:00"}));
    f.logge(json!({"art":"ende","grund":"fertig","lektion":l.to_string(),"sitzung":"S1","t":"2026-11-10T10:20:00+01:00"}));
    let kurz = lernen::lektionen(&f.v)
        .unwrap()
        .into_iter()
        .find(|k| k.id == l.to_string())
        .unwrap();
    let wackelig = KnotenStand {
        koennen: Koennen::Wackelig,
        ..KnotenStand::default()
    };
    let sitzt = KnotenStand {
        koennen: Koennen::Sitzt,
        gewissheit: Gewissheit::Belegt,
        ..KnotenStand::default()
    };
    assert_eq!(
        lektion_stand(&kurz, &[&wackelig, &sitzt]),
        DingStand::Geuebt
    );
    assert_eq!(lektion_stand(&kurz, &[&sitzt, &sitzt]), DingStand::Sitzt);
}

#[test]
fn sheet_and_plan_get_their_status_from_the_core() {
    let f = fix();
    fs::write(
        f.ordner.join("leseplan.md"),
        format!(
            "---\nid: {}\ntyp: leseplan\nschema: 1\ntitel: Skript\nfach: {}\nabschnitte:\n\
             - nr: '1'\n  titel: Linsen\n  link: https://example.org/s1\n  themen:\n  - {}\n\
             - nr: '2'\n  titel: Spiegel\n---\n",
            Id::new(),
            f.fach,
            f.thema
        ),
    )
    .unwrap();
    let teil = |nr: &str| TeilEingabe {
        nr: nr.into(),
        themen: Some(vec![f.thema.clone()]),
        ..TeilEingabe::default()
    };
    let b = blatt::blatt_schreiben(
        &f.v,
        &BlattEingabe {
            fach: f.fach.clone(),
            titel: Some("Blatt 1".into()),
            link: Some("blatt1.pdf".into()),
            teilaufgaben: Some(vec![teil("1"), teil("2"), teil("3")]),
            ..BlattEingabe::default()
        },
    )
    .unwrap();
    let jetzt = um("2026-11-10");
    blatt::stand_setzen(&f.v, &b, "1", TeilStand::Allein, jetzt).unwrap();
    blatt::stand_setzen(&f.v, &b, "2", TeilStand::Hilfe, jetzt).unwrap();

    let r = f.regal(Some(&f.thema));
    let [plan, blatt] = &r.unterlagen[..] else {
        panic!("{r:?}")
    };
    // One section of the topic, nothing prepared for it.
    assert_eq!(plan.stand, Some(DingStand::NichtVorbereitet));
    assert_eq!(plan.teile.len(), 1);
    assert_eq!(plan.link.as_deref(), Some("https://example.org/s1"));
    // Only answered tasks name their topic.
    let staende: Vec<_> = blatt
        .teile
        .iter()
        .map(|t| (t.nr.as_str(), t.stand))
        .collect();
    assert_eq!(
        staende,
        [("1", DingStand::Gerechnet), ("2", DingStand::MitHilfe)]
    );
    assert_eq!(blatt.teile[0].link.as_deref(), Some("blatt1.pdf"));
    assert_eq!(blatt.stand, Some(DingStand::Laeuft));

    // The whole subject: the plan as one thing, the sheet with all its tasks.
    let ganz = f.regal(None);
    assert!(ganz.unterlagen[0].teile.is_empty());
    assert_eq!(ganz.unterlagen[1].teile.len(), 3);

    blatt::stand_setzen(&f.v, &b, "3", TeilStand::Allein, jetzt).unwrap();
    let r = f.regal(None);
    assert_eq!(r.unterlagen[1].stand, Some(DingStand::MitHilfe));

    // Every task alone, the sheet too.
    blatt::stand_setzen(&f.v, &b, "2", TeilStand::Allein, jetzt).unwrap();
    let r = f.regal(None);
    assert_eq!(r.unterlagen[1].stand, Some(DingStand::Gerechnet));
}

#[test]
fn parts_alike_are_that_else_begun() {
    use DingStand::*;
    assert_eq!(gemeinsam(&[]), Offen);
    assert_eq!(gemeinsam(&[Sitzt, Sitzt]), Sitzt);
    assert_eq!(gemeinsam(&[Offen, Sitzt]), Laeuft);
}

#[test]
fn a_covered_lesson_hides_status_role_and_duration() {
    let f = fix();
    let l = f.lektion(
        "Geheimaufgabe",
        &format!("thema: {}\nrolle: altaufgabe\ndauer_min: 15\n", f.thema),
    );
    let p = Id::new();
    fs::create_dir_all(f.ordner.join("pruefungen")).unwrap();
    fs::write(
        f.ordner.join("pruefungen").join(format!("{p}-p.md")),
        format!(
            "---\nid: {p}\ntyp: pruefung\nschema: 1\ntitel: Klausur\nart: pruefung\nunberuehrt: true\n\
             teilaufgaben:\n- nr: '1'\n  punkte: 5\n  lektionen:\n  - {l}\n---\n"
        ),
    )
    .unwrap();
    let d = &f.regal(Some(&f.thema)).lernpfade[0];
    assert!(d.verdeckt);
    assert_eq!(d.titel, "");
    assert_eq!(d.stand, None);
    assert_eq!(d.rolle, None);
    assert_eq!(d.dauer_min, None);
}
