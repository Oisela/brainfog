use std::fs;
use std::path::Path;

use chrono::DateTime;

use super::*;
use crate::log;

fn schreibe(pfad: &Path, text: &str) {
    fs::create_dir_all(pfad.parent().unwrap()).unwrap();
    fs::write(pfad, text).unwrap();
}

fn objekt(pfad: &Path, typ: &str, id: Id, titel: &str, rest: &str, body: &str) {
    schreibe(
        pfad,
        &format!("---\nid: {id}\ntyp: {typ}\nschema: 1\ntitel: {titel}\n{rest}---\n{body}"),
    );
}

fn jetzt() -> DateTime<FixedOffset> {
    DateTime::parse_from_rfc3339("2026-11-07T10:00:00+01:00").unwrap()
}

struct Welt {
    _dir: tempfile::TempDir,
    v: Vault,
    fach: Id,
    /// Folder of the subject, lessons go in `lektionen/`.
    ordner: std::path::PathBuf,
    thema: Id,
    /// Formula with a card, built on `p`.
    a: Id,
    /// Term with a card.
    b: Id,
    /// Method without a card, asked by a task.
    c: Id,
    /// Premise from another topic.
    p: Id,
}

/// A topic with two cards, a task, a task of a held-back exam and three learning paths.
fn welt() -> Welt {
    let dir = tempfile::tempdir().unwrap();
    let v = Vault::init(dir.path()).unwrap();
    v.set_device("pc").unwrap();
    let f = objekte::create(&v, Typ::Fach, "Optik", None).unwrap();
    let fach = f.id().unwrap();
    let ordner = f.path.parent().unwrap().to_path_buf();
    let thema = objekte::create(&v, Typ::Thema, "Linsen", Some(fach))
        .unwrap()
        .id()
        .unwrap();
    let anderes = objekte::create(&v, Typ::Thema, "Brechung", Some(fach))
        .unwrap()
        .id()
        .unwrap();
    let (a, b, c, p) = (Id::new(), Id::new(), Id::new(), Id::new());
    let knoten = |id: Id, titel: &str, rest: String| {
        objekt(
            &v.path("knoten").join(format!("{id}.md")),
            "knoten",
            id,
            titel,
            &format!("fach: {fach}\n{rest}"),
            "",
        );
    };
    knoten(
        a,
        "Linsengleichung",
        format!("art: formel\nthemen: [{thema}]\nfolgt_aus: [[{p}]]\naussage: 1/f = 1/g + 1/b\n"),
    );
    knoten(
        b,
        "Brennweite",
        format!("art: begriff\nthemen: [{thema}]\naussage: Abstand des Brennpunkts\n"),
    );
    knoten(
        c,
        "Strahlengang zeichnen",
        format!("art: methode\nthemen: [{thema}]\n"),
    );
    knoten(
        p,
        "Brechungsgesetz",
        format!("art: formel\nthemen: [{anderes}]\naussage: n1 sin a = n2 sin b\n"),
    );

    let lektion = |id: Id, titel: &str, rest: String, body: &str| {
        objekt(
            &ordner.join("lektionen").join(format!("{id}.md")),
            "lektion",
            id,
            titel,
            &format!("fach: {fach}\nthema: {thema}\n{rest}"),
            body,
        );
    };
    let auswahl = format!(
        "## Bild {{#s-bild lehrt={c}}}\n\n:::frage\nWo entsteht das Bild?\n- [ ] vor der Linse\n- [x] hinter der Linse\n:::\n\n:::loesung\nHinter der Linse.\n:::\n"
    );
    lektion(
        Id::new(),
        "Übung Strahlen",
        format!("rolle: uebung\nknoten: [{c}]\n"),
        &auswahl,
    );
    let alt = Id::new();
    lektion(
        alt,
        "Altaufgabe Juni",
        format!("rolle: altaufgabe\nknoten: [{c}]\n"),
        &auswahl,
    );
    objekt(
        &ordner.join("pruefungen/Juni.md"),
        "pruefung",
        Id::new(),
        "Juni",
        // Lower case on purpose: an ID is the same ULID however it is written.
        &format!(
            "fach: {fach}\nart: pruefung\ndatum: 2025-06-01\nunberuehrt: true\nteilaufgaben:\n- nr: '1'\n  punkte: 5\n  lektionen: [{}]\n",
            alt.to_string().to_lowercase()
        ),
        "",
    );
    lektion(Id::new(), "Dünne Linsen", format!("knoten: [{a}]\n"), "");
    lektion(
        Id::new(),
        "Brennweite messen",
        format!("knoten: [{b}]\n"),
        "",
    );
    lektion(Id::new(), "Brechung", format!("knoten: [{p}]\n"), "");
    lektion(
        Id::new(),
        "Linsen zeichnen",
        format!("knoten: [{b}, {c}]\n"),
        "",
    );
    Welt {
        _dir: dir,
        v,
        fach,
        ordner,
        thema,
        a,
        b,
        c,
        p,
    }
}

