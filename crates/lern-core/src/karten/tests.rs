use chrono::NaiveDate;
use serde_json::json;

use super::*;
use crate::lernzeit;

const TEST_TAG: &str = "2026-10-30";

fn t(s: &str) -> DateTime<FixedOffset> {
    DateTime::parse_from_rfc3339(s).unwrap()
}

fn tag(s: &str) -> NaiveDate {
    s.parse().unwrap()
}

fn um(tag: &str, uhr: &str) -> DateTime<FixedOffset> {
    t(&format!("{tag}T{uhr}:00+01:00"))
}

struct Fix {
    _dir: tempfile::TempDir,
    v: Vault,
    fach: Id,
    thema: Id,
}

/// A subject with an exam date and one topic.
fn fix(datum: Option<&str>) -> Fix {
    let dir = tempfile::tempdir().unwrap();
    let v = Vault::init(dir.path()).unwrap();
    v.set_device("pc").unwrap();
    let mut fach = objekte::create(&v, Typ::Fach, "Festkörper (Beispiel)", None).unwrap();
    fach.doc.set("kurz", "E4");
    if let Some(d) = datum {
        fach.doc.set("datum", d);
    }
    crate::frontmatter::write(&fach.path, &fach.doc).unwrap();
    let fach_id = fach.id().unwrap();
    let thema = objekte::create(&v, Typ::Thema, "Drude", Some(fach_id)).unwrap();
    Fix {
        _dir: dir,
        thema: thema.id().unwrap(),
        fach: fach_id,
        v,
    }
}

impl Fix {
    fn knoten(&self, titel: &str, art: &str, extra: &str, body: &str) -> Id {
        let id = Id::new();
        let text = format!(
            "---\nid: {id}\ntyp: knoten\nschema: 1\ntitel: '{titel}'\nart: {art}\nfach: {}\nthemen:\n- {}\n{extra}---\n{body}\n",
            self.fach, self.thema
        );
        std::fs::write(self.v.path("knoten").join(format!("{id}-k.md")), text).unwrap();
        id
    }

    fn mc(&self, richtig: &[usize]) -> Id {
        let id = Id::new();
        let optionen: Vec<String> = (0..3)
            .map(|i| {
                let kreuz = if richtig.contains(&i) { 'x' } else { ' ' };
                format!("- [{kreuz}] Option $x_{i}$")
            })
            .collect();
        let mut doc = Document::new(id, "karte", "Frage");
        doc.set("art", "mc");
        doc.set("fach", self.fach.to_string());
        doc.set("thema", self.thema.to_string());
        doc.set("quelle", "Beispiel");
        doc.body = format!(
            ":::frage\nWas gilt für $n$?\n\n{}\n:::\n\n:::loesung\nDarum.\n:::\n",
            optionen.join("\n")
        );
        let dir = objekte::find(&self.v, self.fach)
            .unwrap()
            .unwrap()
            .path
            .parent()
            .unwrap()
            .join("karten");
        std::fs::create_dir_all(&dir).unwrap();
        crate::frontmatter::write(&dir.join(format!("{id}-frage.md")), &doc).unwrap();
        id
    }

    /// A node with a list of topics of its own, any of them.
    fn knoten_in(&self, art: &str, themen: &[Id]) -> Id {
        let id = Id::new();
        let liste: String = themen.iter().map(|t| format!("- {t}\n")).collect();
        let text = format!(
            "---\nid: {id}\ntyp: knoten\nschema: 1\ntitel: X\nart: {art}\nfach: {}\nthemen:\n{liste}---\n$x$\n",
            self.fach
        );
        std::fs::write(self.v.path("knoten").join(format!("{id}-x.md")), text).unwrap();
        id
    }

    fn formelkarte(&self, thema: Option<Id>) -> Id {
        let id = Id::new();
        let mut doc = Document::new(id, "karte", "Drude: Leitfähigkeit");
        doc.set("art", "formel");
        doc.set("fach", self.fach.to_string());
        if let Some(t) = thema {
            doc.set("thema", t.to_string());
        }
        doc.body = ":::frage\nLeitfähigkeit\n:::\n\n:::loesung\n$$x$$\n:::\n".into();
        let dir = objekte::find(&self.v, self.fach)
            .unwrap()
            .unwrap()
            .path
            .parent()
            .unwrap()
            .join("karten");
        std::fs::create_dir_all(&dir).unwrap();
        crate::frontmatter::write(&dir.join(format!("{id}-formel.md")), &doc).unwrap();
        id
    }

    fn review(&self, karte: &str, note: u8, wann: DateTime<FixedOffset>) {
        bewerten(&self.v, "S", karte, note, wann).unwrap();
    }

    fn ids(&self, heute: &str) -> Vec<String> {
        faellige_karten(&self.v, tag(heute))
            .unwrap()
            .into_iter()
            .map(|f| f.karte.id)
            .collect()
    }
}

#[test]
fn nodes_become_cards_only_for_atomic_kinds() {
    let f = fix(None);
    let formel = f.knoten(
        "Leitfähigkeit",
        "formel",
        "gueltig_wenn: 'freie Elektronen'\ngrenzfaelle:\n- 'tau → 0'\nfallen:\n- 'Nicht m*'\n",
        "$$\\sigma = ne^2\\tau/m$$",
    );
    let begriff = f.knoten(
        "Loch: negative effektive Masse",
        "begriff",
        "aussage: 'Fehlendes Elektron.'\n",
        "Oberkante.",
    );
    let groesse = f.knoten("k_BT", "groessenordnung", "aussage: '26 meV'\n", "$k_BT$");
    f.knoten("Methode", "methode", "", "");
    f.knoten("Aussage", "aussage", "", "");
    let karten: Vec<Karte> = faellige_karten(&f.v, tag(TEST_TAG))
        .unwrap()
        .into_iter()
        .map(|x| x.karte)
        .collect();
    assert_eq!(karten.len(), 3);
    let k = |id: Id| karten.iter().find(|k| k.id == id.to_string()).unwrap();
    assert_eq!(k(formel).art, KartenArt::Formel);
    assert_eq!(k(formel).antwort, "$$\\sigma = ne^2\\tau/m$$");
    assert_eq!(k(formel).gueltig_wenn.as_deref(), Some("freie Elektronen"));
    assert_eq!(k(formel).grenzfaelle, ["tau → 0"]);
    assert_eq!(k(formel).fallen, ["Nicht m*"]);
    assert_eq!(k(formel).thema_titel.as_deref(), Some("Drude"));
    assert!(!k(formel).stichworte_zuerst);
    assert_eq!(
        k(formel).frage,
        "Wie lautet die Formel für „Leitfähigkeit“?"
    );
    assert_eq!(k(formel).auftrag, "Und wann gilt sie?");
    // The title of a term must not give the answer away.
    assert_eq!(k(begriff).frage, "Was bedeutet „Loch“?");
    assert_eq!(k(begriff).auftrag, "");
    assert_eq!(k(begriff).antwort, "Fehlendes Elektron.\n\nOberkante.");
    assert_eq!(k(groesse).art, KartenArt::Groessenordnung);
}

#[test]
fn a_confused_pair_is_one_card_whichever_side_names_it() {
    let f = fix(None);
    let a = f.knoten("Drude", "aussage", "aussage: 'Klassisch.'\n", "");
    let b = f.knoten(
        "Sommerfeld",
        "methode",
        &format!("aussage: 'Quantenstatistik.'\nverwechselbar_mit:\n- {a}\n"),
        "",
    );
    let karten = faellige_karten(&f.v, tag(TEST_TAG)).unwrap();
    assert_eq!(karten.len(), 1);
    let k = &karten[0].karte;
    assert_eq!(k.art, KartenArt::Verwechslung);
    assert_eq!(k.id, format!("v-{}-{}", a.min(b), a.max(b)));
    // The smaller ID comes first, and two IDs of one millisecond fall either way.
    let (erst, zweit) = if a < b {
        ("Drude", "Sommerfeld")
    } else {
        ("Sommerfeld", "Drude")
    };
    assert_eq!(
        k.frage,
        format!("Worin unterscheiden sich „{erst}“ und „{zweit}“?")
    );
    assert!(k.antwort.contains("**Drude:** Klassisch."));
    assert!(k.antwort.contains("**Sommerfeld:** Quantenstatistik."));
}

#[test]
fn proposals_in_the_inbox_are_no_cards() {
    let f = fix(None);
    let dir = f.v.path("eingang").join("knoten");
    std::fs::create_dir_all(&dir).unwrap();
    let id = Id::new();
    std::fs::write(
        dir.join(format!("{id}-x.md")),
        format!("---\nid: {id}\ntyp: knoten\nschema: 1\ntitel: X\nart: formel\n---\n$x$\n"),
    )
    .unwrap();
    assert!(f.ids(TEST_TAG).is_empty());
}

#[test]
fn state_is_the_replay_of_the_log_on_every_device() {
    let f = fix(None);
    let schritte = [
        ("pc", "2026-10-01T10:00:00+02:00", 3),
        ("laptop", "2026-10-04T09:00:00+02:00", 3),
        ("pc", "2026-10-09T20:00:00+02:00", 1),
        ("laptop", "2026-10-09T20:05:00+02:00", 3),
        ("pc", "2026-10-12T08:00:00+02:00", 2),
    ];
    for (geraet, wann, note) in schritte {
        let event = json!({"art": "review", "karte": "K", "note": note, "quelle": "karte",
            "hinweise": 0, "t": wann});
        let Value::Object(event) = event else {
            unreachable!()
        };
        log::append(&f.v.path("reviews"), geraet, event).unwrap();
    }
    // By hand along the same steps, with the days in between.
    let g = fsrs::erste(3);
    let g = fsrs::weiter(g, 3, 3);
    let g = fsrs::weiter(g, 5, 1);
    let g = fsrs::weiter(g, 0, 3);
    let g = fsrs::weiter(g, 3, 2);

    let s = stand(&f.v).unwrap();
    assert_eq!(s["K"].gedaechtnis, g);
    assert_eq!(s["K"].wiederholungen, 5);
    assert_eq!(s["K"].letzte, tag("2026-10-12"));
    assert_eq!(s["K"].letzte_note, 2);
    // Recomputing changes nothing, and nothing but the logs exists.
    assert_eq!(stand(&f.v).unwrap(), s);
    let dateien: Vec<_> = std::fs::read_dir(f.v.path("reviews"))
        .unwrap()
        .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
        .filter(|n| n != ".gitkeep")
        .collect();
    assert_eq!(dateien.len(), 2, "{dateien:?}");
    assert!(dateien.iter().all(|n| n.ends_with(".jsonl")));
}

#[test]
fn nonsense_lines_are_left_out_of_the_replay() {
    let ev = |v: Value| v.as_object().unwrap().clone();
    let events = [
        ev(json!({"art": "review", "karte": "K", "note": 3, "t": "2026-10-01T10:00:00+02:00"})),
        ev(json!({"art": "review", "karte": "K", "note": 9, "t": "2026-10-02T10:00:00+02:00"})),
        ev(json!({"art": "review", "karte": "K", "note": 3, "t": "gestern"})),
        ev(json!({"art": "review", "karte": "", "note": 3, "t": "2026-10-02T10:00:00+02:00"})),
        ev(json!({"art": "wiederholen_ende", "sitzung": "S", "t": "2026-10-02T10:00:00+02:00"})),
    ];
    let s = stand_berechnen(&events);
    assert_eq!(s.len(), 1);
    assert_eq!(s["K"].wiederholungen, 1);
}

