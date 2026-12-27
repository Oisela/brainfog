use std::fs;

use chrono::DateTime;

use super::*;
use crate::objekte::{self, Typ};

fn jetzt() -> DateTime<FixedOffset> {
    DateTime::parse_from_rfc3339("2026-12-09T10:00:00+01:00").unwrap()
}

struct Welt {
    _dir: tempfile::TempDir,
    v: Vault,
    thema: String,
    /// Node with a multiple-choice task.
    a: Id,
    /// Node with a multiple-choice task, built on `p`.
    b: Id,
}

fn datei(pfad: &std::path::Path, text: &str) {
    fs::create_dir_all(pfad.parent().unwrap()).unwrap();
    fs::write(pfad, text).unwrap();
}

/// A topic with two nodes, each asked by a multiple-choice task, and one self-assessment card.
fn welt() -> Welt {
    let dir = tempfile::tempdir().unwrap();
    let v = Vault::init(dir.path()).unwrap();
    v.set_device("pc").unwrap();
    let f = objekte::create(&v, Typ::Fach, "Optik", None).unwrap();
    let fach = f.id().unwrap();
    let ordner = f.path.parent().unwrap().to_path_buf();
    // The Cortex of the subject, so a wish can name the topic.
    let text = fs::read_to_string(&f.path).unwrap();
    fs::write(
        &f.path,
        text.replacen("---\n", "---\ncortex: 19-Optik\n", 1),
    )
    .unwrap();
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
        datei(
            &v.path("knoten").join(format!("{id}.md")),
            &format!(
                "---\nid: {id}\ntyp: knoten\nschema: 1\ntitel: {titel}\nfach: {fach}\n{rest}---\n"
            ),
        );
    };
    knoten(a, "Bildort", format!("art: methode\nthemen: [{thema}]\n"));
    knoten(
        b,
        "Linsengleichung",
        format!("art: methode\nthemen: [{thema}]\nfolgt_aus: [[{p}]]\n"),
    );
    // A card with only a statement: a self-assessment, never asked when measuring.
    knoten(
        c,
        "Brennweite",
        format!("art: begriff\nthemen: [{thema}]\naussage: Abstand des Brennpunkts\n"),
    );
    knoten(
        p,
        "Brechungsgesetz",
        format!("art: formel\nthemen: [{anderes}]\naussage: n1 sin a = n2 sin b\n"),
    );
    let aufgabe = |knoten: Id, frage: &str| {
        let id = Id::new();
        datei(
            &ordner.join("lektionen").join(format!("{id}.md")),
            &format!(
                "---\nid: {id}\ntyp: lektion\nschema: 1\ntitel: Übung {frage}\nfach: {fach}\nthema: {thema}\nrolle: uebung\nknoten: [{knoten}]\n---\n## {frage} {{#s-1 lehrt={knoten}}}\n\n:::frage\n{frage}?\n- [ ] falsch\n- [x] richtig\n:::\n\n:::loesung\nDie zweite.\n:::\n"
            ),
        );
    };
    aufgabe(a, "Wo entsteht das Bild");
    aufgabe(b, "Was gibt die Linsengleichung");
    Welt {
        _dir: dir,
        v,
        thema: thema.to_string(),
        a,
        b,
    }
}

fn gewaehlt(frage: &str, i: usize) -> EinstufungsAntwort {
    EinstufungsAntwort {
        frage: frage.into(),
        gewaehlt: Some(vec![i]),
        ..Default::default()
    }
}

#[test]
fn lessons_measure_while_theory_first_exercises_skip_upfront_mc() {
    assert!(noetig(Was::Lektion, false, false));
    assert!(noetig(Was::Uebung, false, false));
    // KT1830: exercises with „Erst Theorie“ start directly with Task 1 + open question instead of upfront MC.
    assert!(!noetig(Was::Uebung, true, false));
    assert!(noetig(Was::Uebung, false, true));
    assert!(!noetig(Was::Frage, true, true));

    let w = welt();
    let drive = tempfile::tempdir().unwrap();
    let blatt = drive.path().join("Optik/Blatt03.md");
    datei(&blatt, "# Blatt 3\nAufgabe 1: Berechne den Bildort.\n");
    let dv_id = crate::dateien::einrichten(&w.v, drive.path()).unwrap().id;
    crate::dateien::einlesen(&w.v, dv_id).unwrap();
    let blatt_id = crate::dateien::dateien(&w.v, dv_id)
        .unwrap()
        .into_iter()
        .find(|d| d.pfad.ends_with("Blatt03.md"))
        .unwrap()
        .kennung
        .to_string();
    let uebung_theorie = json!({"cortex": "19-Optik", "blatt": blatt_id, "aufgaben": [1], "theorie_zuerst": true, "selbst": true});
    assert_eq!(
        fuer(&w.v, Was::Uebung, &uebung_theorie, jetzt()).unwrap(),
        None
    );
    assert_eq!(
        kontext_fuer(&w.v, Was::Uebung, &uebung_theorie).unwrap(),
        None
    );
}

#[test]
fn only_checked_questions_are_asked_at_most_three() {
    let w = welt();
    let m = fragen(&w.v, &w.thema, jetzt()).unwrap();
    assert_eq!(m.thema.titel, "Linsen");
    assert!(m.luecken, "nothing sits yet");
    assert_eq!(m.fragen.len(), 2, "{:?}", m.fragen);
    assert!(m.fragen.len() <= MAX_FRAGEN);
    // The statement card of „Brennweite“ is a self-assessment: not a check question.
    assert!(m.fragen.iter().all(|f| !f.optionen.is_empty() || f.eingabe));
    let knoten: BTreeSet<Id> = m.fragen.iter().flat_map(|f| f.knoten.clone()).collect();
    assert_eq!(knoten, BTreeSet::from([w.a, w.b]));
}

