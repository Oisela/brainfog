use super::*;
use crate::frontmatter::{self, Document};
use crate::plan::{FachWoche, Hintergrund, Tagesart, Weitere};
use crate::{karten, log, Vault};
use chrono::Duration;

fn posten() -> Posten {
    Posten {
        id: Id::new(),
        thema: None,
        lektion: None,
        pruefung: None,
        nr: None,
        datei: None,
        seite: None,
        text: Some("x".into()),
        tag: None,
        farbe: None,
        zeichen: None,
        weitere: Weitere::new(),
    }
}

fn block(fach: Id, p: &Posten) -> Block<'_> {
    Block {
        fach,
        posten: p,
        pruefung: None,
        faellig: 0,
        luecke: false,
        uebung: false,
        lehrt: HashSet::new(),
        braucht: HashSet::new(),
    }
}

/// Order as positions in `bloecke`, with the reasons.
fn lauf(bloecke: Vec<Block>, reste: &[(Id, f64)]) -> Vec<(usize, Vec<Grund>)> {
    let ids: Vec<Id> = bloecke.iter().map(|b| b.posten.id).collect();
    let reste = reste
        .iter()
        .map(|&(f, offen)| {
            (
                f,
                Rest {
                    offen,
                    schritt: 0.5,
                },
            )
        })
        .collect();
    ordnen(bloecke, reste, false)
        .into_iter()
        .map(|g| {
            let i = ids.iter().position(|i| *i == g.posten.id).unwrap();
            (i, g.gruende)
        })
        .collect()
}

#[test]
fn near_exam_beats_the_larger_rest() {
    let (a, b, c) = (Id::new(), Id::new(), Id::new());
    let p = [posten(), posten(), posten()];
    let mut nah = block(b, &p[1]);
    nah.pruefung = Some(9);
    let mut naeher = block(c, &p[2]);
    naeher.pruefung = Some(3);
    let o = lauf(
        vec![block(a, &p[0]), nah, naeher],
        &[(a, 5.0), (b, 1.0), (c, 0.5)],
    );
    assert_eq!(
        o,
        vec![
            (2, vec![Grund::Pruefung(3)]),
            (1, vec![Grund::Pruefung(9)]),
            (0, vec![]),
        ]
    );
}

#[test]
fn what_is_about_to_be_forgotten_comes_before_plan_order_and_rest() {
    let (a, b) = (Id::new(), Id::new());
    let p = [posten(), posten(), posten()];
    let mut faellig = block(b, &p[1]);
    faellig.faellig = 4;
    let mut luecke = block(b, &p[2]);
    luecke.luecke = true;
    let o = lauf(
        vec![block(a, &p[0]), faellig, luecke],
        &[(a, 5.0), (b, 1.0)],
    );
    assert_eq!(
        o,
        vec![
            (1, vec![Grund::Faellig(4)]),
            (2, vec![Grund::Luecke]),
            (0, vec![]),
        ]
    );
}

#[test]
fn foundation_comes_first_even_against_urgency_and_a_circle_ends() {
    let a = Id::new();
    let k = Id::new();
    let p = [posten(), posten()];
    let mut aufbau = block(a, &p[0]);
    aufbau.braucht.insert(k);
    aufbau.faellig = 9;
    let mut grund = block(a, &p[1]);
    grund.lehrt.insert(k);
    let o = lauf(vec![aufbau.clone(), grund.clone()], &[]);
    assert_eq!(o[0], (1, vec![Grund::Grundlage]));
    assert_eq!(o[1].0, 0);

    let l = Id::new();
    aufbau.lehrt.insert(l);
    grund.braucht.insert(l);
    assert_eq!(lauf(vec![aufbau, grund], &[]).len(), 2);
}