#[test]
fn a_card_is_due_after_its_interval_and_again_at_once_after_a_failure() {
    let f = fix(None);
    let id = f.knoten("Formel", "formel", "", "$x$").to_string();
    f.review(&id, 3, um("2026-10-01", "10:00"));
    // Good on a new card: S = 2.3065, 2 days at target 0.9.
    assert!(f.ids("2026-10-01").is_empty());
    assert!(f.ids("2026-10-02").is_empty());
    assert_eq!(f.ids("2026-10-03"), [id.as_str()]);

    f.review(&id, 1, um("2026-10-03", "10:00"));
    assert_eq!(f.ids("2026-10-03"), [id.as_str()]);
    f.review(&id, 3, um("2026-10-03", "10:05"));
    assert!(f.ids("2026-10-03").is_empty());
    assert_eq!(f.ids("2026-10-30"), [id]);
}

#[test]
fn the_target_rises_three_weeks_before_the_exam_and_not_after_it() {
    let z = |tage_bis| ziel_behaltensrate(ZIEL_STANDARD, tage_bis, false);
    assert_eq!(z(None), ZIEL_STANDARD);
    assert_eq!(z(Some(22)), ZIEL_STANDARD);
    assert_eq!(z(Some(21)), ZIEL_PRUEFUNG);
    assert_eq!(z(Some(0)), ZIEL_PRUEFUNG);
    assert_eq!(z(Some(-1)), ZIEL_STANDARD);

    // The same log: S = 39.2 is due after 29 days at 0.92, after 39 at 0.90. On the day in
    // between the card counts only if its exam is at most three weeks away.
    for (datum, faellig) in [("2027-06-01", false), ("2027-01-15", true)] {
        let f = fix(Some(datum));
        let id = f.knoten("Formel", "formel", "", "$x$").to_string();
        f.review(&id, 3, um("2026-11-20", "10:00"));
        f.review(&id, 3, um("2026-11-23", "10:00"));
        f.review(&id, 3, um("2026-11-30", "10:00"));
        let s = stand(&f.v).unwrap()[&id];
        assert_eq!((s.faellig_am(ZIEL_STANDARD) - s.letzte).num_days(), 39);
        assert_eq!((s.faellig_am(ZIEL_PRUEFUNG) - s.letzte).num_days(), 29);
        assert_eq!(f.ids("2026-12-29").contains(&id), faellig, "{datum}");
    }
}

/// Test list 11 and 14: "nicht ganz vergessen" comes much less often than "muss", and more
/// often in the last three weeks before the exam than before.
#[test]
fn the_importance_of_its_topic_sets_how_soon_a_card_comes_back() {
    use crate::stufen::{self, Wer, Wichtigkeit};
    let lauf = |datum: &str, w: Wichtigkeit| {
        let f = fix(Some(datum));
        let id = f.knoten("Formel", "formel", "", "$x$").to_string();
        f.review(&id, 3, um("2026-11-20", "10:00"));
        f.review(&id, 3, um("2026-11-23", "10:00"));
        f.review(&id, 3, um("2026-11-30", "10:00"));
        let thema = f.thema.to_string();
        stufen::setzen(
            &f.v,
            um("2026-11-30", "11:00"),
            &thema,
            Some(w),
            Wer::Nutzer,
        )
        .unwrap();
        let s = stand(&f.v).unwrap()[&id];
        // The first day it is due again, in days after the last review.
        (1..400)
            .find(|n| {
                let tag = s.letzte.checked_add_days(chrono::Days::new(*n)).unwrap();
                f.ids(&tag.to_string()).contains(&id)
            })
            .unwrap()
    };
    let fern = "2027-06-01";
    let (selten, normal, oft) = (
        lauf(fern, Wichtigkeit::NichtVergessen),
        lauf(fern, Wichtigkeit::Behalten),
        lauf(fern, Wichtigkeit::Muss),
    );
    // S = 39.2: 39 days at 0.90 (both `behalten` and `muss` by default); much longer at 0.80.
    assert_eq!(normal, 39);
    assert_eq!(oft, normal);
    assert!(selten > normal + 30, "{selten} {normal} {oft}");
    // Exam on 15. 1.: from 25. 12. on the target is 0.92, due after 29 days on 29. 12.
    assert_eq!(lauf("2027-01-15", Wichtigkeit::NichtVergessen), 29);
    assert_eq!(lauf("2027-01-15", Wichtigkeit::Muss), 29);
}

#[test]
fn multiple_choice_comes_at_any_stage_of_its_topic() {
    let f = fix(None);
    let mc = f.mc(&[1]).to_string();
    f.knoten("Methode", "methode", "", "");
    let z = zaehlen(&f.v, tag(TEST_TAG)).unwrap();
    assert_eq!((z.gesperrt, z.je_art[&KartenArt::Mc]), (0, 1));
    assert_eq!(f.ids(TEST_TAG), [mc]);
    let karte = &faellige_karten(&f.v, tag(TEST_TAG)).unwrap()[0].karte;
    assert!(karte.stichworte_zuerst);
    assert_eq!(karte.richtig, [1]);
    assert_eq!(karte.quelle.as_deref(), Some("Beispiel"));
    assert_eq!(karte.antwort, "Darum.");
    assert_eq!(karte.frage, "Was gilt für $n$?");
}

/// Decided 24. 11.: cards come at every stage, also before the first method of the topic.
#[test]
fn every_card_of_a_known_topic_comes_without_waiting_for_a_stage() {
    let f = fix(None);
    let a = f.knoten("A", "formel", "", "$a$");
    f.knoten("L", "begriff", "aussage: 'x'\n", "");
    f.knoten("k", "groessenordnung", "aussage: 'x'\n", "");
    f.knoten("P", "aussage", &format!("verwechselbar_mit:\n- {a}\n"), "");
    f.formelkarte(Some(f.thema));
    f.mc(&[1]);

    assert_eq!(f.ids(TEST_TAG).len(), 6);
    let r = wiederholen_heute(&f.v, um(TEST_TAG, "10:00")).unwrap();
    assert!(!r.karten.is_empty() && !r.wartet_auf_stufe);
    assert_eq!(zaehlen(&f.v, tag(TEST_TAG)).unwrap().gesperrt, 0);
    assert!(
        pruefe(&f.v).unwrap().1.is_empty(),
        "no warning about stages"
    );
}

#[test]
fn nothing_waits_in_a_vault_without_cards() {
    let f = fix(None);
    let r = wiederholen_heute(&f.v, um(TEST_TAG, "10:00")).unwrap();
    assert!(r.karten.is_empty() && !r.wartet_auf_stufe);
}

#[test]
fn the_lock_leaves_reviews_and_their_state_alone() {
    let f = fix(None);
    let id = f.knoten_in("formel", &[Id::new()]).to_string();
    f.review(&id, 3, um("2026-10-01", "10:00"));
    f.review(&id, 3, um("2026-10-03", "10:00"));
    let vorher = stand(&f.v).unwrap();
    let zeilen = log::read_all(&f.v.path("reviews")).unwrap().events;

    // Its topic is gone: it waits, with its history.
    assert!(f.ids("2026-10-30").is_empty());
    let r = wiederholen_heute(&f.v, um("2026-10-30", "10:00")).unwrap();
    assert!(r.wartet_auf_stufe);
    zaehlen(&f.v, tag("2026-10-30")).unwrap();
    assert_eq!(stand(&f.v).unwrap(), vorher);
    assert_eq!(log::read_all(&f.v.path("reviews")).unwrap().events, zeilen);
}

#[test]
fn a_node_of_two_topics_stands_under_the_known_one() {
    let f = fix(None);
    let hall = objekte::create(&f.v, Typ::Thema, "Hall", Some(f.fach)).unwrap();
    f.knoten_in("formel", &[Id::new(), hall.id().unwrap()]);
    let karten = faellige_karten(&f.v, tag(TEST_TAG)).unwrap();
    assert_eq!(karten.len(), 1);
    assert_eq!(karten[0].karte.thema_titel.as_deref(), Some("Hall"));
}

#[test]
fn a_pair_is_locked_while_one_side_has_no_known_topic() {
    let f = fix(None);
    let fremd = f.knoten_in("aussage", &[Id::new()]);
    f.knoten(
        "A",
        "aussage",
        &format!("verwechselbar_mit:\n- {fremd}\n"),
        "",
    );
    assert!(f.ids(TEST_TAG).is_empty());
    assert_eq!(zaehlen(&f.v, tag(TEST_TAG)).unwrap().gesperrt, 1);
}

#[test]
fn a_card_without_a_topic_stays_locked_and_is_reported() {
    let f = fix(None);
    let karte = f.formelkarte(None);
    let knoten = f.knoten_in("formel", &[]);
    let texte = |f: &Fix| -> Vec<String> {
        let (_, befunde) = pruefe(&f.v).unwrap();
        befunde.into_iter().map(|(_, b)| b.text).collect()
    };
    assert!(f.ids(TEST_TAG).is_empty());
    assert_eq!(zaehlen(&f.v, tag(TEST_TAG)).unwrap().gesperrt, 2);

    let t = texte(&f);
    assert_eq!(t.len(), 2, "{t:?}");
    assert!(t.iter().all(|x| x.contains("nie fällig")), "{t:?}");
    assert!(t.iter().all(|x| !x.contains("Stufe")), "{t:?}");
    let (_, befunde) = pruefe(&f.v).unwrap();
    for id in [karte, knoten] {
        let name = id.to_string();
        assert!(befunde
            .iter()
            .any(|(p, _)| p.to_string_lossy().contains(&name)));
    }
}

#[test]
fn multiple_choice_is_graded_by_right_or_wrong() {
    let f = fix(None);
    let mc = f.mc(&[0, 2]).to_string();
    let jetzt = um("2026-10-30", "10:00");
    let antwort = |gewaehlt: &[usize], weiss_nicht| McAntwort {
        stichworte: "  Pauli  ".into(),
        weiss_nicht,
        gewaehlt: gewaehlt.to_vec(),
    };
    let e = |a: McAntwort| mc_bewerten(&f.v, "S", &mc, &a, jetzt).unwrap();
    let ergebnis = |richtig, note| McErgebnis { richtig, note };
    assert_eq!(e(antwort(&[2, 0], false)), ergebnis(true, 3));
    // One of two is not right: all right options have to be chosen.
    assert_eq!(e(antwort(&[0], false)), ergebnis(false, 1));
    assert_eq!(e(antwort(&[0, 1, 2], false)), ergebnis(false, 1));
    // A lucky guess after "Weiß ich nicht" is no Good.
    assert_eq!(e(antwort(&[0, 2], true)), ergebnis(true, 2));
    assert_eq!(e(antwort(&[1], true)), ergebnis(false, 1));

    let events = log::read_all(&f.v.path("reviews")).unwrap().events;
    assert_eq!(events[0]["stichworte"], "Pauli");
    assert_eq!(events[0]["gewaehlt"], json!([0, 2]));
    assert_eq!(events[0]["quelle"], "karte");
    assert_eq!(events[0]["hinweise"], 0);
    assert!(events[0].get("weiss_nicht").is_none());
    assert_eq!(events[3]["weiss_nicht"], true);

    assert!(mc_bewerten(&f.v, "S", "gibtsnicht", &antwort(&[0], false), jetzt).is_err());
    let knoten = f.knoten("Formel", "formel", "", "$x$").to_string();
    assert!(mc_bewerten(&f.v, "S", &knoten, &antwort(&[0], false), jetzt).is_err());
}