#[test]
fn answers_are_checked_here_and_appended_per_question() {
    let w = welt();
    let m = fragen(&w.v, &w.thema, jetzt()).unwrap();
    let fa = m.fragen.iter().find(|f| f.knoten == vec![w.a]).unwrap();
    let fb = m.fragen.iter().find(|f| f.knoten == vec![w.b]).unwrap();
    let lauf = Id::new().to_string();
    let r = abgeben(
        &w.v,
        &lauf,
        &w.thema,
        &[gewaehlt(&fa.id, 1), gewaehlt(&fb.id, 0)],
        jetzt(),
    )
    .unwrap();
    // Code before AI: right and wrong come from the core, not from the learner's word.
    assert_eq!(
        r.fragen.iter().map(|f| f.richtig).collect::<Vec<_>>(),
        vec![true, false]
    );
    assert_eq!(r.fragen[0].loesung, "Die zweite.");
    let titel = |v: &[AbdeckungVerweis]| v.iter().map(|x| x.titel.clone()).collect::<Vec<_>>();
    assert_eq!(titel(&r.sitzt), vec!["Bildort"]);
    // The wrong node and its premise from another topic: missing prior knowledge, a side tile.
    assert_eq!(titel(&r.fehlt), vec!["Linsengleichung", "Brechungsgesetz"]);

    let zeilen = lesen(&w.v, Some(&w.thema)).unwrap();
    assert_eq!(zeilen.len(), 2);
    assert_eq!(zeilen[0].vorbereitung, lauf);
    assert_eq!(zeilen[0].frage, fa.id);
    assert_eq!(zeilen[0].antwort, "richtig");
    assert!(zeilen[0].richtig);
    assert_eq!(zeilen[1].antwort, "falsch");
    assert_eq!(zeilen[1].ergebnis, Einschaetzung::Fehlt);
    assert!(!zeilen[0].t.is_empty());
    assert!(lesen(&w.v, Some(&Id::new().to_string()))
        .unwrap()
        .is_empty());

    let (fehlt, sitzt) = nachgeprueft(&w.v, &w.thema).unwrap().unwrap();
    assert_eq!((fehlt, sitzt), (vec![w.b], vec![w.a]));
    // The preparation reads it on the Zettel: what is missing becomes a side tile.
    let z = crate::lehrhinweise::zettel(&w.v, jetzt(), &w.thema, "Linsen", None).unwrap();
    assert!(
        z.contains("Nachgeprüft: fehlt Linsengleichung; sitzt Bildort"),
        "{z}"
    );
}

#[test]
fn the_latest_run_counts_and_a_refused_answer_writes_nothing() {
    let w = welt();
    assert_eq!(nachgeprueft(&w.v, &w.thema).unwrap(), None);
    let m = fragen(&w.v, &w.thema, jetzt()).unwrap();
    let fa = &m.fragen[0];
    let fremd = gewaehlt("karte:nichts", 0);
    assert!(abgeben(
        &w.v,
        &Id::new().to_string(),
        &w.thema,
        &[gewaehlt(&fa.id, 1), fremd],
        jetzt()
    )
    .is_err());
    let selbst = EinstufungsAntwort {
        frage: einstufung::fragen(&w.v, &w.thema, jetzt())
            .unwrap()
            .fragen
            .into_iter()
            .find(|f| f.optionen.is_empty() && !f.eingabe)
            .unwrap()
            .id,
        einschaetzung: Some(Einschaetzung::Gekonnt),
        ..Default::default()
    };
    assert!(abgeben(&w.v, &Id::new().to_string(), &w.thema, &[selbst], jetzt()).is_err());
    assert!(abgeben(&w.v, "kein-lauf", &w.thema, &[gewaehlt(&fa.id, 1)], jetzt()).is_err());
    assert!(lesen(&w.v, None).unwrap().is_empty());

    abgeben(
        &w.v,
        &Id::new().to_string(),
        &w.thema,
        &[gewaehlt(&fa.id, 0)],
        jetzt(),
    )
    .unwrap();
    abgeben(
        &w.v,
        &Id::new().to_string(),
        &w.thema,
        &[gewaehlt(&fa.id, 1)],
        jetzt(),
    )
    .unwrap();
    let (fehlt, sitzt) = nachgeprueft(&w.v, &w.thema).unwrap().unwrap();
    assert!(fehlt.is_empty());
    assert_eq!(sitzt, fa.knoten);
}

#[test]
fn a_lesson_wish_measures_and_only_then_the_order_says_so() {
    let w = welt();
    let wunsch = json!({"cortex": "19-Optik", "was": "Linsen", "stil": {"sprache": "einfach", "naehe": "genau", "genauigkeit": "normal"}});
    let m = fuer(&w.v, Was::Lektion, &wunsch, jetzt()).unwrap().unwrap();
    assert_eq!(m.thema.id, w.thema);
    let t = crate::lehrhinweise::vorwissen(&w.v, jetzt(), Some("19-Optik"), "Linsen").unwrap();
    assert!(t.contains(crate::lehrhinweise::MESSEN_SATZ), "{t}");
}

#[test]
fn one_hand_in_is_one_append() {
    let w = welt();
    let m = fragen(&w.v, &w.thema, jetzt()).unwrap();
    let antworten: Vec<_> = m.fragen.iter().map(|f| gewaehlt(&f.id, 1)).collect();
    abgeben(&w.v, &Id::new().to_string(), &w.thema, &antworten, jetzt()).unwrap();
    // One file of this device holds both lines, written together.
    let mit: Vec<String> = fs::read_dir(w.v.path(ORDNER))
        .unwrap()
        .flatten()
        .filter_map(|d| fs::read_to_string(d.path()).ok())
        .filter(|t| t.contains(MESSUNG))
        .collect();
    assert_eq!(mit.len(), 1);
    assert_eq!(mit[0].lines().filter(|l| l.contains(MESSUNG)).count(), 2);
}

#[test]
fn no_meta_or_self_assessment_questions_are_ever_generated_by_fuer() {
    let dir = tempfile::tempdir().unwrap();
    let v = Vault::init(dir.path()).unwrap();
    v.set_device("pc").unwrap();
    let wunsch = json!({"cortex": null, "was": "Plancksches Strahlungsgesetz", "stil": {"sprache": "einfach", "naehe": "genau", "genauigkeit": "normal"}});
    // Without checkable vault cards, `fuer` must not fabricate generic self-assessment questions.
    assert_eq!(fuer(&v, Was::Lektion, &wunsch, jetzt()).unwrap(), None);

    // Context extraction still gathers concrete lesson/exercise metadata for the AI step.
    let k = kontext_fuer(&v, Was::Lektion, &wunsch).unwrap().unwrap();
    assert_eq!(k.thema.titel, "Plancksches Strahlungsgesetz");
    assert_eq!(k.titel, "Plancksches Strahlungsgesetz");
}