fn titel(v: &[AbdeckungVerweis]) -> Vec<&str> {
    v.iter().map(|x| x.titel.as_str()).collect()
}

fn antwort(
    frage: &str,
    e: Option<Einschaetzung>,
    gewaehlt: Option<Vec<usize>>,
) -> EinstufungsAntwort {
    EinstufungsAntwort {
        frage: frage.into(),
        einschaetzung: e,
        gewaehlt,
        eingabe: None,
        geraten: false,
    }
}

#[test]
fn questions_come_from_cards_and_tasks_never_from_a_held_back_exam() {
    let w = welt();
    let e = fragen(&w.v, &w.thema.to_string(), jetzt()).unwrap();
    assert_eq!(e.thema.titel, "Linsen");
    let ids: Vec<&str> = e.fragen.iter().map(|f| f.id.as_str()).collect();
    assert_eq!(ids.len(), 3, "{ids:?}");
    assert!(ids.contains(&format!("karte:{}", w.a).as_str()));
    assert!(ids.contains(&format!("karte:{}", w.b).as_str()));
    let aufgabe = e
        .fragen
        .iter()
        .find(|f| f.id.starts_with("aufgabe:"))
        .unwrap();
    assert!(aufgabe.id.ends_with("#s-bild"));
    assert_eq!(aufgabe.knoten, vec![w.c]);
    assert_eq!(
        (aufgabe.optionen.len(), aufgabe.richtig.clone()),
        (2, vec![1])
    );
    assert_eq!(aufgabe.antwort, "Hinter der Linse.");
    // Only one task is left: the one of the exam kept back is not asked.
    assert_eq!(
        e.fragen
            .iter()
            .filter(|f| f.id.starts_with("aufgabe:"))
            .count(),
        1
    );
    // The premise of another topic is not asked here.
    assert!(e.fragen.iter().all(|f| !f.knoten.contains(&w.p)));
    assert!(e.ohne_frage.is_empty());
    assert!(
        fragen(&w.v, &w.a.to_string(), jetzt()).is_err(),
        "a node is no topic"
    );
}

#[test]
fn at_most_two_questions_per_node() {
    let k = [Id::new(), Id::new(), Id::new()];
    let k = |n: usize| k[n];
    let f = |id: &str, knoten: Vec<Id>| EinstufungsFrage {
        id: id.into(),
        knoten,
        frage: String::new(),
        optionen: Vec::new(),
        richtig: Vec::new(),
        eingabe: false,
        antwort: String::new(),
        erwartet: None,
    };
    let gewaehlt = auswahl(
        &[k(1), k(2)],
        vec![
            f("1", vec![k(1)]),
            f("12", vec![k(1), k(2)]),
            f("1b", vec![k(1)]),
            f("2", vec![k(2)]),
            f("2b", vec![k(2)]),
        ],
    );
    let ids: Vec<&str> = gewaehlt.iter().map(|f| f.id.as_str()).collect();
    assert_eq!(ids, ["1", "12", "2"]);
}