#[test]
fn options_change_their_place_by_day_not_their_index() {
    let f = fix(None);
    f.mc(&[1]);
    let reihenfolge = |heute: &str| -> Vec<usize> {
        faellige_karten(&f.v, tag(heute)).unwrap()[0]
            .karte
            .optionen
            .iter()
            .map(|o| o.index)
            .collect()
    };
    assert_eq!(reihenfolge("2026-10-30"), reihenfolge("2026-10-30"));
    let tage: BTreeSet<Vec<usize>> = (1..=9)
        .map(|d| reihenfolge(&format!("2026-11-0{d}")))
        .collect();
    assert!(tage.len() > 1);
    for o in &faellige_karten(&f.v, tag(TEST_TAG)).unwrap()[0]
        .karte
        .optionen
    {
        assert_eq!(o.text, format!("Option $x_{}$", o.index));
    }
}

fn faellig(neu: bool, stichworte: bool) -> Faellig {
    Faellig {
        gebiet: false,
        karte: Karte {
            id: Id::new().to_string(),
            art: KartenArt::Formel,
            frage: String::new(),
            auftrag: String::new(),
            antwort: String::new(),
            gueltig_wenn: None,
            grenzfaelle: Vec::new(),
            fallen: Vec::new(),
            optionen: Vec::new(),
            richtig: Vec::new(),
            stichworte_zuerst: stichworte,
            ohne_optionen: false,
            thema_titel: None,
            quelle: None,
            luecke: None,
            thema: None,
            eintippen: false,
            bild_verdeckung: None,
            pruefpunkte: None,
        },
        neu,
        schwach: false,
        fach: None,
    }
}

impl Fix {
    fn setze(&self, id: Id, feld: &str, wert: &str) {
        let mut o = objekte::find(&self.v, id).unwrap().unwrap();
        o.doc.set(feld, wert);
        crate::frontmatter::write(&o.path, &o.doc).unwrap();
    }

    fn haenge_an(&self, id: Id, text: &str) {
        let mut o = objekte::find(&self.v, id).unwrap().unwrap();
        o.doc.body.push_str(text);
        crate::frontmatter::write(&o.path, &o.doc).unwrap();
    }

    fn karte(&self, id: Id) -> Karte {
        faellige_karten(&self.v, tag("2026-12-31"))
            .unwrap()
            .into_iter()
            .map(|f| f.karte)
            .find(|k| k.id == id.to_string())
            .expect("card is due")
    }

    fn antworte(&self, id: Id, gewaehlt: &[usize]) -> McErgebnis {
        let antwort = McAntwort {
            gewaehlt: gewaehlt.to_vec(),
            ..McAntwort::default()
        };
        let wann = um("2026-11-01", "10:00");
        mc_bewerten(&self.v, "S", &id.to_string(), &antwort, wann).unwrap()
    }
}

#[test]
fn recognizing_is_enough_stays_multiple_choice_for_good() {
    let f = fix(None);
    let id = f.mc(&[1]);
    for _ in 0..4 {
        f.antworte(id, &[1]);
    }
    let k = f.karte(id);
    assert!(k.stichworte_zuerst && !k.optionen.is_empty() && !k.ohne_optionen);
}

#[test]
fn a_card_to_be_produced_leaves_multiple_choice_after_two_right_answers() {
    let f = fix(None);
    let id = f.mc(&[1]);
    f.setze(id, "tiefe", "koennen");
    let vorher = f.karte(id);
    assert!(vorher.stichworte_zuerst && !vorher.optionen.is_empty());

    f.antworte(id, &[1]);
    assert!(f.karte(id).stichworte_zuerst);
    f.antworte(id, &[1]);
    let frei = f.karte(id);
    assert!(!frei.stichworte_zuerst && frei.ohne_optionen);
    assert!(frei.optionen.is_empty() && frei.richtig.is_empty());
    assert_eq!(frei.auftrag, "");
    assert_eq!(frei.antwort, "- Option $x_1$\n\nDarum.");

    // "Mit Mühe" stays, "Wusste ich nicht" goes back and says so at once.
    let text = id.to_string();
    let spaeter = um("2026-11-02", "10:00");
    assert_eq!(bewerten(&f.v, "S", &text, 2, spaeter).unwrap(), None);
    assert!(f.karte(id).ohne_optionen);
    let zurueck = bewerten(&f.v, "S", &text, 1, um("2026-11-03", "10:00"))
        .unwrap()
        .expect("back to multiple choice");
    assert!(zurueck.stichworte_zuerst && !zurueck.optionen.is_empty());
    assert!(f.karte(id).stichworte_zuerst);

    // And it starts over: one right answer is not enough.
    f.antworte(id, &[1]);
    assert!(f.karte(id).stichworte_zuerst);
}

#[test]
fn a_plain_failure_of_a_card_without_a_form_changes_nothing() {
    let f = fix(None);
    let k = f.knoten("Drude", "formel", "", "$$s$$");
    let wann = um("2026-11-01", "10:00");
    assert_eq!(bewerten(&f.v, "S", &k.to_string(), 1, wann).unwrap(), None);
}

#[test]
fn a_wrong_or_lucky_answer_starts_the_count_over() {
    let f = fix(None);
    let id = f.mc(&[1]);
    f.setze(id, "tiefe", "koennen");
    f.antworte(id, &[1]);
    f.antworte(id, &[0]);
    f.antworte(id, &[1]);
    assert!(f.karte(id).stichworte_zuerst);
    let geraten = McAntwort {
        gewaehlt: vec![1],
        weiss_nicht: true,
        ..McAntwort::default()
    };
    let wann = um("2026-11-01", "10:00");
    mc_bewerten(&f.v, "S", &id.to_string(), &geraten, wann).unwrap();
    f.antworte(id, &[1]);
    assert!(f.karte(id).stichworte_zuerst);
    f.antworte(id, &[1]);
    assert!(f.karte(id).ohne_optionen);
}

#[test]
fn the_number_of_right_answers_is_a_setting_and_acts_at_once() {
    let f = fix(None);
    let id = f.mc(&[1]);
    f.setze(id, "tiefe", "koennen");
    f.antworte(id, &[1]);
    f.antworte(id, &[1]);
    assert!(f.karte(id).ohne_optionen);
    let g = lernzeit::karten_grenzen(&f.v);
    let mit = |mc_richtig| lernzeit::KartenGrenzen { mc_richtig, ..g };
    lernzeit::setze_karten_grenzen(&f.v, mit(3)).unwrap();
    assert!(f.karte(id).stichworte_zuerst);
    lernzeit::setze_karten_grenzen(&f.v, mit(1)).unwrap();
    assert!(f.karte(id).ohne_optionen);
}

#[test]
fn the_back_of_a_multiple_choice_card_can_be_written_out() {
    let f = fix(None);
    let id = f.mc(&[1]);
    f.setze(id, "tiefe", "koennen");
    f.haenge_an(id, "\n:::antwort\nAusführlich.\n:::\n");
    f.antworte(id, &[1]);
    f.antworte(id, &[1]);
    assert_eq!(f.karte(id).antwort, "Ausführlich.");
}

const MC_BLOCK: &str = ":::mc\nWelche Formel?\n\n- [ ] $a$\n- [x] $b$\n:::\n";

#[test]
fn a_formula_or_node_with_a_multiple_choice_form_starts_there() {
    let f = fix(None);
    let datei = f.formelkarte(Some(f.thema));
    f.haenge_an(datei, &format!("\n{MC_BLOCK}"));
    let knoten = f.knoten("Hall", "formel", "", &format!("$$R$$\n\n{MC_BLOCK}"));
    let ohne = f.knoten("Drude", "formel", "tiefe: koennen\n", "$$s$$");

    for id in [datei, knoten] {
        let k = f.karte(id);
        assert_eq!(k.art, KartenArt::Formel);
        assert!(k.stichworte_zuerst, "{k:?}");
        assert_eq!(k.frage, "Welche Formel?");
        assert_eq!(k.richtig, [1]);
    }
    // The block is the other form, not part of the answer.
    assert_eq!(f.karte(knoten).antwort, "$$R$$");
    // No multiple choice form: a plain question as ever, whatever `tiefe` says.
    let k = f.karte(ohne);
    assert!(!k.stichworte_zuerst && !k.ohne_optionen);

    assert!(f.antworte(knoten, &[1]).richtig);
    f.antworte(knoten, &[1]);
    let k = f.karte(knoten);
    assert!(k.ohne_optionen);
    assert_eq!(k.frage, "Wie lautet die Formel für „Hall“?");
}

#[test]
fn a_node_with_plain_reviews_does_not_fall_back_when_it_gets_a_form() {
    let f = fix(None);
    let k = f.knoten("Hall", "formel", "", &format!("$$R$$\n\n{MC_BLOCK}"));
    f.review(&k.to_string(), 3, um("2026-11-01", "10:00"));
    assert!(f.karte(k).ohne_optionen);
}

#[test]
fn recognizing_keeps_a_formula_with_a_form_in_multiple_choice() {
    let f = fix(None);
    let body = format!("$$R$$\n\n{MC_BLOCK}");
    let k = f.knoten("Hall", "formel", "tiefe: erkennen\n", &body);
    f.antworte(k, &[1]);
    f.antworte(k, &[1]);
    assert!(f.karte(k).stichworte_zuerst);
}

#[test]
fn the_schedule_does_not_care_about_the_form() {
    let f = fix(None);
    let id = f.mc(&[1]);
    f.setze(id, "tiefe", "koennen");
    let z = zaehlen(&f.v, tag(TEST_TAG)).unwrap();
    assert_eq!(z.je_art[&KartenArt::Mc], 1);
    // Both forms are one card: one history under one ID.
    f.antworte(id, &[1]);
    f.antworte(id, &[1]);
    let wann = um("2026-11-01", "10:00");
    bewerten(&f.v, "S", &id.to_string(), 3, wann).unwrap();
    assert_eq!(stand(&f.v).unwrap()[&id.to_string()].wiederholungen, 3);
}