#[test]
fn topic_without_checkable_cards_and_exercise_without_cortex_extract_real_context() {
    let w = welt();
    // Topic „Brechung“ exists in Cortex 19-Optik, but only has a self-assessment card (no MC/input).
    let wunsch = json!({"cortex": "19-Optik", "was": "Brechung", "stil": {"sprache": "normal", "naehe": "genau", "genauigkeit": "normal"}});
    assert_eq!(fuer(&w.v, Was::Lektion, &wunsch, jetzt()).unwrap(), None);
    let k = kontext_fuer(&w.v, Was::Lektion, &wunsch).unwrap().unwrap();
    assert_eq!(k.thema.titel, "Brechung");
    assert!(
        k.knoten.iter().any(|n| n.titel == "Brechungsgesetz"),
        "topic nodes must feed into the concrete preparation context: {:?}",
        k.knoten
    );

    // Exercise with a real markdown sheet in a file vault: context contains its actual task text.
    let drive = tempfile::tempdir().unwrap();
    let blatt = drive.path().join("Optik/Blatt03.md");
    datei(
        &blatt,
        "# Übungsblatt 3\nAufgabe 1: Berechne den Brewster-Winkel für Luft (n1 = 1) auf Glas (n2 = 1.5).\n",
    );
    let dv_id = crate::dateien::einrichten(&w.v, drive.path()).unwrap().id;
    crate::dateien::einlesen(&w.v, dv_id).unwrap();
    let blatt_id = crate::dateien::dateien(&w.v, dv_id)
        .unwrap()
        .into_iter()
        .find(|d| d.pfad.ends_with("Blatt03.md"))
        .unwrap()
        .kennung
        .to_string();

    let uebung = json!({"cortex": null, "blatt": blatt_id, "aufgaben": [1], "theorie_zuerst": false, "selbst": true});
    assert_eq!(fuer(&w.v, Was::Uebung, &uebung, jetzt()).unwrap(), None);
    let uk = kontext_fuer(&w.v, Was::Uebung, &uebung).unwrap().unwrap();
    assert!(uk.quellen_text.contains("Brewster-Winkel"), "{uk:?}");
    assert_eq!(uk.aufgaben_hinweis.as_deref(), Some("Nur Aufgabe 1"));
}

#[test]
fn meta_and_self_assessment_questions_are_rejected_and_real_fach_questions_pass() {
    let w = welt();
    let wunsch = json!({"cortex": "19-Optik", "was": "Brechung", "stil": {"sprache": "normal", "naehe": "genau", "genauigkeit": "normal"}});
    let k = kontext_fuer(&w.v, Was::Lektion, &wunsch).unwrap().unwrap();
    let knoten_id = k.knoten[0].id.to_string();

    // Classic self-assessment/meta questions are rejected outright.
    let nur_meta = json!({
        "fragen": [
            {
                "konzept": "Grundlagen",
                "frage": "Wie sicher sitzen die Grundlagen (Symbole, Einheiten, Rechenweg)?",
                "optionen": ["Bitte kurz klären", "Meistens klar", "Sitzen sicher"],
                "richtig": 2,
                "begruendung": "Sitzen sicher."
            },
            {
                "konzept": "Vorwissen",
                "frage": "Was bringst du zu Brechung schon mit?",
                "optionen": ["Neu für mich – von Grund auf erklären", "Grundidee bekannt", "Schon vertraut"],
                "richtig": 2,
                "begruendung": "Schon vertraut."
            },
            {
                "konzept": "Gefühl",
                "frage": "Findest du das Thema Brechung gut verständlich?",
                "optionen": ["Ja", "Teilweise", "Nein"],
                "richtig": 0,
                "begruendung": "Ja."
            }
        ]
    });
    assert!(fragen_annehmen(&k, &nur_meta).is_err());

    // Mixed payload: meta question is dropped, real domain MC question is kept and graded properly.
    let gemischt = json!({
        "fragen": [
            {
                "konzept": "Selbsteinschätzung",
                "frage": "Wie sicher bist du beim Brechungsgesetz?",
                "optionen": ["Gar nicht", "Geht so", "Sitzen sicher"],
                "richtig": 2,
                "begruendung": "Sicher."
            },
            {
                "konzept": "Snelliussches Brechungsgesetz",
                "frage": "Ein Lichtstrahl tritt aus Luft (n1 = 1,0) in Glas (n2 = 1,5) ein. Wie verhält sich der Brechungswinkel b zum Einfallswinkel a?",
                "optionen": [
                    "b < a (zum Lot hin gebrochen)",
                    "b > a (vom Lot weg gebrochen)",
                    "b = a (keine Ablenkung)"
                ],
                "richtig": 0,
                "begruendung": "Aus n1 sin(a) = n2 sin(b) folgt bei n2 > n1 direkt sin(b) < sin(a), also b < a.",
                "knoten": [knoten_id, "01UNBEKANNTERKNOTEN00000000"]
            }
        ]
    });
    let m = fragen_annehmen(&k, &gemischt).unwrap();
    assert_eq!(m.fragen.len(), 1);
    assert!(m.fragen[0].id.starts_with(FACH_PRAEFIX));
    assert!(!ist_meta_frage(&m.fragen[0].frage, &m.fragen[0].optionen));
    assert_eq!(m.fragen[0].richtig.len(), 1);
    let richtig_idx = m.fragen[0].richtig[0];
    assert_eq!(
        m.fragen[0].optionen[richtig_idx].text,
        "b < a (zum Lot hin gebrochen)"
    );
    // Unknown node IDs from the model are filtered out at the trust boundary.
    assert_eq!(m.fragen[0].knoten, vec![k.knoten[0].id]);

    // Grading checks against the shuffled `richtig` index.
    let lauf = Id::new().to_string();
    let res = abgeben_fragen(
        &w.v,
        &lauf,
        &m.thema.id,
        &m.fragen,
        &[gewaehlt(&m.fragen[0].id, richtig_idx)],
        jetzt(),
    )
    .unwrap();
    assert!(res.fragen[0].richtig);
    assert_eq!(res.sitzt.len(), 1);
    assert_eq!(res.sitzt[0].titel, "Brechungsgesetz");
    let zeilen = lesen(&w.v, Some(&m.thema.id)).unwrap();
    assert_eq!(zeilen.len(), 1);
    assert!(zeilen[0].richtig);
    assert_eq!(zeilen[0].ergebnis, Einschaetzung::Gekonnt);

    // Wrong option is graded false and logged as Fehlt.
    let falsch_idx = (0..m.fragen[0].optionen.len())
        .find(|&i| i != richtig_idx)
        .unwrap();
    let res_falsch = abgeben_fragen(
        &w.v,
        &Id::new().to_string(),
        &m.thema.id,
        &m.fragen,
        &[gewaehlt(&m.fragen[0].id, falsch_idx)],
        jetzt(),
    )
    .unwrap();
    assert!(!res_falsch.fragen[0].richtig);
    assert_eq!(res_falsch.fehlt.len(), 1);
}