#[test]
fn answers_become_a_recommendation_and_log_lines() {
    let w = welt();
    let thema = w.thema.to_string();
    let e = fragen(&w.v, &thema, jetzt()).unwrap();
    let aufgabe = e
        .fragen
        .iter()
        .find(|f| f.id.starts_with("aufgabe:"))
        .unwrap()
        .id
        .clone();
    let antworten = [
        antwort(
            &format!("karte:{}", w.a),
            Some(Einschaetzung::Unsicher),
            None,
        ),
        antwort(
            &format!("karte:{}", w.b),
            Some(Einschaetzung::Gekonnt),
            None,
        ),
        // Multiple choice is checked here, whatever the learner says.
        antwort(&aufgabe, Some(Einschaetzung::Gekonnt), Some(vec![0])),
    ];
    let r = auswerten(&w.v, &thema, &antworten, jetzt()).unwrap();
    let je: Vec<(Id, Einschaetzung, bool)> = r
        .knoten
        .iter()
        .map(|k| (k.id, k.ergebnis, k.geprueft))
        .collect();
    assert!(je.contains(&(w.a, Einschaetzung::Unsicher, false)));
    assert!(je.contains(&(w.b, Einschaetzung::Gekonnt, false)));
    assert!(je.contains(&(w.c, Einschaetzung::Fehlt, true)));
    assert_eq!(
        titel(&r.empfehlung.lernpfade),
        ["Dünne Linsen", "Linsen zeichnen"]
    );
    assert_eq!(titel(&r.empfehlung.ueberspringen), ["Brennweite messen"]);
    let g = &r.empfehlung.grundlagen;
    assert_eq!((g.len(), g[0].id), (1, w.p));
    assert_eq!(titel(&g[0].lernpfade), ["Brechung"]);

    let log = log::read_all(&w.v.path("fortschritt")).unwrap().events;
    assert_eq!(log.len(), 3);
    assert!(log
        .iter()
        .all(|e| e["art"] == "einstufung" && e["thema"] == thema.as_str()));
    let c = log.iter().find(|e| e["objekt"] == w.c.to_string()).unwrap();
    assert_eq!(
        (&c["ergebnis"], &c["geprueft"]),
        (&"fehlt".into(), &true.into())
    );
    // The log lines carry the wall clock, so the fixed `jetzt()` would read them as future.
    let stand = crate::gehirn::lernstand(&w.v, chrono::Local::now().fixed_offset()).unwrap();
    assert!(stand.knoten(w.b).unwrap().staerke > stand.knoten(w.c).unwrap().staerke);
}

#[test]
fn a_wrong_answer_writes_nothing() {
    let w = welt();
    let thema = w.thema.to_string();
    let aufgabe = fragen(&w.v, &thema, jetzt())
        .unwrap()
        .fragen
        .into_iter()
        .find(|f| !f.optionen.is_empty())
        .unwrap()
        .id;
    let gut = antwort(
        &format!("karte:{}", w.a),
        Some(Einschaetzung::Gekonnt),
        None,
    );
    for falsch in [
        antwort("karte:gibt-es-nicht", Some(Einschaetzung::Gekonnt), None),
        antwort(&format!("karte:{}", w.b), None, None),
        // Multiple choice needs the choice, the learner's word does not count there.
        antwort(&aufgabe, Some(Einschaetzung::Gekonnt), None),
    ] {
        let err = auswerten(&w.v, &thema, &[gut.clone(), falsch], jetzt()).unwrap_err();
        assert!(matches!(err, Error::Rejected(_)), "{err}");
    }
    assert!(auswerten(&w.v, &thema, &[], jetzt()).is_err());
    assert!(log::read_all(&w.v.path("fortschritt"))
        .unwrap()
        .events
        .is_empty());
}

#[test]
fn a_premise_that_sits_is_no_foundation() {
    let w = welt();
    let thema = w.thema.to_string();
    // Real evidence: placements alone never make a node sit.
    for tag in 1..=6 {
        log::append(
            &w.v.path("fortschritt"),
            "pc",
            serde_json::json!({"art": "stufe", "objekt": w.p.to_string(), "stufe": "A", "grund": "x", "t": format!("2026-11-0{tag}T09:00:00+01:00")})
                .as_object()
                .unwrap()
                .clone(),
        )
        .unwrap();
    }
    let r = auswerten(
        &w.v,
        &thema,
        &[antwort(
            &format!("karte:{}", w.a),
            Some(Einschaetzung::Fehlt),
            None,
        )],
        jetzt(),
    )
    .unwrap();
    assert!(r.empfehlung.grundlagen.is_empty(), "{:?}", r.empfehlung);
    assert_eq!(titel(&r.empfehlung.lernpfade), ["Dünne Linsen"]);
}

#[test]
fn a_path_is_skipped_only_when_every_node_was_placed_and_known() {
    let w = welt();
    let r = pruefen(
        &w.v,
        &w.thema.to_string(),
        &[antwort(
            &format!("karte:{}", w.b),
            Some(Einschaetzung::Gekonnt),
            None,
        )],
        jetzt(),
    )
    .unwrap();
    // "Linsen zeichnen" also teaches `c`, which was not answered: the test says nothing on it.
    assert_eq!(titel(&r.empfehlung.ueberspringen), ["Brennweite messen"]);
    assert!(r.empfehlung.lernpfade.is_empty(), "{:?}", r.empfehlung);
}