#[test]
fn never_three_in_a_row_while_another_subject_can_go_on() {
    let (a, b) = (Id::new(), Id::new());
    let p: Vec<Posten> = (0..5).map(|_| posten()).collect();
    let mut bloecke: Vec<Block> = p[..4].iter().map(|x| block(a, x)).collect();
    for x in &mut bloecke {
        x.pruefung = Some(5);
    }
    bloecke.push(block(b, &p[4]));
    let o = lauf(bloecke, &[(a, 4.0), (b, 1.0)]);
    let folge: Vec<usize> = o.iter().map(|x| x.0).collect();
    assert_eq!(folge, vec![0, 1, 4, 2, 3]);
    assert_eq!(o[2].1, vec![Grund::Abwechslung]);
}

#[test]
fn new_material_is_followed_by_something_to_recall() {
    let (a, b) = (Id::new(), Id::new());
    let (t, u) = (Id::new(), Id::new());
    let p: Vec<Posten> = (0..4).map(|_| posten()).collect();
    let mut neu1 = block(a, &p[0]);
    neu1.lehrt.insert(t);
    let mut neu2 = block(a, &p[1]);
    neu2.lehrt.insert(u);
    let mut aufgabe = block(a, &p[2]);
    aufgabe.uebung = true;
    aufgabe.braucht.insert(t);
    let mut wackelt = block(b, &p[3]);
    wackelt.luecke = true;
    for x in [&mut neu1, &mut neu2, &mut aufgabe] {
        x.pruefung = Some(6);
    }
    let o = lauf(vec![neu1, neu2, aufgabe, wackelt], &[(a, 3.0), (b, 1.0)]);
    let folge: Vec<usize> = o.iter().map(|x| x.0).collect();
    // The task on the topic, not the next new topic; the shaky one of B follows the second new one.
    assert_eq!(folge, vec![0, 2, 3, 1]);
    assert_eq!(o[1].1, vec![Grund::Pruefung(6), Grund::Wiederholung]);
}

fn tag(s: &str) -> NaiveDate {
    s.parse().unwrap()
}

fn objekt(v: &Vault, pfad: &str, typ: &str, felder: &[(&str, String)]) -> Id {
    let id = Id::new();
    let datei = v.path(&pfad.replace("ID", &id.to_string()));
    std::fs::create_dir_all(datei.parent().unwrap()).unwrap();
    let mut doc = Document::new(id, typ, "X");
    for (k, w) in felder {
        let w: serde_yaml::Value = serde_yaml::from_str(w).unwrap();
        doc.meta.insert((*k).into(), w);
    }
    frontmatter::write(&datei, &doc).unwrap();
    id
}