#[test]
fn feynman_local_check_judges_domain_content_not_word_count_or_uncertainty_words() {
    let fragen = vec![
        EinstufungsFrage::wahl(
            "fach:1",
            "Wann tritt der Brewster-Winkel auf?",
            vec![
                KartenOption {
                    index: 0,
                    text: "Reflektierter und gebrochener Strahl stehen senkrecht (90 Grad) aufeinander".into(),
                },
                KartenOption {
                    index: 1,
                    text: "Einfallswinkel ist gleich dem Grenzwinkel der Totalreflexion".into(),
                },
                KartenOption {
                    index: 2,
                    text: "Beide Strahlen laufen parallel".into(),
                },
            ],
            vec![0],
            "Beim Brewster-Winkel stehen reflektierter und gebrochener Strahl im 90-Grad-Winkel und die p-Polarisation verschwindet.",
        ),
        EinstufungsFrage::wahl(
            "fach:2",
            "Wie lautet die Formel für den Brewster-Winkel?",
            vec![
                KartenOption {
                    index: 0,
                    text: "tan(alpha_B) = n2 / n1".into(),
                },
                KartenOption {
                    index: 1,
                    text: "sin(alpha_B) = n2 / n1".into(),
                },
                KartenOption {
                    index: 2,
                    text: "cos(alpha_B) = n1 / n2".into(),
                },
            ],
            vec![0],
            "Aus dem Snelliusschen Gesetz und alpha + beta = 90 Grad folgt tan(alpha_B) = n2 / n1.",
        ),
    ];
    let punkte = feynman_punkte(&fragen);

    // 1) Long filler text (> 25 words) with ZERO domain facts must FAIL (not pass by word count!).
    let fuelltext = "Ich bin mir sehr sicher dass ich dieses Thema bereits ganz wunderbar verstanden habe und die Grundlagen absolut sicher sitzen ohne jedes Problem beim Rechnen heute.";
    let r_fuell = feynman_pruefen_lokal(&punkte, fuelltext);
    assert!(
        r_fuell
            .punkte
            .iter()
            .all(|p| p.stand == FeynmanStand::Fehlt),
        "filler text without physics facts must fail: {:?}",
        r_fuell.punkte
    );

    // 2) Short, accurate explanation (< 16 words!) mentioning uncertainty word still passes on content!
    let kurz_richtig = "Ich bin unsicher, aber reflektierter und gebrochener Strahl stehen bei 90 Grad, p-Polarisation weg, tan(alpha_B) = n2/n1.";
    let r_kurz = feynman_pruefen_lokal(&punkte, kurz_richtig);
    // Without AI the best a keyword hit can earn is "teilweise".
    assert_eq!(
        r_kurz.punkte[0].stand,
        FeynmanStand::Teilweise,
        "{r_kurz:?}"
    );
    assert_eq!(
        r_kurz.punkte[1].stand,
        FeynmanStand::Teilweise,
        "{r_kurz:?}"
    );
    assert!(!r_kurz.mit_ki);
}

#[test]
fn feynman_ohne_ki_verneinung_sitzt_nie() {
    let w = welt();
    let brewster = vec![EinstufungsFrage::wahl(
        "fach:1",
        "Wie lautet die Formel für den Brewster-Winkel?",
        vec![
            KartenOption {
                index: 0,
                text: "tan(theta_B) = n2/n1".into(),
            },
            KartenOption {
                index: 1,
                text: "sin(theta_B) = n2/n1".into(),
            },
        ],
        vec![0],
        "tan θ_B = n2/n1",
    )];
    let punkte = feynman_punkte(&brewster);
    let erklaerung = "keine Ahnung, was tan und n2/n1 hier sollen";
    let p = feynman_pruefen_lokal(&punkte, erklaerung);
    assert!(
        p.punkte.iter().all(|u| u.stand != FeynmanStand::Gekonnt),
        "{p:?}"
    );
    // Even an offline verdict marked "gekonnt" (e.g. by the client) must not log "sitzt".
    let m = fragen(&w.v, &w.thema, jetzt()).unwrap();
    let mut offline = feynman_pruefen_lokal(&feynman_punkte(&m.fragen), erklaerung);
    for u in &mut offline.punkte {
        u.stand = FeynmanStand::Gekonnt;
    }
    let lauf = Id::new().to_string();
    let r = abgeben_feynman(
        &w.v,
        &lauf,
        &w.thema,
        &m.fragen,
        erklaerung,
        &offline,
        jetzt(),
    )
    .unwrap();
    assert!(r.sitzt.is_empty() && r.fragen.iter().all(|f| !f.richtig));
    let zeilen = lesen(&w.v, Some(&w.thema)).unwrap();
    assert!(zeilen.iter().all(|z| z.ergebnis == Einschaetzung::Unsicher));
}

#[test]
fn meta_filter_laesst_fachfragen_mit_findest_du_durch() {
    assert!(!ist_meta_text("Welchen Wert findest du für ω₀?"));
    assert!(!ist_meta_text("Wie groß schätzt du die Zahl der Atome ab?"));
    assert!(ist_meta_text("Wie findest du das Thema?"));
    assert!(ist_meta_text("Wie schätzt du dich hier ein?"));
}

#[test]
fn feynman_ai_verdict_validation_and_logging_writes_vb_messung() {
    let w = welt();
    let m = fragen(&w.v, &w.thema, jetzt()).unwrap();
    let punkte = feynman_punkte(&m.fragen);

    let ki_eingabe = json!({
        "zusammenfassung": "Bildort sitzt, Linsengleichung fehlt noch.",
        "punkte": [
            {
                "frage": m.fragen[0].id,
                "stand": "gekonnt",
                "rueckmeldung": "Korrekt erklärt, dass das reelle Bild hinter der Sammellinse liegt."
            },
            {
                "frage": m.fragen[1].id,
                "stand": "fehlt",
                "rueckmeldung": "Der Zusammenhang zwischen Gegenstandsweite, Bildweite und Brennweite fehlt.",
                "nachfrage": "Wie hängen 1/f, 1/g und 1/b zusammen?"
            }
        ]
    });
    let pruefung = feynman_annehmen(&punkte, &ki_eingabe).unwrap();
    assert!(pruefung.mit_ki);
    assert!(pruefung.konsens.is_none());
    assert_eq!(pruefung.punkte[0].stand, FeynmanStand::Gekonnt);
    assert_eq!(pruefung.punkte[1].stand, FeynmanStand::Fehlt);

    let lauf = Id::new().to_string();
    let res = abgeben_feynman(
        &w.v,
        &lauf,
        &w.thema,
        &m.fragen,
        "Das Bild entsteht hinter der Linse.",
        &pruefung,
        jetzt(),
    )
    .unwrap();
    assert_eq!(
        res.fragen.iter().map(|f| f.richtig).collect::<Vec<_>>(),
        vec![true, false]
    );
    let zeilen = lesen(&w.v, Some(&w.thema)).unwrap();
    assert_eq!(zeilen.len(), 2);
    assert_eq!(zeilen[0].ergebnis, Einschaetzung::Gekonnt);
    assert_eq!(zeilen[1].ergebnis, Einschaetzung::Fehlt);
    assert_eq!(zeilen[0].antwort, "Das Bild entsteht hinter der Linse.");
    assert_eq!(zeilen[0].konfidenz, None);
    assert_eq!(zeilen[0].strittig, None);
}