#[test]
fn pruefe_reports_what_is_wrong_with_the_forms() {
    let f = fix(None);
    let unbekannt = f.mc(&[1]);
    f.setze(unbekannt, "tiefe", "vielleicht");
    let ohne = f.formelkarte(Some(f.thema));
    f.setze(ohne, "tiefe", "erkennen");
    let body = ":::mc\nFrage\n\n- [ ] nur eine\n:::";
    let kaputt = f.knoten("Kaputt", "formel", "", body);
    let (_, befunde) = pruefe(&f.v).unwrap();
    let texte: Vec<String> = befunde.into_iter().map(|(_, b)| b.text).collect();
    let da = |t: &str| texte.iter().any(|x| x.contains(t));
    assert!(da("unbekannte tiefe"), "{texte:?}");
    assert!(da("tiefe: erkennen ohne Block"), "{texte:?}");
    assert!(da("Block :::mc"), "{texte:?}");
    // A broken block costs the multiple choice form, not the card.
    assert!(!f.karte(kaputt).stichworte_zuerst);
}

#[test]
fn cards_carry_a_valid_image_occlusion_and_old_cards_stay_as_they_were() {
    let f = fix(None);
    let bild = "bild_verdeckung:\n  bild_pfad: anhang/schaltung.png\n  felder:\n  - {id: r1, x: 0.1, y: 0.2, breite: 0.2, hoehe: 0.1, loesung: R1}\n  - {id: c1, x: 0.5, y: 0.5, breite: 0.1, hoehe: 0.1, loesung: C1, hinweis: Kondensator}\n";
    let mit = f.knoten(
        "Schaltung",
        "begriff",
        &format!("aussage: 'RC-Glied.'\n{bild}"),
        "",
    );
    let kaputt = f.knoten(
        "Kaputt",
        "begriff",
        "aussage: 'X.'\nbild_verdeckung:\n  bild_pfad: ../geheim.png\n  felder: []\n",
        "",
    );
    let alt = f.knoten("Loch", "begriff", "aussage: 'Fehlendes Elektron.'\n", "");

    let v = f.karte(mit).bild_verdeckung.expect("valid occlusion");
    assert_eq!(v.bild_pfad, "anhang/schaltung.png");
    assert_eq!(v.felder.len(), 2);
    assert_eq!(v.felder[1].hinweis.as_deref(), Some("Kondensator"));
    // Without the screen the picture is missing: the voice round leaves the card for later.
    assert!(!super::stimme::sprechbar(&f.karte(mit)));
    assert!(super::stimme::sprechbar(&f.karte(alt)));
    // Broken: the card still comes, without the picture, and `lern pruefe` says why.
    assert_eq!(f.karte(kaputt).bild_verdeckung, None);
    let (_, befunde) = pruefe(&f.v).unwrap();
    let texte: Vec<String> = befunde.into_iter().map(|(_, b)| b.text).collect();
    assert!(
        texte
            .iter()
            .any(|t| t.contains("bild_verdeckung: bild_pfad")),
        "{texte:?}"
    );
    assert!(
        texte
            .iter()
            .any(|t| t.contains("bild_verdeckung: keine Felder")),
        "{texte:?}"
    );
    // A card without the field looks to the app exactly as before: no new key.
    let karte = f.karte(alt);
    assert_eq!(karte.bild_verdeckung, None);
    let json = serde_json::to_value(&karte).unwrap();
    assert!(json.get("bild_verdeckung").is_none(), "{json}");
    assert_eq!(json["antwort"], "Fehlendes Elektron.");
}

fn logge_sitzung(f: &Fix, e: Value) {
    let Value::Object(m) = e else { panic!() };
    log::append(&f.v.path("sitzungen"), "pc", m).unwrap();
}

#[test]
fn cards_of_a_weak_topic_come_first_and_sooner() {
    let f = fix(None);
    let zweites = objekte::create(&f.v, Typ::Thema, "Hall", Some(f.fach)).unwrap();
    let schwach = f.knoten_in("formel", &[f.thema]);
    let gut = f.knoten_in("formel", &[zweites.id().unwrap()]);
    f.knoten_in("methode", &[f.thema, zweites.id().unwrap()]);
    let (s, g) = (schwach.to_string(), gut.to_string());
    f.review(&s, 3, um("2026-10-01", "10:00"));
    f.review(&g, 3, um("2026-10-01", "10:00"));

    // A task of the first topic goes badly on the next day.
    let aufgabe = Id::new();
    let ordner = objekte::find(&f.v, f.fach).unwrap().unwrap().path;
    let ordner = ordner.parent().unwrap().join("lektionen");
    std::fs::create_dir_all(&ordner).unwrap();
    std::fs::write(
        ordner.join(format!("{aufgabe}-a.md")),
        format!(
            "---\nid: {aufgabe}\ntyp: lektion\nschema: 1\ntitel: Aufgabe\nfach: {}\nthema: {}\n\
             rolle: uebung\n---\n## A {{#s-a verdeckt_ab=C}}\n\n:::frage\nWas?\n:::\n",
            f.fach, f.thema
        ),
    )
    .unwrap();
    let l = aufgabe.to_string();
    logge_sitzung(
        &f,
        json!({"art":"start","modus":"lern","lektion":l,"sitzung":"A",
               "t":"2026-10-02T10:00:00+01:00"}),
    );
    logge_sitzung(
        &f,
        json!({"art":"versuch","schritt":"s-a","lektion":l,"sitzung":"A","text":"x",
               "ergebnis":"falsch","t":"2026-10-02T10:01:00+01:00"}),
    );

    let stand_a = stand(&f.v).unwrap()[&s];
    let ueblich = stand_a.faellig_am(ZIEL_STANDARD);
    let frueher = stand_a.faellig_am(ZIEL_SCHWAECHE);
    assert!(frueher < ueblich);
    // The target acts on the next read, the state stays what the log says.
    let tag_frueh = frueher.to_string();
    assert_eq!(f.ids(&tag_frueh), std::slice::from_ref(&s));
    assert_eq!(f.ids(&ueblich.to_string()).first(), Some(&s));
    let vorn = faellige_karten(&f.v, ueblich).unwrap();
    assert!(vorn[0].schwach && !vorn[1].schwach);
    assert_eq!(stand(&f.v).unwrap()[&s], stand_a);
}

fn bestand(alt: usize, neu: usize) -> Vec<Faellig> {
    (0..alt)
        .map(|_| faellig(false, false))
        .chain((0..neu).map(|_| faellig(true, false)))
        .collect()
}

#[test]
fn a_calm_day_takes_all_due_and_new_cards_within_the_budget() {
    let r = runde(bestand(6, 6), 600, false, 15);
    assert_eq!(r.karten.len(), 12);
    assert_eq!(r.minuten, 4);
    assert!(!r.neue_pausiert && !r.rueckstand);
    // New cards stop at the budget and at the daily allowance.
    assert_eq!(runde(bestand(0, 10), 100, false, 15).karten.len(), 5);
    assert_eq!(runde(bestand(0, 10), 600, false, 3).karten.len(), 3);
    assert_eq!(runde(bestand(0, 10), 600, false, 0).karten.len(), 0);
    let mit_stichworten = vec![faellig(false, true), faellig(false, false)];
    assert_eq!(runde(mit_stichworten, 600, false, 15).minuten, 2);
}

#[test]
fn a_field_gets_what_university_leaves_over() {
    let gebiet = |neu: bool| Faellig {
        gebiet: true,
        ..faellig(neu, false)
    };
    let id = |f: &Faellig| f.karte.id.clone();
    let (uni_alt, uni_neu) = (faellig(false, false), faellig(true, false));
    let (feld_alt, feld_neu) = (gebiet(false), gebiet(true));
    let reihe = vec![feld_alt, uni_alt, feld_neu, uni_neu];
    let soll: Vec<String> = [&reihe[1], &reihe[3], &reihe[0], &reihe[2]]
        .map(id)
        .to_vec();

    // Enough time: university first, whatever the order they came in.
    let ist: Vec<String> = runde(reihe.clone(), 600, false, 15)
        .karten
        .into_iter()
        .map(|k| k.id)
        .collect();
    assert_eq!(ist, soll);

    // The allowance of new cards goes to university first.
    assert_eq!(runde(reihe.clone(), 600, false, 1).karten.len(), 3);

    // Only time for university: the fields wait, and that is no backlog.
    let r = runde(reihe, 40, false, 15);
    assert_eq!(r.karten.len(), 2);
    assert!(!r.rueckstand && !r.neue_pausiert);

    // A backlog in a field stops nothing at university.
    let mut viel: Vec<Faellig> = (0..60).map(|_| gebiet(false)).collect();
    viel.push(faellig(true, false));
    let r = runde(viel, 60, false, 15);
    assert_eq!(r.karten.len(), 3);
    assert!(!r.rueckstand && !r.neue_pausiert);
}

#[test]
fn overload_stops_new_cards_and_spreads_the_backlog() {
    // 60 due cards are 20 minutes, the budget is 5: what fits comes today, no new card.
    let r = runde(bestand(60, 5), 300, false, 15);
    assert_eq!(r.karten.len(), 15);
    assert!(r.neue_pausiert && r.rueckstand);

    // Very little time left: at least a sixth of the backlog, so it can be worked off.
    assert_eq!(runde(bestand(60, 0), 60, false, 15).karten.len(), 10);

    // At the limit the same share is offered, nothing is blocked.
    let r = runde(bestand(60, 5), 0, true, 15);
    assert_eq!(r.karten.len(), 10);
    assert!(r.neue_pausiert && r.rueckstand);

    // Nothing due and at the limit: no new cards, and no backlog to speak of.
    let r = runde(bestand(0, 5), 0, true, 15);
    assert!(r.karten.is_empty() && r.neue_pausiert && !r.rueckstand);
    assert_eq!(r.minuten, 0);
}

#[test]
fn the_daily_limit_and_todays_new_cards_count_along() {
    let f = fix(None);
    let a = f.knoten("A", "formel", "", "$a$").to_string();
    f.knoten("B", "formel", "", "$b$");
    let jetzt = um("2026-10-30", "18:00");
    assert_eq!(wiederholen_heute(&f.v, jetzt).unwrap().karten.len(), 2);

    // Reviewed today, so one card is done and the other stays new.
    f.review(&a, 3, um("2026-10-30", "17:50"));
    let r = wiederholen_heute(&f.v, jetzt).unwrap();
    assert_eq!(r.karten.len(), 1);

    lernzeit::setze_tagesgrenze(&f.v, Some(1)).unwrap();
    let start = sitzung_starten(&f.v, um("2026-10-30", "17:00")).unwrap();
    f.review(&a, 3, um("2026-10-30", "17:04"));
    sitzung_beenden(&f.v, &start, um("2026-10-30", "17:05")).unwrap();
    let r = wiederholen_heute(&f.v, jetzt).unwrap();
    assert!(r.karten.is_empty() && r.neue_pausiert);
}

#[test]
fn a_round_of_cards_is_learning_time() {
    let f = fix(None);
    let s = sitzung_starten(&f.v, um("2026-10-30", "10:00")).unwrap();
    bewerten(&f.v, &s, "K", 3, um("2026-10-30", "10:03")).unwrap();
    bewerten(&f.v, &s, "L", 3, um("2026-10-30", "10:05")).unwrap();
    sitzung_beenden(&f.v, &s, um("2026-10-30", "10:08")).unwrap();
    // Closed, so the clock does not run on after the last card.
    let z = lernzeit::lernzeit_heute(&f.v, um("2026-10-30", "10:09")).unwrap();
    assert_eq!(z.minuten, 8);
}