/// All signals read from a real vault: exam date, due cards, `voraussetzungen` of a lesson.
#[test]
fn reasons_come_from_exam_date_cards_and_prerequisites_of_the_vault() {
    let dir = tempfile::tempdir().unwrap();
    let v = Vault::init(dir.path()).unwrap();
    v.set_device("pc").unwrap();
    let heute = tag("2026-12-14");
    let optik = objekt(
        &v,
        "faecher/optik/fach.md",
        "fach",
        &[("datum", "2026-12-19".into())],
    );
    let mech = objekt(&v, "faecher/mech/fach.md", "fach", &[]);
    let thema = |ordner: &str, fach: Id| {
        objekt(
            &v,
            &format!("faecher/{ordner}/themen/ID-x.md"),
            "thema",
            &[("fach", fach.to_string())],
        )
    };
    let (beugung, fourier) = (thema("optik", optik), thema("optik", optik));
    let (kreisel, pendel) = (thema("mech", mech), thema("mech", mech));
    let knoten = Id::new();
    let lektion = |thema: Id, feld: &str| {
        objekt(
            &v,
            "faecher/optik/lektionen/ID-x.md",
            "lektion",
            &[
                ("fach", optik.to_string()),
                ("thema", thema.to_string()),
                (feld, format!("[{knoten}]")),
            ],
        );
    };
    lektion(beugung, "voraussetzungen");
    lektion(fourier, "knoten");
    let karte = objekt(
        &v,
        "faecher/mech/karten/ID-x.md",
        "karte",
        &[
            ("fach", mech.to_string()),
            ("thema", pendel.to_string()),
            ("art", "mc".into()),
        ],
    );
    let datei = v.path(&format!("faecher/mech/karten/{karte}-x.md"));
    let mut doc = frontmatter::read(&datei).unwrap();
    doc.body = "\n:::frage\nWie lang?\n\n- [ ] kurz\n- [x] lang\n:::\n".into();
    frontmatter::write(&datei, &doc).unwrap();
    let ev = serde_json::json!({"art": "review", "karte": karte.to_string(), "note": 1, "t": "2026-12-01T10:00:00+01:00"});
    log::append(&v.path("reviews"), "pc", ev.as_object().unwrap().clone()).unwrap();
    assert!(!karten::faellige_karten(&v, heute).unwrap()[0].neu);

    let p = |thema: Id| Posten {
        thema: Some(thema),
        ..posten()
    };
    let (p_beugung, p_fourier) = (p(beugung), p(fourier));
    let (p_kreisel, p_pendel) = (p(kreisel), p(pendel));
    let erwartet = [&p_fourier, &p_pendel, &p_beugung, &p_kreisel].map(|p| p.id);
    let fw = |fach, posten| FachWoche {
        fach,
        lerntage: 2.0,
        posten,
        weitere: Weitere::new(),
    };
    let woche = |ab: NaiveDate, faecher| Woche {
        ab,
        titel: None,
        tage: [(ab, Tagesart::Ganz)].into(),
        faecher,
        weitere: Weitere::new(),
    };
    let spaeter = p(beugung);
    let spaeter_id = spaeter.id;
    let plan = Plan {
        id: Id::new(),
        titel: "P".into(),
        wochen: vec![
            woche(
                heute,
                vec![
                    fw(mech, vec![p_kreisel, p_pendel]),
                    fw(optik, vec![p_beugung, p_fourier]),
                ],
            ),
            woche(heute + Duration::days(7), vec![fw(optik, vec![spaeter])]),
        ],
        meilensteine: Vec::new(),
        streichen: Vec::new(),
        hintergrund: Hintergrund::default(),
        text: String::new(),
    };
    let b = begruenden(&v, &[&plan], heute).unwrap().remove(0);
    let ids: Vec<Id> = b.iter().map(|x| x.posten).collect();
    assert_eq!(ids[..4], erwartet);
    assert_eq!(ids[4], spaeter_id);
    assert_eq!(b[0].gruende, ["Prüfung in 5 T.", "Grundlage zuerst"]);
    assert_eq!(b[1].gruende, ["FSRS fällig: 1 Karte", "Wiederholung"]);
    assert_eq!(b[2].gruende, ["Prüfung in 5 T."]);
    // The exam is over by the second week, so it is no reason there.
    assert!(b[4].gruende.is_empty(), "{:?}", b[4].gruende);

    // "Weiter" takes the same order and says why.
    let w = crate::plan::weiter(&v, Some(&plan), heute, &[])
        .unwrap()
        .unwrap();
    assert_eq!(w.punkt_id, erwartet[0]);
    assert_eq!(w.erklaerung, "Prüfung in 5 T. · Grundlage zuerst");

    // So does the card of a posten on Home, and "Weiter" for a posten picked for today.
    let warum = |id| {
        let p = crate::plan::punkt_ziel(&v, Some(&plan), heute, id).unwrap();
        p.unwrap().erklaerung
    };
    assert_eq!(warum(erwartet[0]), "Prüfung in 5 T. · Grundlage zuerst");
    assert_eq!(warum(erwartet[1]), "FSRS fällig: 1 Karte · Wiederholung");
    assert_eq!(warum(spaeter_id), "Steht in deinem Tag.");
    let w = crate::plan::weiter(&v, Some(&plan), heute, &[erwartet[1]])
        .unwrap()
        .unwrap();
    assert_eq!(w.erklaerung, "FSRS fällig: 1 Karte · Wiederholung");
}