#[test]
fn feynman_konsens_computes_majority_confidence_and_logs_disputes() {
    let w = welt();
    let m = fragen(&w.v, &w.thema, jetzt()).unwrap();
    let punkte = feynman_punkte(&m.fragen);
    let (id0, id1) = (&m.fragen[0].id, &m.fragen[1].id);
    let lauf = |s0: &str, s1: &str, sum: &str| {
        json!({
            "zusammenfassung": sum,
            "punkte": [
                {"frage": id0, "stand": s0, "rueckmeldung": format!("r0-{s0}"), "nachfrage": "n0?"},
                {"frage": id1, "stand": s1, "rueckmeldung": format!("r1-{s1}"), "nachfrage": "n1?"},
            ]
        })
    };

    // 2 of 3 win for id0 (gekonnt), 1 gekonnt / 1 teilweise / 1 fehlt ties to fehlt for id1.
    let k = feynman_konsens(
        &punkte,
        &[
            lauf("gekonnt", "gekonnt", "Alles sitzt."),
            lauf("fehlt", "teilweise", "Teils."),
            lauf("gekonnt", "fehlt", "Luecke."),
        ],
    )
    .unwrap();
    assert_eq!(k.punkte[0].stand, FeynmanStand::Gekonnt);
    assert_eq!(k.punkte[0].nachfrage, None);
    assert_eq!(k.punkte[1].stand, FeynmanStand::Fehlt);
    assert_eq!(k.punkte[1].nachfrage.as_deref(), Some("n1?"));
    let kons = k.konsens.as_ref().unwrap();
    assert_eq!(kons.ergebnis.erfuellt, vec![id0.clone()]);
    assert_eq!(kons.ergebnis.fehlend, vec![id1.clone()]);
    assert_eq!(kons.strittig, vec![id0.clone(), id1.clone()]);
    assert!((kons.konfidenz - 2.0 / 3.0).abs() < 1e-12);
    assert_eq!(
        k.zusammenfassung,
        "1 von 2 Prüfpunkten sitzen, 1 noch ergänzen."
    );

    // When only one valid run remains, consensus must stay unset (no fake 100% confidence).
    let einzeln = feynman_konsens(
        &punkte,
        &[
            json!({"punkte": []}),
            lauf("gekonnt", "gekonnt", "Ok."),
            json!({"punkte": []}),
        ],
    )
    .unwrap();
    assert!(einzeln.konsens.is_none());

    // Malformed run is skipped when valid runs remain; tie counts as not fulfilled.
    let patt = feynman_konsens(
        &punkte,
        &[
            json!({"punkte": []}),
            lauf("gekonnt", "gekonnt", "Ok."),
            lauf("fehlt", "gekonnt", "Nein."),
        ],
    )
    .unwrap();
    assert_eq!(patt.punkte[0].stand, FeynmanStand::Fehlt);
    assert_eq!(patt.punkte[1].stand, FeynmanStand::Gekonnt);
    let pk = patt.konsens.as_ref().unwrap();
    assert_eq!(pk.strittig, vec![id0.clone()]);
    assert!((pk.konfidenz - 0.75).abs() < 1e-12);

    // Persisting logs confidence on both lines and `strittig: true` only on disputed checkpoints.
    let lauf_id = Id::new().to_string();
    abgeben_feynman(
        &w.v,
        &lauf_id,
        &w.thema,
        &m.fragen,
        "Erklaerung.",
        &patt,
        jetzt(),
    )
    .unwrap();
    let zeilen = lesen(&w.v, Some(&w.thema)).unwrap();
    assert_eq!(zeilen.len(), 2);
    assert_eq!(zeilen[0].konfidenz, Some(0.75));
    assert_eq!(zeilen[0].strittig, Some(true));
    assert_eq!(zeilen[1].konfidenz, Some(0.75));
    assert_eq!(zeilen[1].strittig, None);

    // Invalid confidence from an untrusted caller is rejected before writing.
    let mut schlecht = patt;
    schlecht.konsens.as_mut().unwrap().konfidenz = 1.5;
    assert!(abgeben_feynman(
        &w.v,
        &Id::new().to_string(),
        &w.thema,
        &m.fragen,
        "E.",
        &schlecht,
        jetzt()
    )
    .is_err());
}

#[test]
fn mc_options_are_shuffled_in_code_preserving_all_options_and_correct_index() {
    let w = welt();
    let wunsch = json!({"cortex": "19-Optik", "was": "Brechung", "stil": {"sprache": "normal", "naehe": "genau", "genauigkeit": "normal"}});
    let k = kontext_fuer(&w.v, Was::Lektion, &wunsch).unwrap().unwrap();
    let eingabe = json!({
        "fragen": [
            {
                "konzept": "Brewster-Winkel",
                "frage": "Welcher Winkel liegt beim Brewster-Winkel zwischen reflektiertem und gebrochenem Strahl?",
                "optionen": ["90 Grad", "45 Grad", "180 Grad", "0 Grad"],
                "richtig": 0,
                "begruendung": "Am Brewster-Winkel stehen reflektierter und gebrochener Strahl senkrecht aufeinander."
            }
        ]
    });

    // Across multiple runs with AI always putting the right answer at index 0, the engine shuffles
    // options uniformly so the target index does not stay stuck at 0.
    let mut positionen = BTreeSet::new();
    let erwartet: BTreeSet<&str> = BTreeSet::from(["90 Grad", "45 Grad", "180 Grad", "0 Grad"]);
    for _ in 0..48 {
        let m = fragen_annehmen(&k, &eingabe).unwrap();
        let f = &m.fragen[0];
        let texte: BTreeSet<&str> = f.optionen.iter().map(|o| o.text.as_str()).collect();
        assert_eq!(texte, erwartet, "shuffle must keep every option");
        assert!(
            f.optionen.iter().enumerate().all(|(i, o)| o.index == i),
            "shuffled options must carry contiguous indices 0..n"
        );
        assert_eq!(f.richtig.len(), 1);
        let r = f.richtig[0];
        assert_eq!(f.optionen[r].text, "90 Grad");
        positionen.insert(r);
    }
    assert!(
        positionen.len() >= 3,
        "right answer must spread across positions, not stay at 0: {positionen:?}"
    );

    // Deterministic seed check: same seed yields identical order, varied seeds cover all 4 slots.
    let basis = || {
        ["A-richtig", "B-falsch", "C-falsch", "D-falsch"]
            .into_iter()
            .enumerate()
            .map(|(index, text)| KartenOption {
                index,
                text: text.into(),
            })
            .collect::<Vec<_>>()
    };
    let (a1, r1) = mische_optionen(basis(), 0, "seed-42");
    let (a2, r2) = mische_optionen(basis(), 0, "seed-42");
    assert_eq!((&a1, r1), (&a2, r2));
    assert_eq!(a1[r1].text, "A-richtig");

    let alle_slots: BTreeSet<usize> = (0..40)
        .map(|i| {
            let (opt, r) = mische_optionen(basis(), 0, &format!("seed-{i}"));
            assert_eq!(opt[r].text, "A-richtig");
            r
        })
        .collect();
    assert_eq!(alle_slots, BTreeSet::from([0, 1, 2, 3]));
}