#[test]
fn the_end_of_a_round_says_how_long_the_cards_hold() {
    let f = fix(None);
    let a = f.knoten("A", "formel", "", "$a$").to_string();
    let b = f.knoten("B", "formel", "", "$b$").to_string();
    let c = f.knoten("C", "formel", "", "$c$").to_string();
    let s = sitzung_starten(&f.v, um("2026-10-30", "10:00")).unwrap();
    for (karte, note) in [(&a, 3), (&b, 3), (&c, 1)] {
        bewerten(&f.v, &s, karte, note, um("2026-10-30", "10:01")).unwrap();
    }
    let w = sitzung_beenden(&f.v, &s, um("2026-10-30", "10:02"))
        .unwrap()
        .unwrap();
    // UI6: two known, one not; the topic of that one is what caught.
    assert_eq!(
        (w.karten, w.haelt_tage, w.gewusst, w.muehe, w.nicht_gewusst),
        (3, 2, 2, 0, 1)
    );
    assert_eq!(w.hakte.len(), 1, "{:?}", w.hakte);

    let leer = sitzung_starten(&f.v, um("2026-10-30", "11:00")).unwrap();
    let w = sitzung_beenden(&f.v, &leer, um("2026-10-30", "11:00")).unwrap();
    assert_eq!(w, None);
}

#[test]
fn grades_outside_the_scale_are_refused() {
    let f = fix(None);
    assert!(bewerten(&f.v, "S", "K", 0, um("2026-10-30", "10:00")).is_err());
    assert!(bewerten(&f.v, "S", "K", 5, um("2026-10-30", "10:00")).is_err());
    assert!(bewerten(&f.v, "S", " ", 3, um("2026-10-30", "10:00")).is_err());
}

#[test]
fn card_files_are_checked() {
    let doc = |art: &str, body: &str| {
        let mut d = Document::new(Id::new(), "karte", "T");
        d.set("art", art);
        d.body = body.into();
        d
    };
    let gut = doc("mc", ":::frage\nF?\n\n- [ ] a\n- [x] b\n  weiter\n:::\n");
    let DateiInhalt::Mc {
        optionen, richtig, ..
    } = datei_lesen(&gut).unwrap()
    else {
        panic!()
    };
    assert_eq!(optionen, ["a", "b weiter"]);
    assert_eq!(richtig, [1]);
    for (art, body, grund) in [
        ("mc", "kein Block", "kein Block"),
        (
            "mc",
            ":::frage\nF?\n\n- [x] nur eine\n:::\n",
            "weniger als 2",
        ),
        (
            "mc",
            ":::frage\nF?\n\n- [ ] a\n- [ ] b\n:::\n",
            "keine richtige",
        ),
        ("mc", ":::frage\n- [x] a\n- [ ] b\n:::\n", "ohne Text"),
        ("formel", ":::frage\nName\n:::\n", ":::loesung"),
        ("fallen", "Text ohne Liste\n", "keine Falle"),
        ("anders", "", "unbekannte art"),
    ] {
        let e = datei_lesen(&doc(art, body)).unwrap_err();
        assert!(e.contains(grund), "{art}: {e}");
    }
}

#[test]
fn check_reports_broken_cards_and_unknown_topics() {
    let f = fix(None);
    let id = f.mc(&[0]);
    let (dateien, befunde) = pruefe(&f.v).unwrap();
    assert_eq!(dateien.len(), 1);
    assert!(befunde.is_empty());

    let pfad = objekte::find(&f.v, id).unwrap().unwrap().path;
    let text = std::fs::read_to_string(&pfad).unwrap();
    std::fs::write(&pfad, text.replace("- [x]", "- [ ]")).unwrap();
    let (_, befunde) = pruefe(&f.v).unwrap();
    assert_eq!(befunde.len(), 1);
    assert_eq!(befunde[0].1.schwere, crate::lektion::Schwere::Fehler);

    let text = std::fs::read_to_string(&pfad).unwrap();
    let neu = text
        .replace("- [ ] Option $x_0$", "- [x] Option $x_0$")
        .replace(&f.thema.to_string(), &Id::new().to_string());
    std::fs::write(&pfad, neu).unwrap();
    let (_, befunde) = pruefe(&f.v).unwrap();
    assert_eq!(befunde.len(), 1);
    assert_eq!(befunde[0].1.schwere, crate::lektion::Schwere::Warnung);
}

/// The strings of a variant file stay as `docs/format/karten.md` names them.
#[test]
fn variant_changes_read_as_the_format_names_them() {
    for (text, aenderung) in [
        ("getauscht", Aenderung::Getauscht),
        ("grenzfall", Aenderung::Grenzfall),
        ("dazu", Aenderung::Dazu),
    ] {
        assert_eq!(
            serde_json::from_value::<Aenderung>(json!(text)).unwrap(),
            aenderung
        );
        assert_eq!(serde_json::to_value(aenderung).unwrap(), json!(text));
    }
    assert!(serde_json::from_value::<Aenderung>(json!("reibung")).is_err());
    assert_eq!(
        (ART_VARIANTE, KARTE_SCHLECHT, FORM_LUECKE),
        ("variante", "karte_schlecht", "luecke")
    );
}

#[test]
fn a_formula_with_one_equals_sign_hides_its_longer_side() {
    let gap = r"\boxed{\;?\;}";
    assert_eq!(
        luecke(r"R_H = -\frac{1}{ne}").unwrap(),
        format!("$$R_H = {gap}$$")
    );
    assert_eq!(
        luecke(r"$$\frac{1}{g} + \frac{1}{b} = \frac{1}{f}$$").unwrap(),
        format!(r"$${gap} = \frac{{1}}{{f}}$$")
    );
    // A tie hides the right side.
    assert_eq!(luecke("a = b").unwrap(), format!("$$a = {gap}$$"));
    for keine in [
        "x",
        "a = b = c",
        r"f(x=1) \le 2",
        " = b",
        "a =",
        r"E \approx mc^2",
        "",
        // An environment would lose its `\begin` or `\end` to the gap.
        r"\begin{aligned} U &= R I \end{aligned}",
        r"f(x) = \begin{cases} 1 & x > 0 \\ 0 & x \le 0 \end{cases}",
    ] {
        assert_eq!(luecke(keine), None, "{keine}");
    }
}

impl Fix {
    fn formel_knoten(&self, formel: &str, body_extra: &str) -> String {
        self.knoten("Hall", "formel", "", &format!("$${formel}$$\n{body_extra}"))
            .to_string()
    }

    fn formen(&self) -> Vec<Option<String>> {
        log::read_all(&self.v.path("reviews"))
            .unwrap()
            .events
            .iter()
            .filter(|e| e.get("art").and_then(Value::as_str) == Some("review"))
            .map(|e| e.get("form").and_then(Value::as_str).map(str::to_string))
            .collect()
    }
}

/// Test point 9: a formula card comes as cloze until it was answered there, and the log says
/// which reviews were a cloze.
#[test]
fn a_formula_comes_as_cloze_until_it_is_known_there() {
    let f = fix(None);
    let id = f.formel_knoten(r"R_H = -\frac{1}{ne}", "");
    let karte = |f: &Fix| f.karte(id.parse().unwrap());
    assert_eq!(
        karte(&f).luecke.as_deref(),
        Some(r"$$R_H = \boxed{\;?\;}$$")
    );
    // The question stays the question, the back stays the formula.
    assert!(karte(&f).frage.contains("Hall"));
    assert!(karte(&f).antwort.contains(r"-\frac{1}{ne}"));

    f.review(&id, 2, um("2026-10-30", "10:00"));
    assert!(karte(&f).luecke.is_some(), "less than Good stays a cloze");
    f.review(&id, 3, um("2026-10-31", "10:00"));
    assert_eq!(karte(&f).luecke, None);
    f.review(&id, 3, um("2026-11-05", "10:00"));
    assert_eq!(
        f.formen(),
        [Some("luecke".into()), Some("luecke".into()), None]
    );

    // "Wusste ich nicht" on the plain question starts over, and the round gets the cloze back.
    let zurueck = bewerten(&f.v, "S", &id, 1, um("2026-11-20", "10:00")).unwrap();
    assert!(zurueck.unwrap().luecke.is_some());
    assert!(karte(&f).luecke.is_some());
}

#[test]
fn a_formula_file_comes_as_cloze_and_a_card_reviewed_before_does_not_fall_back() {
    let f = fix(None);
    let datei = f.formelkarte(Some(f.thema));
    std::fs::write(
        objekte::find(&f.v, datei).unwrap().unwrap().path,
        format!(
            "---\nid: {datei}\ntyp: karte\nschema: 1\ntitel: E\nart: formel\nfach: {}\nthema: {}\n---\n:::frage\nRuheenergie\n:::\n\n:::loesung\n$E = mc^2$\n:::\n",
            f.fach, f.thema
        ),
    )
    .unwrap();
    assert_eq!(
        f.karte(datei).luecke.as_deref(),
        Some(r"$$E = \boxed{\;?\;}$$")
    );

    // Reviewed as a plain card before 0.8.5: it stays plain.
    let alt = f.formel_knoten("a = b + c", "");
    f.review(&alt, 3, um("2026-10-01", "10:00"));
    assert_eq!(f.karte(alt.parse().unwrap()).luecke, None);
    // Recognizing stays multiple choice, a card without `=` stays a plain question.
    let erkennen = f.formel_knoten("a = b", ":::mc\n- [x] ja\n- [ ] nein\n:::");
    f.setze(erkennen.parse().unwrap(), "tiefe", "erkennen");
    let k = f.karte(erkennen.parse().unwrap());
    assert!(k.stichworte_zuerst && k.luecke.is_none());
    assert_eq!(f.karte(f.formelkarte(Some(f.thema))).luecke, None);
}

#[test]
fn a_formula_with_a_multiple_choice_form_comes_as_cloze_after_it() {
    let f = fix(None);
    let id = f.formel_knoten("a = b", ":::mc\n- [x] ja\n- [ ] nein\n:::");
    let id: Id = id.parse().unwrap();
    assert!(f.karte(id).stichworte_zuerst);
    f.antworte(id, &[0]);
    f.antworte(id, &[0]);
    let k = f.karte(id);
    assert!(!k.stichworte_zuerst && !k.ohne_optionen && k.luecke.is_some());
    f.review(&id.to_string(), 3, um("2026-11-02", "10:00"));
    let k = f.karte(id);
    assert!(k.ohne_optionen && k.luecke.is_none());
    // A failure goes back to multiple choice, not to the cloze.
    f.review(&id.to_string(), 1, um("2026-11-20", "10:00"));
    assert!(f.karte(id).stichworte_zuerst);
}