#[test]
fn only_the_latest_placement_counts_and_alone_it_never_sits() {
    let w = welt();
    let zeile = |tag: u8, ergebnis: &str| {
        log::append(
            &w.v.path("fortschritt"),
            "pc",
            serde_json::json!({"art": "einstufung", "objekt": w.p.to_string(), "thema": "x", "ergebnis": ergebnis, "geprueft": false, "t": format!("2026-11-0{tag}T09:00:00+01:00")})
                .as_object()
                .unwrap()
                .clone(),
        )
        .unwrap();
    };
    for tag in 1..=6 {
        zeile(tag, "gekonnt");
    }
    let stand = crate::gehirn::lernstand(&w.v, jetzt()).unwrap();
    assert_ne!(stand.knoten(w.p).unwrap().koennen, Koennen::Sitzt);
    zeile(7, "fehlt");
    let stand = crate::gehirn::lernstand(&w.v, jetzt()).unwrap();
    let p = stand.knoten(w.p).unwrap();
    assert_eq!(p.herkunft.len(), 1, "{:?}", p.herkunft);
    assert!(p.herkunft[0].titel.ends_with("Einstufung fehlt"));
}

#[test]
fn a_placement_without_a_valid_time_does_not_push_out_the_latest() {
    let w = welt();
    let datei = log::append(
        &w.v.path("fortschritt"),
        "pc",
        serde_json::json!({"art": "einstufung", "objekt": w.p.to_string(), "thema": "x", "ergebnis": "fehlt", "geprueft": false, "t": "2026-11-01T09:00:00+01:00"})
            .as_object()
            .unwrap()
            .clone(),
    )
    .unwrap();
    // `log::append` refuses a broken time, so the broken line (e.g. from another tool) is written by hand.
    let kaputt = serde_json::json!({"art": "einstufung", "objekt": w.p.to_string(), "thema": "x", "ergebnis": "gekonnt", "t": "kaputt"});
    let mut text = std::fs::read_to_string(&datei).unwrap();
    text.push_str(&format!("{kaputt}\n"));
    std::fs::write(&datei, text).unwrap();
    let stand = crate::gehirn::lernstand(&w.v, jetzt()).unwrap();
    let p = stand.knoten(w.p).unwrap();
    assert_eq!(p.herkunft.len(), 1, "{:?}", p.herkunft);
    assert!(p.herkunft[0].titel.ends_with("Einstufung fehlt"));
}

/// A task for `b` with a number to type, `wert: 2 m`.
fn rechenaufgabe(w: &Welt) -> String {
    let id = Id::new();
    objekt(
        &w.ordner.join("lektionen").join(format!("{id}.md")),
        "lektion",
        id,
        "Übung Brennweite",
        &format!("fach: {}\nthema: {}\nrolle: uebung\nknoten: [{}]\n", w.fach, w.thema, w.b),
        "## Rechnen {#s-rechnen}\n\n:::frage\nWie groß ist f?\n```antwort\nart: zahl\nwert: 2\neinheit: m\n```\n:::\n\n:::loesung\n$f = 2\\,\\mathrm{m}$\n:::\n",
    );
    format!("aufgabe:{id}#s-rechnen")
}