#[test]
fn guessed_right_answer_is_downgraded_to_unsicher_in_abgeben_and_abgeben_fragen() {
    let w = welt();
    let m = fragen(&w.v, &w.thema, jetzt()).unwrap();
    let fa = m.fragen.iter().find(|f| f.knoten == vec![w.a]).unwrap();
    let fb = m.fragen.iter().find(|f| f.knoten == vec![w.b]).unwrap();

    // Vault card/task path (`abgeben`): right pick flagged `geraten: true` becomes `unsicher`
    // (not `gekonnt`), so the node lands in `fehlt` and the tutor does not skip it.
    let geraten_richtig = EinstufungsAntwort {
        frage: fa.id.clone(),
        gewaehlt: Some(fa.richtig.clone()),
        geraten: true,
        ..Default::default()
    };
    // Wrong pick flagged `geraten: true` stays `fehlt` (never upgraded to `unsicher`).
    let falsch_idx = fa
        .optionen
        .iter()
        .find(|o| !fb.richtig.contains(&o.index))
        .map(|o| o.index)
        .unwrap_or(0);
    let geraten_falsch = EinstufungsAntwort {
        frage: fb.id.clone(),
        gewaehlt: Some(vec![falsch_idx]),
        geraten: true,
        ..Default::default()
    };
    let lauf = Id::new().to_string();
    let res = abgeben(
        &w.v,
        &lauf,
        &w.thema,
        &[geraten_richtig, geraten_falsch],
        jetzt(),
    )
    .unwrap();
    assert!(res.sitzt.is_empty(), "guessed right answer must not sit");
    assert!(res.fehlt.iter().any(|k| k.titel == "Bildort"));
    assert!(!res.fragen[0].richtig);
    let zeilen = lesen(&w.v, Some(&w.thema)).unwrap();
    assert_eq!(zeilen.len(), 2);
    assert!(!zeilen[0].richtig);
    assert_eq!(zeilen[0].ergebnis, Einschaetzung::Unsicher);
    assert!(!zeilen[1].richtig);
    assert_eq!(zeilen[1].ergebnis, Einschaetzung::Fehlt);
    let (fehlt, sitzt) = nachgeprueft(&w.v, &w.thema).unwrap().unwrap();
    assert!(sitzt.is_empty());
    assert!(fehlt.contains(&w.a));

    // AI-generated domain MC path (`abgeben_fragen`): same downgrade from `gekonnt` to `unsicher`.
    let wunsch = json!({"cortex": "19-Optik", "was": "Brechung", "stil": {"sprache": "normal", "naehe": "genau", "genauigkeit": "normal"}});
    let k = kontext_fuer(&w.v, Was::Lektion, &wunsch).unwrap().unwrap();
    let knoten_id = k.knoten[0].id.to_string();
    let eingabe = json!({
        "fragen": [
            {
                "konzept": "Snellius",
                "frage": "Wie lautet das Snelliussche Brechungsgesetz?",
                "optionen": ["n1 sin(a) = n2 sin(b)", "n1 cos(a) = n2 cos(b)", "n1/sin(a) = n2/sin(b)"],
                "richtig": 0,
                "begruendung": "n1 sin(a) = n2 sin(b).",
                "knoten": [knoten_id]
            }
        ]
    });
    let fm = fragen_annehmen(&k, &eingabe).unwrap();
    let f = &fm.fragen[0];
    let r_idx = f.richtig[0];
    let res_ki = abgeben_fragen(
        &w.v,
        &Id::new().to_string(),
        &fm.thema.id,
        &fm.fragen,
        &[EinstufungsAntwort {
            frage: f.id.clone(),
            gewaehlt: Some(vec![r_idx]),
            geraten: true,
            ..Default::default()
        }],
        jetzt(),
    )
    .unwrap();
    assert!(!res_ki.fragen[0].richtig);
    assert!(res_ki.sitzt.is_empty());
    assert_eq!(res_ki.fehlt.len(), 1);
    assert_eq!(res_ki.fehlt[0].titel, "Brechungsgesetz");
    let ki_zeilen = lesen(&w.v, Some(&fm.thema.id)).unwrap();
    assert_eq!(ki_zeilen.len(), 1);
    assert!(!ki_zeilen[0].richtig);
    assert_eq!(ki_zeilen[0].ergebnis, Einschaetzung::Unsicher);
}