impl Fix {
    fn neue(&self, art: &str, frage: &str) -> NeueKarte {
        NeueKarte {
            art: art.into(),
            thema: self.thema.to_string(),
            frage: frage.into(),
            loesung: Some("$x = 1$".into()),
            ..NeueKarte::default()
        }
    }

    fn aufgabe(&self) -> String {
        let mut l = objekte::create(&self.v, Typ::Lektion, "Linse", Some(self.fach)).unwrap();
        l.doc.set("rolle", "aufgabe");
        crate::frontmatter::write(&l.path, &l.doc).unwrap();
        l.id().unwrap().to_string()
    }

    fn variante(&self, bezug: &str) -> NeueKarte {
        NeueKarte {
            ansatz: Some("Linsengleichung umstellen".into()),
            bezug: Some(bezug.into()),
            aenderung: Some(Aenderung::Getauscht),
            ..self.neue("variante", "Wo steht der Gegenstand?")
        }
    }
}

#[test]
fn a_card_of_the_tutor_is_active_at_once() {
    let f = fix(None);
    let id = anlegen(&f.v, &f.neue("formel", "Leitfähigkeit"), Some("PLAN")).unwrap();
    let o = objekte::find(&f.v, id).unwrap().unwrap();
    assert_eq!(o.doc.get_str("plan"), Some("PLAN"));
    assert_eq!(o.doc.get_str("fach"), Some(f.fach.to_string().as_str()));
    assert!(o.path.parent().unwrap().ends_with("karten"));
    assert_eq!(f.ids(TEST_TAG), [id.to_string()]);
    assert!(pruefe(&f.v).unwrap().1.is_empty());

    for (neu, warum) in [
        (f.neue("fallen", "x"), "art"),
        (
            f.neue("mc", "Was gilt?\n\n- [ ] a\n- [ ] b"),
            "keine richtige",
        ),
        (f.neue("formel", "Name\n:::\nmehr"), ":::"),
        (
            NeueKarte {
                thema: Id::new().to_string(),
                ..f.neue("formel", "x")
            },
            "Thema",
        ),
    ] {
        let e = anlegen(&f.v, &neu, None).unwrap_err().to_string();
        assert!(e.contains(warum), "{e}");
    }
    assert_eq!(objekte::list(&f.v, Typ::Karte).unwrap().0.len(), 1);
}

#[test]
fn a_variant_names_its_task_and_is_no_quick_card() {
    let f = fix(None);
    let aufgabe = f.aufgabe();
    let id = anlegen(&f.v, &f.variante(&aufgabe), Some("P")).unwrap();
    let v = varianten(&f.v).unwrap();
    assert_eq!(v.len(), 1);
    assert_eq!(
        (
            v[0].id.as_str(),
            v[0].bezug.as_str(),
            v[0].aenderung,
            v[0].niveau
        ),
        (
            id.to_string().as_str(),
            aufgabe.as_str(),
            Aenderung::Getauscht,
            2
        )
    );
    assert_eq!(v[0].ansatz, "Linsengleichung umstellen");
    assert!(
        f.ids(TEST_TAG).is_empty(),
        "the chain asks it, not the round"
    );

    // A part of an exam, by its number.
    let mut p = objekte::create(&f.v, Typ::Pruefung, "Klausur", Some(f.fach)).unwrap();
    p.doc.meta.insert(
        "teilaufgaben".into(),
        serde_yaml::from_str("- nr: 2\n- nr: 1a").unwrap(),
    );
    crate::frontmatter::write(&p.path, &p.doc).unwrap();
    let pid = p.id().unwrap();
    for nr in ["2", "1a"] {
        anlegen(&f.v, &f.variante(&format!("{pid}#{nr}")), None).unwrap();
    }

    for (neu, warum) in [
        (f.variante(&format!("{pid}#3")), "bezug"),
        (f.variante(&Id::new().to_string()), "bezug"),
        (f.variante(&f.thema.to_string()), "bezug"),
        (
            NeueKarte {
                aenderung: None,
                ..f.variante(&aufgabe)
            },
            "aenderung",
        ),
        (
            NeueKarte {
                ansatz: None,
                ..f.variante(&aufgabe)
            },
            "Ansatz",
        ),
    ] {
        let e = anlegen(&f.v, &neu, None).unwrap_err().to_string();
        assert!(e.contains(warum), "{e}");
    }

    // The task is gone: `lern pruefe` warns, the variant goes on.
    let o = objekte::find(&f.v, aufgabe.parse().unwrap())
        .unwrap()
        .unwrap();
    std::fs::remove_file(o.path).unwrap();
    let texte: Vec<String> = pruefe(&f.v)
        .unwrap()
        .1
        .into_iter()
        .map(|(_, b)| b.text)
        .collect();
    assert_eq!(texte.len(), 1, "{texte:?}");
    assert!(texte[0].contains("bezug"));
    assert_eq!(varianten(&f.v).unwrap().len(), 3);
}

#[test]
fn deleting_an_unseen_bad_card_invalidates_the_file_cache() {
    let f = fix(None);
    let id = anlegen(&f.v, &f.neue("formel", "Neu"), None).unwrap();
    let pfad = objekte::find(&f.v, id).unwrap().unwrap().path;
    crate::datei_cache::lies_bytes_pfad(&pfad).unwrap();
    assert!(crate::datei_cache::global_enthaelt(&pfad));

    karte_schlecht(&f.v, &id.to_string(), None, None, um(TEST_TAG, "10:00")).unwrap();
    assert!(!pfad.exists());
    assert!(!crate::datei_cache::global_enthaelt(&pfad));
}

/// Test point 6: a bad card never comes again; seen for the first time, the tutor's file goes.
#[test]
fn a_bad_card_never_comes_again() {
    let f = fix(None);
    let jetzt = um(TEST_TAG, "10:00");
    let neu = anlegen(&f.v, &f.neue("formel", "Neu"), None)
        .unwrap()
        .to_string();
    let gesehen = anlegen(&f.v, &f.neue("formel", "Gesehen"), None)
        .unwrap()
        .to_string();
    let importiert = f.formelkarte(Some(f.thema));
    f.setze(importiert, "herkunft", "lernzentrale:e4/formel/x");
    let knoten = f.formel_knoten("a", "");
    let variante = anlegen(&f.v, &f.variante(&f.aufgabe()), None)
        .unwrap()
        .to_string();
    f.review(&gesehen, 3, um("2026-10-01", "10:00"));
    assert_eq!(f.ids("2026-12-30").len(), 4);

    for k in [&neu, &gesehen, &importiert.to_string(), &knoten, &variante] {
        karte_schlecht(&f.v, k, Some("S"), Some(" Unsinn "), jetzt).unwrap();
    }
    assert!(f.ids("2026-12-30").is_empty());
    assert!(varianten(&f.v).unwrap().is_empty());
    let liste = liste::liste(&f.v, &f.fach.to_string(), tag(TEST_TAG)).unwrap();
    assert!(liste.is_empty(), "{liste:?}");
    // Only the tutor's files never seen are gone; the history of the seen one stays.
    let da = |k: &str| objekte::find(&f.v, k.parse().unwrap()).unwrap().is_some();
    assert!(!da(&neu) && !da(&variante));
    assert!(da(&gesehen) && da(&importiert.to_string()) && da(&knoten));
    assert_eq!(stand(&f.v).unwrap()[&gesehen].wiederholungen, 1);
    let zeile = log::read_all(&f.v.path("reviews"))
        .unwrap()
        .events
        .into_iter()
        .find(|e| e.get("art").and_then(Value::as_str) == Some(KARTE_SCHLECHT))
        .unwrap();
    assert_eq!(zeile["grund"], "Unsinn");
    assert_eq!(zeile["sitzung"], "S");
    assert!(karte_schlecht(&f.v, " ", None, None, jetzt).is_err());
}

/// Testpunkte 18, 19 (D2): a paused subject's cards rest, new ones too; after resuming, what piled
/// up comes spread over several days instead of all at once.
#[test]
fn cards_rest_while_paused_and_come_spread_after_resuming() {
    let f = fix(None);
    let ids: Vec<String> = (0..12)
        .map(|i| f.knoten(&format!("F{i}"), "formel", "", "$x$").to_string())
        .collect();
    for id in &ids {
        f.review(id, 3, um("2026-10-01", "10:00"));
    }
    let neu = f.knoten("Neu", "formel", "", "$y$").to_string();
    crate::pause::pausieren(&f.v, f.fach, tag("2026-10-02"), None).unwrap();
    assert!(f.ids("2026-10-10").is_empty());

    crate::pause::fortsetzen(&f.v, f.fach, tag("2026-10-20"), None).unwrap();
    let alt = |heute: &str| f.ids(heute).iter().filter(|i| **i != neu).count();
    assert!(f.ids("2026-10-20").contains(&neu));
    let ersten = alt("2026-10-20");
    assert!(ersten < ids.len(), "not all at once: {ersten}");
    let mut vorher = ersten;
    for d in 21..=25 {
        let n = alt(&format!("2026-10-{d}"));
        assert!(n >= vorher);
        vorher = n;
    }
    assert_eq!(vorher, ids.len());
}

#[test]
fn by_voice_only_cards_that_can_be_said_come_and_each_once() {
    use super::stimme::{bewerten_stimme, naechste, Aktion};
    let f = fix(None);
    let begriff = f
        .knoten(
            "Loch: negative effektive Masse",
            "begriff",
            "aussage: 'Fehlendes Elektron.'\n",
            "Oberkante.",
        )
        .to_string();
    let zweiter = f
        .knoten("Phonon", "begriff", "aussage: 'Gitterschwingung.'\n", "")
        .to_string();
    let formel = f.knoten("Leitfähigkeit", "formel", "", "$$\\sigma = ne^2\\tau/m$$");
    let jetzt = um("2026-10-30", "18:00");

    // A dry run shows the card and opens nothing.
    let v = naechste(&f.v, None, Aktion::Vorschau, jetzt).unwrap();
    assert!(v.sitzung.is_none() && v.karte.is_some());
    assert!(reviews(&f.v).unwrap().events.is_empty());
    // The formula stays for the screen; opening the round only happens for a card to say.
    let r = naechste(&f.v, None, Aktion::Naechste, jetzt).unwrap();
    assert_eq!(r.am_bildschirm, 1);
    assert_eq!(r.uebrig, 1);
    let sitzung = r.sitzung.clone().unwrap();
    let erste = r.karte.unwrap();
    assert!(erste.id == begriff || erste.id == zweiter);
    assert!(!erste.antwort.contains('$') && erste.id != formel.to_string());

    // Graded: it does not come again, not even after "Again".
    bewerten_stimme(&f.v, &sitzung, &erste.id, 1, jetzt).unwrap();
    assert!(bewerten_stimme(&f.v, &sitzung, &erste.id, 3, jetzt).is_err());
    let r = naechste(&f.v, Some(&sitzung), Aktion::Naechste, jetzt).unwrap();
    let zweite = r.karte.unwrap();
    assert_ne!(zweite.id, erste.id);
    assert_eq!(r.uebrig, 0);
    bewerten_stimme(&f.v, &sitzung, &zweite.id, 3, jetzt).unwrap();

    // Nothing left to say: no card, the formula waits, and closing gives the effect.
    let r = naechste(&f.v, Some(&sitzung), Aktion::Naechste, jetzt).unwrap();
    assert!(r.karte.is_none() && r.am_bildschirm == 1);
    let ende = naechste(&f.v, Some(&sitzung), Aktion::Beenden, jetzt).unwrap();
    assert_eq!(ende.wirkung.map(|w| w.karten), Some(2));

    // The grades are the normal reviews of the log, with the round.
    let st = stand(&f.v).unwrap();
    assert!(st.contains_key(&erste.id) && st.contains_key(&zweite.id));
}