#[test]
fn a_typed_result_is_checked_by_the_core() {
    let w = welt();
    let thema = w.thema.to_string();
    let id = rechenaufgabe(&w);
    let e = fragen(&w.v, &thema, jetzt()).unwrap();
    let f = e.fragen.iter().find(|f| f.id == id).unwrap();
    assert!(f.eingabe && f.optionen.is_empty());
    // The expected value is not sent, only the solution text for after the attempt.
    let json = serde_json::to_value(f).unwrap();
    assert!(json.get("erwartet").is_none(), "{json}");
    assert!(e.fragen.iter().filter(|f| f.id != id).all(|f| !f.eingabe));

    let sofort = |t: &str| eingabe_pruefen(&w.v, &thema, &id, t, jetzt()).unwrap();
    assert_eq!(sofort("2 m").ergebnis, Some(Einschaetzung::Gekonnt));
    assert_eq!(sofort("4 m").ergebnis, Some(Einschaetzung::Unsicher));
    assert_eq!(sofort("7 m").ergebnis, Some(Einschaetzung::Fehlt));
    for falsch in ["zwei Meter", "2", "7 kg"] {
        let u = sofort(falsch);
        assert_eq!(u.ergebnis, None, "{falsch}");
        assert!(u.meldung.is_some(), "{falsch}");
    }
    let karte = format!("karte:{}", w.a);
    assert!(eingabe_pruefen(&w.v, &thema, &karte, "1", jetzt()).is_err());

    let mit = |eingabe: Option<&str>, e: Option<Einschaetzung>| EinstufungsAntwort {
        frage: id.clone(),
        einschaetzung: e,
        eingabe: eingabe.map(String::from),
        ..Default::default()
    };
    // The learner's word does not count, without a readable input nothing is written.
    for falsch in [
        mit(None, Some(Einschaetzung::Gekonnt)),
        mit(Some("zwei Meter"), None),
        mit(Some("2"), None),
        mit(Some("7 kg"), None),
    ] {
        assert!(pruefen(&w.v, &thema, &[falsch], jetzt()).is_err());
    }
    let r = auswerten(
        &w.v,
        &thema,
        &[mit(Some("7 m"), Some(Einschaetzung::Gekonnt))],
        jetzt(),
    )
    .unwrap();
    let b = r.knoten.iter().find(|k| k.id == w.b).unwrap();
    assert_eq!((b.ergebnis, b.geprueft), (Einschaetzung::Fehlt, true));
    let log = log::read_all(&w.v.path("fortschritt")).unwrap().events;
    assert_eq!(
        (&log[0]["ergebnis"], &log[0]["geprueft"]),
        (&"fehlt".into(), &true.into())
    );
}

#[test]
fn a_checked_placement_is_at_most_wackelig_practice_makes_it_sit() {
    let w = welt();
    let zeile = |tag: u8, json: serde_json::Value| {
        let mut o = json.as_object().unwrap().clone();
        o.insert("objekt".into(), w.p.to_string().into());
        o.insert("t".into(), format!("2026-11-0{tag}T09:00:00+01:00").into());
        log::append(&w.v.path("fortschritt"), "pc", o).unwrap();
    };
    for tag in 1..=3 {
        zeile(
            tag,
            serde_json::json!({"art": "einstufung", "thema": "x", "ergebnis": "gekonnt", "geprueft": true}),
        );
    }
    let stand = crate::gehirn::lernstand(&w.v, jetzt()).unwrap();
    let p = stand.knoten(w.p).unwrap();
    assert_eq!(p.koennen, Koennen::Wackelig, "{}", p.staerke);
    // Real practice on top of it is what makes it sit.
    for tag in 4..=6 {
        zeile(
            tag,
            serde_json::json!({"art": "stufe", "stufe": "A", "grund": "x"}),
        );
    }
    let stand = crate::gehirn::lernstand(&w.v, jetzt()).unwrap();
    let p = stand.knoten(w.p).unwrap();
    assert_eq!(p.koennen, Koennen::Sitzt, "{}", p.staerke);
}

#[test]
fn guessed_right_mc_answer_downgrades_gekonnt_to_unsicher_and_wrong_stays_fehlt() {
    let w = welt();
    let thema = w.thema.to_string();
    let e = fragen(&w.v, &thema, jetzt()).unwrap();
    let aufgabe = e
        .fragen
        .iter()
        .find(|f| f.id.starts_with("aufgabe:"))
        .unwrap();
    let geraten_richtig = EinstufungsAntwort {
        frage: aufgabe.id.clone(),
        gewaehlt: Some(aufgabe.richtig.clone()),
        geraten: true,
        ..Default::default()
    };
    let r = pruefen(&w.v, &thema, &[geraten_richtig], jetzt()).unwrap();
    let c = r.knoten.iter().find(|k| k.id == w.c).unwrap();
    assert_eq!((c.ergebnis, c.geprueft), (Einschaetzung::Unsicher, true));
    assert!(
        r.empfehlung.ueberspringen.is_empty(),
        "uncertain node must not be skipped"
    );

    let geraten_falsch = EinstufungsAntwort {
        frage: aufgabe.id.clone(),
        gewaehlt: Some(vec![0]),
        geraten: true,
        ..Default::default()
    };
    let r_falsch = pruefen(&w.v, &thema, &[geraten_falsch], jetzt()).unwrap();
    let c_falsch = r_falsch.knoten.iter().find(|k| k.id == w.c).unwrap();
    assert_eq!(
        (c_falsch.ergebnis, c_falsch.geprueft),
        (Einschaetzung::Fehlt, true)
    );
}