#[test]
fn weiss_ich_nicht_records_fehlt_without_guessing_and_rejects_self_assessed_gekonnt() {
    let w = welt();
    let m = fragen(&w.v, &w.thema, jetzt()).unwrap();
    let fa = m.fragen.iter().find(|f| f.knoten == vec![w.a]).unwrap();

    // Vault card/task path (`abgeben`): `einschaetzung: Some(Fehlt)` without `gewaehlt` is accepted
    // as an honest "Weiß ich nicht", never as `gekonnt`.
    let weiss_nicht = EinstufungsAntwort {
        frage: fa.id.clone(),
        einschaetzung: Some(Einschaetzung::Fehlt),
        ..Default::default()
    };
    let lauf = Id::new().to_string();
    let res = abgeben(&w.v, &lauf, &w.thema, &[weiss_nicht], jetzt()).unwrap();
    assert!(res.sitzt.is_empty());
    assert!(res.fehlt.iter().any(|k| k.titel == "Bildort"));
    assert!(!res.fragen[0].richtig);
    let zeilen = lesen(&w.v, Some(&w.thema)).unwrap();
    assert_eq!(zeilen.len(), 1);
    assert_eq!(zeilen[0].ergebnis, Einschaetzung::Fehlt);
    assert_eq!(zeilen[0].antwort, "Weiß ich nicht");

    // Self-assessing `Gekonnt` or `Unsicher` without a choice must still be rejected.
    let schummel = EinstufungsAntwort {
        frage: fa.id.clone(),
        einschaetzung: Some(Einschaetzung::Gekonnt),
        ..Default::default()
    };
    assert!(abgeben(&w.v, &Id::new().to_string(), &w.thema, &[schummel], jetzt()).is_err());

    // AI-generated domain MC path (`abgeben_fragen`): same honest "Weiß ich nicht" support.
    let wunsch = json!({"cortex": "19-Optik", "was": "Brechung", "stil": {"sprache": "normal", "naehe": "genau", "genauigkeit": "normal"}});
    let k = kontext_fuer(&w.v, Was::Lektion, &wunsch).unwrap().unwrap();
    let knoten_id = k.knoten[0].id.to_string();
    let eingabe = json!({
        "fragen": [
            {
                "konzept": "Fresnel-Näherung",
                "frage": "In der Fresnel-Näherung beschreibt $r = \\sqrt{z^2 + (x-x')^2 + (y-y')^2}$ den Abstand zwischen Quelle und Schirm bei $z \\gg |x-x'|, |y-y'|$. Wie lautet die Näherung erster Ordnung von $r$?",
                "optionen": [
                    "$r \\approx z + \\frac{(x-x')^2 + (y-y')^2}{2z}$",
                    "$r \\approx z + (x-x')^2 + (y-y')^2$",
                    "$r \\approx \\frac{z^2}{2((x-x')^2 + (y-y')^2)}$"
                ],
                "richtig": 0,
                "begruendung": "Mit $\\sqrt{1+\\varepsilon} \\approx 1 + \\varepsilon/2$ folgt $r \\approx z + \\frac{(x-x')^2 + (y-y')^2}{2z}$.",
                "knoten": [knoten_id]
            }
        ]
    });
    let fm = fragen_annehmen(&k, &eingabe).unwrap();
    assert_eq!(fm.fragen.len(), 1);
    let f = &fm.fragen[0];
    let res_ki = abgeben_fragen(
        &w.v,
        &Id::new().to_string(),
        &fm.thema.id,
        &fm.fragen,
        &[EinstufungsAntwort {
            frage: f.id.clone(),
            einschaetzung: Some(Einschaetzung::Fehlt),
            ..Default::default()
        }],
        jetzt(),
    )
    .unwrap();
    assert!(!res_ki.fragen[0].richtig);
    assert!(res_ki.sitzt.is_empty());
    assert_eq!(res_ki.fehlt.len(), 1);
    let ki_zeilen = lesen(&w.v, Some(&fm.thema.id)).unwrap();
    assert_eq!(ki_zeilen.len(), 1);
    assert_eq!(ki_zeilen[0].ergebnis, Einschaetzung::Fehlt);
    assert_eq!(ki_zeilen[0].antwort, "Weiß ich nicht");

    // Self-assessing `Gekonnt` without choice is also rejected in `abgeben_fragen`.
    assert!(abgeben_fragen(
        &w.v,
        &Id::new().to_string(),
        &fm.thema.id,
        &fm.fragen,
        &[EinstufungsAntwort {
            frage: f.id.clone(),
            einschaetzung: Some(Einschaetzung::Gekonnt),
            ..Default::default()
        }],
        jetzt(),
    )
    .is_err());

    // Prompt explicitly demands self-contained questions with symbol/variable context.
    let prompt = fragen_system();
    assert!(prompt.contains("aus sich heraus eindeutig verständlich"));
    assert!(prompt.contains("Symbole/Variablen"));
}

#[test]
fn thema_knoten_loads_nested_folgt_aus_prerequisites() {
    let w = welt();
    let knoten = thema_knoten(&w.v, &w.thema);
    let titel: Vec<&str> = knoten.iter().map(|n| n.titel.as_str()).collect();
    assert!(titel.contains(&"Linsengleichung"), "{titel:?}");
    assert!(
        titel.contains(&"Brechungsgesetz"),
        "nested folgt_aus [[ID]] prerequisite missing: {titel:?}"
    );

    // Also cover multiple justification groups `[[id1, id2], [id3]]` without duplicates.
    let fach = objekte::list(&w.v, Typ::Fach).unwrap().0[0].id().unwrap();
    let thema = objekte::create(&w.v, Typ::Thema, "Interferenz", Some(fach))
        .unwrap()
        .id()
        .unwrap();
    let (p1, p2, p3, k) = (Id::new(), Id::new(), Id::new(), Id::new());
    for (id, name, rest) in [
        (p1, "Superposition", String::new()),
        (p2, "Phasendifferenz", String::new()),
        (p3, "Wellenlänge", String::new()),
        (
            k,
            "Doppelspalt",
            format!("themen: [{thema}]\nfolgt_aus: [[{p1}, {p2}], [{p2}, {p3}]]\n"),
        ),
    ] {
        datei(
            &w.v.path("knoten").join(format!("{id}.md")),
            &format!(
                "---\nid: {id}\ntyp: knoten\nschema: 1\ntitel: {name}\nfach: {fach}\nart: formel\n{rest}---\n"
            ),
        );
    }

    let ids: Vec<Id> = thema_knoten(&w.v, &thema.to_string())
        .into_iter()
        .map(|n| n.id)
        .collect();
    assert_eq!(ids.len(), 4, "expected node + 3 unique premises: {ids:?}");
    for erwartet in [k, p1, p2, p3] {
        assert!(ids.contains(&erwartet), "missing {erwartet} in {ids:?}");
    }
}