#[test]
fn by_voice_a_card_of_the_screen_or_an_unknown_one_is_refused_and_nothing_is_written() {
    use super::stimme::{bewerten_stimme, naechste, Aktion};
    let f = fix(None);
    let formel = f
        .knoten("Leitfähigkeit", "formel", "", "$$\\sigma = ne^2\\tau/m$$")
        .to_string();
    let jetzt = um("2026-10-30", "18:00");
    // No card to say: no round is opened either.
    let r = naechste(&f.v, None, Aktion::Naechste, jetzt).unwrap();
    assert!(r.sitzung.is_none() && r.karte.is_none() && r.am_bildschirm == 1);
    assert!(bewerten_stimme(&f.v, "S", &formel, 3, jetzt).is_err());
    assert!(bewerten_stimme(&f.v, "S", "gibt-es-nicht", 3, jetzt).is_err());
    assert!(bewerten_stimme(&f.v, " ", &formel, 3, jetzt).is_err());
    assert!(naechste(&f.v, None, Aktion::Beenden, jetzt).is_err());
    assert!(stand(&f.v).unwrap().is_empty());
}

#[test]
fn a_said_word_is_a_grade_by_the_rules_of_the_core() {
    use super::stimme::{wort_lesen, Wort};
    let note = |t: &str| wort_lesen(t);
    let n = |note: u8| Wort::Note { note };
    // The four buttons of the screen.
    assert_eq!(note("Nochmal bitte"), n(1));
    assert_eq!(note("Das war schwer."), n(2));
    assert_eq!(note("gut"), n(3));
    assert_eq!(note("Das war leicht!"), n(4));
    assert_eq!(note("Stopp, das reicht"), Wort::Ende);
    // As an answer only a bare call ends the round, not a sentence with „Ende“ in it.
    assert!(stimme::nur_ende_gesagt("Stopp, das reicht"));
    assert!(stimme::nur_ende_gesagt("Ende"));
    assert!(!stimme::nur_ende_gesagt("am Ende null"));
    assert!(!stimme::nur_ende_gesagt("Ende der Linse ist konvex"));
    assert!(!stimme::nur_ende_gesagt("die Antwort ist gleich"));
    assert_eq!(note("keine Ahnung"), n(1));
    assert_eq!(note("Das habe ich nicht gewusst"), n(1));
    // A negation turns the word round, a softener makes it a hard one, not a miss.
    assert_eq!(note("nicht gut"), n(1));
    assert_eq!(note("nicht so gut"), n(2));
    assert_eq!(note("nicht ganz richtig"), n(2));
    assert_eq!(note("nicht leicht"), n(2));
    assert_eq!(note("nicht schwer"), n(3));
    assert_eq!(note("ich war unsicher"), n(2));
    assert_eq!(note("ziemlich einfach"), n(4));
    // A long answer with „Ende“ in it is no call to stop.
    assert_eq!(
        note("Am Ende gilt die Erhaltung des Impulses, wenn keine äußere Kraft wirkt"),
        Wort::Unklar
    );
    // Words that disagree, or none at all, are not guessed.
    assert_eq!(note("leicht, aber auch schwer"), Wort::Unklar);
    assert_eq!(note("hmm, mal sehen"), Wort::Unklar);
    assert_eq!(note(""), Wort::Unklar);
    // The same word twice is one grade.
    assert_eq!(note("gut, wirklich gut"), n(3));
}

/// PP6: the stages of a marked card, multiple choice, cloze, plain, typed in, replayed from
/// `reviews/` alone: with the log gone the card is back at the start, nothing was stored.
#[test]
fn the_stages_up_to_typing_in_come_from_the_log_and_are_never_stored() {
    let f = fix(None);
    let id = f.knoten(
        "Hall",
        "formel",
        "eintippen: [b, B_0]\n",
        "$$a = b$$\n:::mc\n- [x] ja\n- [ ] nein\n:::",
    );
    let datei = objekte::find(&f.v, id).unwrap().unwrap().path;
    let vorher = std::fs::read_to_string(&datei).unwrap();
    assert!(f.karte(id).stichworte_zuerst);
    f.antworte(id, &[0]);
    f.antworte(id, &[0]);
    assert!(f.karte(id).luecke.is_some());
    f.review(&id.to_string(), 3, um("2026-11-02", "10:00"));
    let k = f.karte(id);
    assert!(
        k.luecke.is_none() && !k.eintippen,
        "the plain question comes first"
    );
    f.review(&id.to_string(), 3, um("2026-11-05", "10:00"));
    assert!(f.karte(id).eintippen);

    // Wrong goes back one stage only, to the plain question.
    let g = eintippen_bewerten(&f.v, "S", &id.to_string(), "c", um("2026-11-10", "10:00")).unwrap();
    assert_eq!((g.richtig, g.note, g.erwartet.as_str()), (false, 1, "b"));
    let k = f.karte(id);
    assert!(!k.eintippen && !k.stichworte_zuerst && k.luecke.is_none());
    f.review(&id.to_string(), 3, um("2026-11-12", "10:00"));
    let g = eintippen_bewerten(
        &f.v,
        "S",
        &id.to_string(),
        " $b_0$ ",
        um("2026-11-20", "10:00"),
    );
    assert!(g.unwrap().richtig);
    assert!(f.karte(id).eintippen, "the last stage stays");
    let zeile = &log::read_all(&f.v.path("reviews")).unwrap().events;
    let letzte = zeile.last().unwrap();
    assert_eq!(letzte["form"], "eintippen");
    assert_eq!(letzte["getippt"], "$b_0$");
    assert!(
        !letzte.contains_key("richtig"),
        "richtig marks multiple choice"
    );

    assert_eq!(std::fs::read_to_string(&datei).unwrap(), vorher);
    std::fs::remove_dir_all(f.v.path("reviews")).unwrap();
    assert!(
        f.karte(id).stichworte_zuerst,
        "without the log it starts over"
    );
}

#[test]
fn a_card_without_the_mark_is_never_typed_in() {
    let f = fix(None);
    let id = f.formel_knoten("a = b", "");
    f.review(&id, 3, um("2026-10-30", "10:00"));
    f.review(&id, 3, um("2026-11-05", "10:00"));
    assert!(!f.karte(id.parse().unwrap()).eintippen);
    let nein = eintippen_bewerten(&f.v, "S", &id, "b", um("2026-11-10", "10:00"));
    assert!(nein.is_err());
}

/// KB4: a typed answer counts as a review, so before the stage asks for it, it is refused and
/// nothing is logged.
#[test]
fn a_marked_card_is_not_typed_in_before_its_stage() {
    let f = fix(None);
    let id = f.knoten("Hall", "formel", "eintippen: b\n", "$$a = b$$");
    assert!(!f.karte(id).eintippen, "the plain question comes first");
    let nein = eintippen_bewerten(&f.v, "S", &id.to_string(), "b", um("2026-11-10", "10:00"));
    assert!(nein.is_err());
    assert!(log::read_all(&f.v.path("reviews"))
        .map(|p| p.events.is_empty())
        .unwrap_or(true));
}

#[test]
fn a_typed_answer_is_compared_without_case_spaces_dollars_or_a_full_stop() {
    let erwartet = vec!["1/n".to_string(), "2,5 eV".to_string()];
    for gut in [
        "1/n",
        " 1 / N ",
        "$1/n$",
        "2.5eV.",
        "2,5 ev",
        "\\frac{1}{n}",
        "$\\frac1n$",
    ] {
        assert!(getippt_richtig(&erwartet, gut), "{gut}");
    }
    for falsch in ["", " ", "n", "1/n^2", "25 eV"] {
        assert!(!getippt_richtig(&erwartet, falsch), "{falsch}");
    }
}

/// PP6 „nur MC“: only cards with a multiple choice form, each as one, also when it is past it,
/// and no own keywords first.
#[test]
fn the_round_on_the_way_is_only_multiple_choice_without_keywords() {
    let f = fix(None);
    let mc = f.mc(&[1]);
    let frei = f.formel_knoten("a = b", ":::mc\n- [x] ja\n- [ ] nein\n:::");
    let frei_id: Id = frei.parse().unwrap();
    f.antworte(frei_id, &[0]);
    f.antworte(frei_id, &[0]);
    let ohne = f.formel_knoten("c = d", "");
    assert!(
        f.karte(frei_id).optionen.is_empty(),
        "normally past multiple choice"
    );

    let runde = wiederholen_unterwegs(&f.v, um("2026-12-31", "10:00")).unwrap();
    let ids: Vec<&str> = runde.karten.iter().map(|k| k.id.as_str()).collect();
    assert!(ids.contains(&mc.to_string().as_str()) && ids.contains(&frei.as_str()));
    assert!(!ids.contains(&ohne.as_str()));
    for k in &runde.karten {
        assert!(!k.optionen.is_empty() && !k.stichworte_zuerst && k.auftrag.is_empty());
    }
    // The normal round is as before.
    let normal = wiederholen_heute(&f.v, um("2026-12-31", "10:00")).unwrap();
    assert!(normal.karten.iter().any(|k| k.id == ohne));
}

#[test]
fn a_card_knows_its_topic_for_not_understanding_it() {
    let f = fix(None);
    let id = f.formel_knoten("a = b", "");
    assert_eq!(
        f.karte(id.parse().unwrap()).thema,
        Some(f.thema.to_string())
    );
}

/// K3: another way of writing a formula is the same answer.
#[test]
fn a_formula_typed_in_another_way_counts_the_same() {
    let erwartet = vec!["\\frac{1}{2} m v^2".to_string()];
    for gut in [
        "1/2 m v^2",
        "$\\frac12 m v^2$",
        "\\frac{1}{2}\\,m\\,v^2",
        "1/2mv^2",
    ] {
        assert!(getippt_richtig(&erwartet, gut), "{gut}");
    }
    let erwartet = vec!["a \\cdot b".to_string(), "\\pi r^2".to_string()];
    assert!(getippt_richtig(&erwartet, "a·b"));
    assert!(getippt_richtig(&erwartet, "a*b"));
    assert!(getippt_richtig(&erwartet, "pi r^2"));
    assert!(!getippt_richtig(&erwartet, "a+b"));
    assert!(!getippt_richtig(&["1/2".into()], "1/3"));
}

/// K3: „war doch richtig“ appends a Good after the wrong typed answer, never changes the line,
/// works once and only for a typed wrong answer of this round.
#[test]
fn a_wrong_typed_answer_can_be_corrected_by_a_later_good() {
    let f = fix(None);
    let id = f.knoten("Hall", "formel", "eintippen: b\n", "$$a = b$$");
    f.review(&id.to_string(), 3, um("2026-11-02", "10:00"));
    f.review(&id.to_string(), 3, um("2026-11-05", "10:00"));
    assert!(f.karte(id).eintippen);
    let k = id.to_string();
    // Nothing typed yet: nothing to correct.
    assert!(eintippen_korrigieren(&f.v, "S", &k, um("2026-11-10", "10:00")).is_err());
    let g = eintippen_bewerten(&f.v, "S", &k, "ein Tippfehler", um("2026-11-10", "10:00")).unwrap();
    assert!(!g.richtig);
    // Another round may not correct it.
    assert!(eintippen_korrigieren(&f.v, "T", &k, um("2026-11-10", "10:01")).is_err());
    let g = eintippen_korrigieren(&f.v, "S", &k, um("2026-11-10", "10:01")).unwrap();
    assert_eq!((g.richtig, g.note, g.erwartet.as_str()), (true, 3, "b"));
    let zeilen = log::read_all(&f.v.path("reviews")).unwrap().events;
    let n = zeilen.len();
    assert_eq!(zeilen[n - 2]["note"], 1, "the wrong line stays as it was");
    assert!(!zeilen[n - 2].contains_key("korrektur"));
    assert_eq!(zeilen[n - 1]["note"], 3);
    assert_eq!(zeilen[n - 1]["korrektur"], true);
    assert_eq!(zeilen[n - 1]["getippt"], "ein Tippfehler");
    // Once only.
    assert!(eintippen_korrigieren(&f.v, "S", &k, um("2026-11-10", "10:02")).is_err());
}

#[test]
fn correcting_a_wrong_typed_answer_does_not_penalize_fsrs_stability() {
    let f = fix(None);
    let direkt = f
        .knoten("A", "formel", "eintippen: b\n", "$$a = b$$")
        .to_string();
    let korrigiert = f
        .knoten("B", "formel", "eintippen: b\n", "$$a = b$$")
        .to_string();
    for k in [&direkt, &korrigiert] {
        f.review(k, 3, um("2026-11-01", "10:00"));
        f.review(k, 3, um("2026-11-04", "10:00"));
        f.review(k, 3, um("2026-11-12", "10:00"));
    }
    eintippen_bewerten(&f.v, "S", &direkt, "b", um("2026-11-25", "10:00")).unwrap();
    eintippen_bewerten(
        &f.v,
        "S",
        &korrigiert,
        "Tippfehler",
        um("2026-11-25", "10:00"),
    )
    .unwrap();
    eintippen_korrigieren(&f.v, "S", &korrigiert, um("2026-11-25", "10:01")).unwrap();

    let s = stand(&f.v).unwrap();
    assert_eq!(s[&korrigiert].gedaechtnis, s[&direkt].gedaechtnis);
    assert_eq!(s[&korrigiert].wiederholungen, s[&direkt].wiederholungen);
}

#[test]
fn cards_expose_pruefpunkte_only_with_at_least_two_items() {
    let f = fix(None);
    let keine = f.knoten("Ohne", "begriff", "aussage: 'Nur ein Satz.'\n", "");
    let einer = f.knoten("Einer", "begriff", "", "- Nur ein Punkt");
    let drei = f.knoten(
        "Drei",
        "begriff",
        "",
        "Vorwort.\n\n- [x] Formel exakt\n- [ ] Gültigkeitsbereich\n* Einheiten geprüft",
    );

    let k_keine = f.karte(keine);
    assert_eq!(k_keine.pruefpunkte, None);
    let json_keine = serde_json::to_value(&k_keine).unwrap();
    assert!(json_keine.get("pruefpunkte").is_none(), "{json_keine}");

    let k_einer = f.karte(einer);
    assert_eq!(k_einer.pruefpunkte, None);
    let json_einer = serde_json::to_value(&k_einer).unwrap();
    assert!(json_einer.get("pruefpunkte").is_none(), "{json_einer}");

    let k_drei = f.karte(drei);
    assert_eq!(
        k_drei.pruefpunkte,
        Some(vec![
            Rueckseitenpunkt::neu("Formel exakt", false),
            Rueckseitenpunkt::neu("Gültigkeitsbereich", false),
            Rueckseitenpunkt::neu("Einheiten geprüft", false),
        ])
    );
    let json_drei = serde_json::to_value(&k_drei).unwrap();
    assert_eq!(json_drei["pruefpunkte"].as_array().unwrap().len(), 3);

    // MC card shown with options uses its explanation (here no bullets -> empty);
    // once free of options (`ohne_optionen`) its back lists the right options -> 2 checkpoints.
    let mc_neu = NeueKarte {
        loesung: Some("Kurze Erklärung.".into()),
        ..f.neue(
            "mc",
            "Was stimmt?\n\n- [x] Erstens\n- [x] Zweitens\n- [ ] Falsch",
        )
    };
    let mc_id = anlegen(&f.v, &mc_neu, None).unwrap();
    f.setze(mc_id, "tiefe", "koennen");
    let mc = f.karte(mc_id);
    assert_eq!(mc.pruefpunkte, None);
    f.review(&mc_id.to_string(), 3, um("2026-11-01", "10:00"));
    let mc_frei = f.karte(mc_id);
    assert!(mc_frei.ohne_optionen);
    assert_eq!(
        mc_frei.pruefpunkte,
        Some(vec![
            Rueckseitenpunkt::neu("Erstens", false),
            Rueckseitenpunkt::neu("Zweitens", false),
        ])
    );
}

#[test]
fn clock_skew_and_over_thousand_reviews_stay_finite_and_bounded() {
    let ev = |v: Value| v.as_object().unwrap().clone();
    // Clock-skew: a later event with an earlier timestamp must clamp elapsed days to 0
    // and never move `letzte` backwards.
    let skew_events = [
        ev(json!({"art": "review", "karte": "K", "note": 3, "t": "2026-11-10T10:00:00+01:00"})),
        ev(json!({"art": "review", "karte": "K", "note": 3, "t": "2026-11-05T10:00:00+01:00"})),
    ];
    let s = stand_berechnen(&skew_events);
    assert_eq!(s["K"].letzte, tag("2026-11-10"));
    assert_eq!(s["K"].wiederholungen, 2);
    assert_eq!(s["K"].gedaechtnis, fsrs::weiter(fsrs::erste(3), 0, 3));

    // 1100 reviews in a row stay finite and do not overflow.
    let mut viele = Vec::with_capacity(1_100);
    let mut datum = tag("2020-01-01");
    for i in 0..1_100 {
        let note = if i % 50 == 49 { 1 } else { 4 };
        let t = format!("{datum}T10:00:00+01:00");
        viele.push(ev(
            json!({"art": "review", "karte": "LONG", "note": note, "t": t}),
        ));
        datum = datum
            .checked_add_days(chrono::Days::new(1))
            .unwrap_or(NaiveDate::MAX);
    }
    let st = stand_berechnen(&viele);
    let ks = st["LONG"];
    assert_eq!(ks.wiederholungen, 1_100);
    assert!(ks.gedaechtnis.stabilitaet.is_finite());
    assert!(ks.gedaechtnis.schwierigkeit.is_finite());
    assert!(ks.faellig_am(ZIEL_STANDARD) >= ks.letzte);

    // Date overflow guard on KartenStand::faellig_am and NaN guard on ziel_behaltensrate.
    let extrem = KartenStand {
        gedaechtnis: Gedaechtnis {
            stabilitaet: f64::INFINITY,
            schwierigkeit: f64::NAN,
        },
        erste: NaiveDate::MAX,
        letzte: NaiveDate::MAX,
        letzte_note: GOOD,
        wiederholungen: u32::MAX,
    };
    assert_eq!(extrem.faellig_am(f64::NAN), NaiveDate::MAX);
    assert_eq!(ziel_behaltensrate(f64::NAN, None, false), ZIEL_STANDARD);
    assert_eq!(
        ziel_behaltensrate(f64::INFINITY, None, false),
        ZIEL_STANDARD
    );
    assert_eq!(ziel_behaltensrate(-1.0, None, false), fsrs::ZIEL_MIN);
}

#[test]
fn due_card_sorting_is_consistent_even_with_corrupted_states_and_clock_skew() {
    let f = fix(None);
    let k_nan = f.knoten("A-NaN", "formel", "", "$a$").to_string();
    let k_inf = f.knoten("B-Inf", "formel", "", "$b$").to_string();
    let k_neg = f.knoten("C-Neg", "formel", "", "$c$").to_string();
    let k_zero = f.knoten("D-Zero", "formel", "", "$d$").to_string();
    let k_skew = f.knoten("E-Skew", "formel", "", "$e$").to_string();
    let k_ok = f.knoten("F-Ok", "formel", "", "$f$").to_string();

    let heute = tag("2026-11-10");
    let (eintraege, umfeld) = alle_eintraege(&f.v, heute).unwrap();

    let mut stand = BTreeMap::new();
    let eintrag = |s: f64, d: f64, letzte: NaiveDate, note: u8| KartenStand {
        gedaechtnis: Gedaechtnis {
            stabilitaet: s,
            schwierigkeit: d,
        },
        erste: tag("2026-10-01"),
        letzte,
        letzte_note: note,
        wiederholungen: 3,
    };
    stand.insert(
        k_nan.clone(),
        eintrag(f64::NAN, f64::NAN, tag("2026-11-01"), GOOD),
    );
    stand.insert(
        k_inf.clone(),
        eintrag(f64::INFINITY, f64::NEG_INFINITY, tag("2026-11-10"), AGAIN),
    );
    stand.insert(k_neg.clone(), eintrag(-5.0, -2.0, tag("2026-11-01"), GOOD));
    stand.insert(k_zero.clone(), eintrag(0.0, 0.0, tag("2026-11-01"), GOOD));
    // Clock-skew: last review in the future with AGAIN (0-interval, not yet due unless <= heute,
    // so test with heute == letzte for 0-interval and also a future date for non-due).
    stand.insert(k_skew.clone(), eintrag(2.0, 5.0, tag("2026-11-10"), AGAIN));
    stand.insert(k_ok.clone(), eintrag(2.3, 5.0, tag("2026-11-01"), GOOD));

    let a: Vec<String> = faellige(eintraege.clone(), &umfeld, &stand, heute)
        .into_iter()
        .map(|x| x.karte.id)
        .collect();
    let b: Vec<String> = faellige(eintraege, &umfeld, &stand, heute)
        .into_iter()
        .map(|x| x.karte.id)
        .collect();

    assert_eq!(a, b, "sorting must be deterministic");
    assert_eq!(a.len(), 6, "all 6 cards must be due: {a:?}");
    // 0-interval AGAIN cards on `heute` have recall 1.0, so they sort after forgotten cards.
    assert!(a.contains(&k_nan));
    assert!(a.contains(&k_inf));
    assert!(a.contains(&k_neg));
    assert!(a.contains(&k_zero));
    assert!(a.contains(&k_skew));
    assert!(a.contains(&k_ok));
}