#[test]
fn feynman_lokal_prueft_erklaerung_und_skizze_gemeinsam_ohne_marken_treffer() {
    let punkte = vec![
        FeynmanPunkt {
            id: "fach:1".into(),
            frage: "Was passiert bei Totalreflexion?".into(),
            erwartet: "Grenzwinkel Brechungsindex".into(),
        },
        FeynmanPunkt {
            id: "fach:2".into(),
            frage: "Was gehört in die Darstellung?".into(),
            erwartet: "Skizze Erklärung".into(),
        },
    ];
    let kombiniert = super::super::explain_draw::kombiniere_erklaerung_und_skizze(
        "Der Grenzwinkel hängt vom Material ab.",
        Some("Brechungsindex n1 > n2 eingezeichnet."),
    );
    let r = feynman_pruefen_lokal(&punkte, &kombiniert);
    assert_eq!(r.punkte[0].stand, FeynmanStand::Teilweise);
    // Standalone section headers `[Erklärung]` / `[Skizze]` must not count as keyword hits.
    assert_eq!(r.punkte[1].stand, FeynmanStand::Fehlt);

    let system = feynman_system();
    assert!(system.contains("[Erklärung]"));
    assert!(system.contains("[Skizze]"));

    // Combined explanation + sketch keeps FL10B consensus logging compatible.
    let w = welt();
    let m = fragen(&w.v, &w.thema, jetzt()).unwrap();
    let fp = feynman_punkte(&m.fragen);
    let lauf = |s: &str| {
        json!({
            "zusammenfassung": "Gemeinsam geprüft.",
            "punkte": m.fragen.iter().map(|f| json!({
                "frage": f.id,
                "stand": s,
                "rueckmeldung": "Passt."
            })).collect::<Vec<_>>()
        })
    };
    let pruefung = feynman_konsens(&fp, &[lauf("gekonnt"), lauf("gekonnt")]).unwrap();
    let combined_log = super::super::explain_draw::kombiniere_erklaerung_und_skizze(
        "Das Bild entsteht hinter der Linse.",
        Some("Skizzenpfeil hinter dem Brennpunkt."),
    );
    let res = abgeben_feynman(
        &w.v,
        &Id::new().to_string(),
        &w.thema,
        &m.fragen,
        &combined_log,
        &pruefung,
        jetzt(),
    )
    .unwrap();
    assert!(res.fragen.iter().all(|f| f.richtig));
    let zeilen = lesen(&w.v, Some(&w.thema)).unwrap();
    assert_eq!(zeilen[0].antwort, combined_log);
    assert_eq!(zeilen[0].konfidenz, Some(1.0));
}

#[test]
fn duplicate_question_ids_are_rejected_without_writing_in_abgeben_and_abgeben_fragen() {
    let w = welt();
    let m = fragen(&w.v, &w.thema, jetzt()).unwrap();
    let fa = &m.fragen[0];
    let doppel_karte = vec![
        EinstufungsAntwort {
            frage: fa.id.clone(),
            gewaehlt: Some(fa.richtig.clone()),
            ..Default::default()
        },
        EinstufungsAntwort {
            frage: fa.id.clone(),
            gewaehlt: Some(fa.richtig.clone()),
            ..Default::default()
        },
    ];
    let err = abgeben(
        &w.v,
        &Id::new().to_string(),
        &w.thema,
        &doppel_karte,
        jetzt(),
    )
    .unwrap_err();
    assert!(err.to_string().contains("doppelt"), "{err}");
    assert!(lesen(&w.v, Some(&w.thema)).unwrap().is_empty());

    let wunsch = json!({"cortex": "19-Optik", "was": "Brechung", "stil": {"sprache": "normal", "naehe": "genau", "genauigkeit": "normal"}});
    let k = kontext_fuer(&w.v, Was::Lektion, &wunsch).unwrap().unwrap();
    let eingabe = json!({
        "fragen": [
            {
                "konzept": "Fresnel-Näherung",
                "frage": "Für $z \\gg |x|$ gilt $r = \\sqrt{z^2 + x^2}$. Wie lautet die Näherung erster Ordnung?",
                "optionen": [
                    "$r \\approx z + \\frac{x^2}{2z}$",
                    "$r \\approx z + x^2$",
                    "$r \\approx \\frac{z^2}{2x^2}$"
                ],
                "richtig": 0,
                "begruendung": "Mit $\\sqrt{1+\\varepsilon} \\approx 1 + \\varepsilon/2$ folgt $z + x^2/(2z)$."
            }
        ]
    });
    let fm = fragen_annehmen(&k, &eingabe).unwrap();
    let f = &fm.fragen[0];
    let doppel_ki = vec![
        EinstufungsAntwort {
            frage: f.id.clone(),
            gewaehlt: Some(f.richtig.clone()),
            ..Default::default()
        },
        EinstufungsAntwort {
            frage: f.id.clone(),
            einschaetzung: Some(Einschaetzung::Fehlt),
            ..Default::default()
        },
    ];
    let err = abgeben_fragen(
        &w.v,
        &Id::new().to_string(),
        &fm.thema.id,
        &fm.fragen,
        &doppel_ki,
        jetzt(),
    )
    .unwrap_err();
    assert!(err.to_string().contains("doppelt"), "{err}");
    assert!(lesen(&w.v, Some(&fm.thema.id)).unwrap().is_empty());
}

#[test]
fn fragen_prompt_prioritizes_understanding_over_multi_step_calculations() {
    let prompt = fragen_system();
    let lower = prompt.to_lowercase();
    assert!(lower.contains("verständnis"), "{prompt}");
    assert!(lower.contains("konzepte"), "{prompt}");
    assert!(lower.contains("zusammenhänge"), "{prompt}");
    assert!(lower.contains("grenzfälle"), "{prompt}");
    assert!(lower.contains("einheiten/vorzeichen"), "{prompt}");
    assert!(lower.contains("keine langwierigen"), "{prompt}");
    assert!(
        lower.contains("kopf-") && lower.contains("überschlagsrechnung"),
        "{prompt}"
    );
    assert!(lower.contains("qualitative bewertung"), "{prompt}");

    // Existing JSON/tool schema stays compatible while clarifying question focus.
    let tool = fragen_werkzeug();
    assert_eq!(tool.name, FRAGEN_WERKZEUG);
    let required = tool.schema["required"].as_array().unwrap();
    assert_eq!(required.len(), 1);
    assert_eq!(required[0], "fragen");
    let frage_desc = tool.schema["properties"]["fragen"]["items"]["properties"]["frage"]
        ["description"]
        .as_str()
        .unwrap()
        .to_lowercase();
    assert!(
        frage_desc.contains("verständnis")
            && frage_desc.contains("keine langwierige rechenaufgabe"),
        "{frage_desc}"
    );

    // User request text reinforces understanding over calculation as well.
    let w = welt();
    let wunsch = json!({"cortex": "19-Optik", "was": "Brechung", "stil": {"sprache": "normal", "naehe": "genau", "genauigkeit": "normal"}});
    let k = kontext_fuer(&w.v, Was::Lektion, &wunsch).unwrap().unwrap();
    let bitte = fragen_bitte(&k);
    assert_eq!(bitte.system, prompt);
    assert_eq!(bitte.werkzeuge.len(), 1);
    assert_eq!(bitte.werkzeuge[0].name, FRAGEN_WERKZEUG);
    let crate::dialog::Teil::Text(user_msg) = &bitte.nachrichten[0].teile[0] else {
        panic!("expected text part in fragen_bitte message");
    };
    let user_msg = user_msg.to_lowercase();
    assert!(
        user_msg.contains("verständnis") && user_msg.contains("statt langwieriger rechenaufgaben"),
        "{user_msg}"
    );
}
