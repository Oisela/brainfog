use chrono::Days;
use serde_json::json;

use super::*;
use crate::log;
use crate::objekte::{self, Typ};

fn tag(s: &str) -> NaiveDate {
    s.parse().unwrap()
}

fn um(t: &str) -> DateTime<FixedOffset> {
    DateTime::parse_from_rfc3339(&format!("{t}T12:00:00+01:00")).unwrap()
}

struct Fix {
    _dir: tempfile::TempDir,
    v: Vault,
    fach: Id,
    thema: Id,
    pfad: std::path::PathBuf,
}

/// A subject without exam date and one topic: the rules must hold without any of that.
fn fix() -> Fix {
    let dir = tempfile::tempdir().unwrap();
    let v = Vault::init(dir.path()).unwrap();
    v.set_device("pc").unwrap();
    let fach = objekte::create(&v, Typ::Fach, "Gitarre", None).unwrap();
    let id = fach.id().unwrap();
    let thema = objekte::create(&v, Typ::Thema, "Akkorde", Some(id)).unwrap();
    Fix {
        pfad: fach.path.parent().unwrap().to_path_buf(),
        thema: thema.id().unwrap(),
        fach: id,
        _dir: dir,
        v,
    }
}

impl Fix {
    fn thema_neu(&self, titel: &str) -> Id {
        objekte::create(&self.v, Typ::Thema, titel, Some(self.fach))
            .unwrap()
            .id()
            .unwrap()
    }

    fn knoten(&self, titel: &str, thema: Id) -> Id {
        let id = Id::new();
        let text = format!(
            "---\nid: {id}\ntyp: knoten\nschema: 1\ntitel: {titel}\nart: formel\nfach: {}\nthemen:\n- {thema}\n---\n$x$\n",
            self.fach
        );
        std::fs::write(self.v.path("knoten").join(format!("{id}-k.md")), text).unwrap();
        id
    }

    fn lektion(&self, titel: &str, thema: Id, zusatz: &str, schritt: &str) -> Id {
        let id = Id::new();
        let ordner = self.pfad.join("lektionen");
        std::fs::create_dir_all(&ordner).unwrap();
        std::fs::write(
            ordner.join(format!("{id}-l.md")),
            format!(
                "---\nid: {id}\ntyp: lektion\nschema: 1\ntitel: {titel:?}\nfach: {}\nthema: {thema}\n{zusatz}---\n\
                 ## Schritt {{#s-a verdeckt_ab=C{schritt}}}\n\n:::frage\nWas?\n:::\n",
                self.fach
            ),
        )
        .unwrap();
        id
    }

    fn aufgabe(&self, titel: &str, thema: Id) -> Id {
        self.lektion(titel, thema, "rolle: uebung\n", "")
    }

    fn logge(&self, ordner: &str, e: Value) {
        let Value::Object(m) = e else { panic!() };
        log::append(&self.v.path(ordner), "pc", m).unwrap();
    }

    /// One attempt at a lesson, ending in `ergebnis` of its only step.
    fn versuch(&self, sitzung: &str, lektion: Id, tag: &str, ergebnis: &str, typ: Option<&str>) {
        let t = |m: u32| format!("{tag}T18:{m:02}:00+01:00");
        let l = lektion.to_string();
        self.logge(
            "sitzungen",
            json!({"art":"start","modus":"lern","stufe":"A","lektion":l,"sitzung":sitzung,"t":t(0)}),
        );
        self.logge(
            "sitzungen",
            json!({"art":"schritt","schritt":"s-a","lektion":l,"sitzung":sitzung,"t":t(1)}),
        );
        self.logge(
            "sitzungen",
            json!({"art":"versuch","schritt":"s-a","lektion":l,"sitzung":sitzung,"t":t(2),
                   "text":"x","ergebnis":ergebnis}),
        );
        if let Some(typ) = typ {
            self.logge(
                "sitzungen",
                json!({"art":"fehlertyp","schritt":"s-a","typ":typ,"quelle":"frage","lektion":l,
                       "sitzung":sitzung,"t":t(3)}),
            );
        }
        self.logge(
            "sitzungen",
            json!({"art":"ende","grund":"fertig","lektion":l,"sitzung":sitzung,"t":t(4)}),
        );
    }

    fn karte(&self, karte: Id, note: u8, tag: &str) {
        self.logge(
            "reviews",
            json!({"art":"review","karte":karte.to_string(),"note":note,"quelle":"karte",
                   "hinweise":0,"sitzung":"R","t":format!("{tag}T09:00:00+01:00")}),
        );
    }

    /// An exam with one part on `themen` (IDs or titles) and these lessons, and a mock exam of
    /// it, handed in and corrected.
    #[allow(clippy::too_many_arguments)]
    fn probe(
        &self,
        titel: &str,
        themen: &[String],
        lektionen: &[Id],
        punkte: f64,
        fehler: Option<&str>,
        notiz: Option<&str>,
        unberuehrt: bool,
        tag: &str,
    ) -> (Id, Id) {
        let pruefung = self.pruefung(titel, themen, lektionen, unberuehrt);
        (
            pruefung,
            self.probe_zu(pruefung, punkte, fehler, notiz, tag),
        )
    }

    fn pruefung(&self, titel: &str, themen: &[String], lektionen: &[Id], unberuehrt: bool) -> Id {
        let id = Id::new();
        let ordner = self.pfad.join("pruefungen");
        std::fs::create_dir_all(&ordner).unwrap();
        let liste = |l: Vec<String>| {
            l.iter()
                .map(|t| format!("  - {t}\n"))
                .collect::<Vec<_>>()
                .join("")
        };
        let lektionen = liste(lektionen.iter().map(Id::to_string).collect());
        std::fs::write(
            ordner.join(format!("{id}-p.md")),
            format!(
                "---\nid: {id}\ntyp: pruefung\nschema: 1\ntitel: {titel}\nfach: {}\nart: pruefung\n\
                 dauer_min: 60\nunberuehrt: {unberuehrt}\nteilaufgaben:\n- nr: '1'\n  punkte: 10\n  themen:\n{}  lektionen:\n{lektionen}---\n",
                self.fach,
                liste(themen.to_vec()),
            ),
        )
        .unwrap();
        id
    }

    fn probe_zu(
        &self,
        pruefung: Id,
        punkte: f64,
        fehler: Option<&str>,
        notiz: Option<&str>,
        tag: &str,
    ) -> Id {
        let probe = Id::new();
        let p = probe.to_string();
        let t = |m: u32| format!("{tag}T10:{m:02}:00+01:00");
        self.logge(
            "sitzungen",
            json!({"art":"probe_start","probe":p,"pruefung":pruefung.to_string(),"limit_min":60,"t":t(0)}),
        );
        self.logge(
            "sitzungen",
            json!({"art":"probe_abgabe","probe":p,"t":t(30)}),
        );
        let mut k = json!({"art":"probe_korrektur","probe":p,"nr":"1","punkte":punkte,"t":t(40)});
        if let Some(f) = fehler {
            k["fehler"] = f.into();
        }
        if let Some(n) = notiz {
            k["notiz"] = n.into();
        }
        self.logge("sitzungen", k);
        probe
    }

    fn lage(&self, tag: &str) -> SteuerLage {
        lage(&self.v, um(tag), None).unwrap()
    }
}

fn lektion_von(z: &SteuerZiel) -> Option<Id> {
    match z {
        SteuerZiel::Lektion { lektion, .. } => Some(*lektion),
        _ => None,
    }
}

#[test]
fn without_any_evidence_nothing_is_said() {
    let f = fix();
    f.knoten("Dur", f.thema);
    f.aufgabe("Griff", f.thema);
    let l = f.lage("2026-11-02");
    assert!(l.schwaechen.is_empty());
    assert!(l.naechstes.is_empty());
    assert!(l.muster.is_empty());
    assert!(!l.hat_belege);
    // A task nobody tried is new, not a weakness.
    assert_eq!(l.uebungen.len(), 1);
    assert!(l.uebungen[0].dran && !l.uebungen[0].vorn);
    assert_eq!(l.uebungen[0].warum, None);
}

#[test]
fn reading_and_clean_results_are_no_weakness() {
    let f = fix();
    let k = f.knoten("Dur", f.thema);
    let a = f.aufgabe("Griff", f.thema);
    f.karte(k, 3, "2026-11-01");
    f.versuch("S1", a, "2026-11-01", "richtig", None);
    let l = f.lage("2026-11-02");
    assert!(l.schwaechen.is_empty());
    assert!(l.hat_belege);

    // Only read: touched, not proven, and no statement about how it went.
    let g = fix();
    let lektion = g.lektion(
        "Pfad",
        g.thema,
        "",
        &format!(" lehrt={}", g.knoten("Moll", g.thema)),
    );
    g.logge(
        "sitzungen",
        json!({"art":"start","modus":"lern","lektion":lektion.to_string(),"sitzung":"S",
               "t":"2026-11-01T18:00:00+01:00"}),
    );
    g.logge(
        "sitzungen",
        json!({"art":"schritt","schritt":"s-a","lektion":lektion.to_string(),"sitzung":"S",
               "t":"2026-11-01T18:01:00+01:00"}),
    );
    assert!(g.lage("2026-11-02").schwaechen.is_empty());
}

#[test]
fn next_to_university_a_field_speaks_only_on_its_own_page() {
    let f = fix();
    let lektion = f.aufgabe("Barré", f.thema);
    f.versuch("s1", lektion, "2026-10-25", "falsch", Some("konzept"));
    f.versuch("s2", lektion, "2026-10-26", "falsch", Some("konzept"));
    let jetzt = um("2026-10-30");

    // Alone in the vault the field is what there is.
    let fach = f.fach.to_string();
    let allein = lage(&f.v, jetzt, None).unwrap();
    assert!(!allein.naechstes.is_empty());

    let mut uni = objekte::create(&f.v, Typ::Fach, "E4", None).unwrap();
    uni.doc.set("datum", "2026-11-13");
    crate::frontmatter::write(&uni.path, &uni.doc).unwrap();

    let alles = lage(&f.v, jetzt, None).unwrap();
    assert!(alles.naechstes.is_empty(), "{:?}", alles.naechstes);
    assert!(alles.schwaechen.is_empty() && alles.uebungen.is_empty());

    let eigene = lage(&f.v, jetzt, Some(&fach)).unwrap();
    assert_eq!(eigene.naechstes, allein.naechstes);
    assert!(!eigene.uebungen.is_empty());
}

#[test]
fn works_without_exam_and_date_and_names_the_facts() {
    let f = fix();
    f.knoten("Dur", f.thema);
    let a = f.aufgabe("Griff", f.thema);
    f.versuch("S1", a, "2026-11-01", "falsch", Some("faktor"));
    let l = f.lage("2026-11-02");
    assert_eq!(l.schwaechen.len(), 1);
    let s = &l.schwaechen[0];
    assert_eq!(s.titel, "Akkorde");
    assert_eq!(s.fach, f.fach.to_string());
    assert!(!s.aus_probe);
    assert_eq!(s.hakt, Hakt::Fluechtigkeit);
    assert!(s.gruende.iter().any(|g| g.contains("Griff")), "{s:?}");
    assert!(
        s.gruende.iter().any(|g| g.contains("Faktor/Vorzeichen")),
        "{s:?}"
    );
    assert_eq!(lektion_von(&s.ziel), Some(a));
    // Without the lock up to level A the formula node "Dur" is due as a card at once.
    assert_eq!(l.naechstes.len(), 2);
    assert_eq!(lektion_von(&l.naechstes[0].ziel), Some(a));
    assert_eq!(l.naechstes[1].ziel, SteuerZiel::Karten);
}

#[test]
fn a_topic_without_nodes_speaks_through_its_lessons() {
    let f = fix();
    let a = f.aufgabe("Griff", f.thema);
    f.versuch("S1", a, "2026-11-01", "falsch", None);
    let l = f.lage("2026-11-02");
    assert_eq!(l.schwaechen.len(), 1);
    assert_eq!(l.schwaechen[0].hakt, Hakt::Offen);
}

#[test]
fn understanding_leads_to_the_step_that_teaches_it() {
    let f = fix();
    let k = f.knoten("Dur", f.thema);
    let pfad = f.lektion("Pfad", f.thema, "", &format!(" lehrt={k}"));
    let a = f.aufgabe("Griff", f.thema);
    f.versuch("S1", a, "2026-11-01", "falsch", Some("konzept"));
    let s = &f.lage("2026-11-02").schwaechen[0];
    assert_eq!(s.hakt, Hakt::Verstaendnis);
    let SteuerZiel::Lektion {
        lektion,
        schritt,
        aufgabe,
        ..
    } = &s.ziel
    else {
        panic!("{s:?}")
    };
    assert_eq!(*lektion, pfad);
    assert_eq!(schritt.as_deref(), Some("s-a"));
    assert!(!aufgabe);
}

#[test]
fn a_topic_without_tasks_leads_to_its_learning_path() {
    let f = fix();
    let k = f.knoten("Dur", f.thema);
    f.karte(k, 1, "2026-10-30");
    f.karte(k, 1, "2026-11-01");
    let s = &f.lage("2026-11-02").schwaechen[0];
    assert_eq!(
        s.ziel,
        SteuerZiel::Thema {
            thema: f.thema,
            titel: "Akkorde".into()
        }
    );
    assert_eq!(s.knoten[0].titel, "Dur");
}

#[test]
fn old_evidence_fades_away() {
    let f = fix();
    let a = f.aufgabe("Griff", f.thema);
    f.knoten("Dur", f.thema);
    f.versuch("S1", a, "2026-08-01", "falsch", None);
    assert_eq!(f.lage("2026-08-02").schwaechen.len(), 1);
    assert!(f.lage("2026-11-02").schwaechen.is_empty());
}

#[test]
fn a_bad_part_stands_against_weeks_of_clean_practice_and_comes_first() {
    let f = fix();
    let k = f.knoten("Dur", f.thema);
    let spaeter = f.aufgabe("Spätere", f.thema);
    let anderes = f.thema_neu("Anderes");
    let frueher = f.aufgabe("Früher", anderes);
    for d in ["2026-10-01", "2026-10-05", "2026-10-09", "2026-10-13"] {
        f.karte(k, 4, d);
    }
    f.probe(
        "Probe A",
        &[f.thema.to_string()],
        &[],
        3.0,
        Some("modell"),
        Some("Vorzeichen vertauscht"),
        false,
        "2026-11-01",
    );
    let l = f.lage("2026-11-02");
    assert_eq!(l.schwaechen.len(), 1);
    let s = &l.schwaechen[0];
    assert!(s.aus_probe);
    assert_eq!(s.notizen, ["Vorzeichen vertauscht"]);
    assert!(s.gruende[0].contains("Probe A") && s.gruende[0].contains("Modell"));
    // The topic further down the list moved in front.
    assert_eq!(l.uebungen[0].lektion, spaeter);
    assert!(l.uebungen[0].vorn);
    assert_eq!(l.uebungen[1].lektion, frueher);
    assert!(!l.uebungen[1].vorn);
}

#[test]
fn the_task_of_the_part_itself_comes_before_the_rest_of_the_topic() {
    let f = fix();
    f.knoten("Dur", f.thema);
    let andere = f.aufgabe("Andere", f.thema);
    let eigene = f.lektion("Eigene", f.thema, "rolle: altaufgabe\n", "");
    f.probe(
        "P",
        &[f.thema.to_string()],
        &[eigene],
        2.0,
        None,
        None,
        false,
        "2026-11-01",
    );
    let l = f.lage("2026-11-02");
    assert_eq!(l.uebungen[0].lektion, eigene);
    assert_eq!(l.uebungen[1].lektion, andere);
    assert!(l.uebungen[1].vorn);
}

#[test]
fn a_part_names_its_topic_by_title_too() {
    let f = fix();
    f.probe(
        "P",
        &["akkorde".to_string()],
        &[],
        2.0,
        None,
        None,
        false,
        "2026-11-01",
    );
    assert_eq!(f.lage("2026-11-02").schwaechen.len(), 1);
}

#[test]
fn a_weak_part_stays_open_until_two_good_later_days() {
    let f = fix();
    f.knoten("Dur", f.thema);
    let a = f.aufgabe("Griff", f.thema);
    f.probe(
        "P",
        &[f.thema.to_string()],
        &[a],
        2.0,
        None,
        None,
        false,
        "2026-11-01",
    );
    let offen = |t: &str| !f.lage(t).schwaechen.is_empty();
    assert!(offen("2026-11-02"));
    f.versuch("S1", a, "2026-11-02", "richtig", None);
    assert!(offen("2026-11-03"));
    // The same day of the mock exam or a bad day does not count, it starts over.
    f.versuch("S2", a, "2026-11-04", "falsch", None);
    f.versuch("S3", a, "2026-11-05", "richtig", None);
    assert!(offen("2026-11-06"));
    f.versuch("S4", a, "2026-11-06", "richtig", None);
    assert!(!offen("2026-11-07"));
}

#[test]
fn a_later_mock_exam_replaces_the_result_of_the_same_part() {
    let f = fix();
    f.knoten("Dur", f.thema);
    let (p, _) = f.probe(
        "P",
        &[f.thema.to_string()],
        &[],
        2.0,
        None,
        None,
        false,
        "2026-11-01",
    );
    assert!(!f.lage("2026-11-02").schwaechen.is_empty());
    f.probe_zu(p, 9.0, None, None, "2026-11-02");
    assert!(f.lage("2026-11-03").schwaechen.iter().all(|s| !s.aus_probe));
}

#[test]
fn an_error_of_understanding_counts_with_more_points() {
    let f = fix();
    f.probe(
        "P",
        &[f.thema.to_string()],
        &[],
        7.0,
        None,
        None,
        false,
        "2026-11-01",
    );
    assert!(f.lage("2026-11-02").schwaechen.is_empty());
    let g = fix();
    g.probe(
        "P",
        &[g.thema.to_string()],
        &[],
        7.0,
        Some("konzept"),
        None,
        false,
        "2026-11-01",
    );
    assert!(!g.lage("2026-11-02").schwaechen.is_empty());
}

#[test]
fn after_a_mock_exam_only_its_own_topics_show() {
    let f = fix();
    f.knoten("Dur", f.thema);
    let anderes = f.thema_neu("Anderes");
    let a = f.aufgabe("Griff", anderes);
    f.knoten("Moll", anderes);
    f.versuch("S1", a, "2026-11-01", "falsch", None);
    let (_, probe) = f.probe(
        "P",
        &[f.thema.to_string()],
        &[],
        2.0,
        None,
        None,
        false,
        "2026-11-01",
    );
    let l = nach_probe(&f.v, um("2026-11-02"), probe).unwrap();
    assert_eq!(l.schwaechen.len(), 1);
    assert_eq!(l.schwaechen[0].thema, f.thema);
    assert_eq!(f.lage("2026-11-02").schwaechen.len(), 2);
}

#[test]
fn a_part_without_a_topic_says_so_instead_of_guessing() {
    let f = fix();
    let (_, probe) = f.probe("P", &[], &[], 2.0, None, None, false, "2026-11-01");
    let l = nach_probe(&f.v, um("2026-11-02"), probe).unwrap();
    assert!(l.schwaechen.is_empty());
    assert_eq!(l.ohne_thema, ["Teilaufgabe 1"]);
    assert!(l.hat_belege);
}

#[test]
fn tasks_of_an_exam_kept_back_never_show() {
    let f = fix();
    f.knoten("Dur", f.thema);
    let geheim = f.lektion("Geheim", f.thema, "rolle: altaufgabe\n", "");
    let frei = f.aufgabe("Frei", f.thema);
    let p = f.pruefung("Zurück", &[f.thema.to_string()], &[geheim], true);
    f.versuch("S0", frei, "2026-11-01", "falsch", None);
    let l = f.lage("2026-11-02");
    assert_eq!(lektion_von(&l.schwaechen[0].ziel), Some(frei));
    assert!(l.uebungen.iter().all(|u| u.lektion != geheim));

    // Handed in, it no longer is a secret.
    f.probe_zu(p, 2.0, None, None, "2026-11-02");
    let l = f.lage("2026-11-03");
    assert_eq!(l.uebungen[0].lektion, geheim);
}

/// The day after `tag` on which the task first counts as due.
fn erster_dran(f: &Fix, ab: NaiveDate) -> NaiveDate {
    (0..400)
        .map(|n| ab.checked_add_days(Days::new(n)).unwrap())
        .find(|t| f.lage(&t.to_string()).uebungen[0].dran)
        .unwrap()
}

fn mit_datum(f: &Fix, datum: &str) {
    let d = f.pfad.join("fach.md");
    let text = std::fs::read_to_string(&d).unwrap();
    std::fs::write(
        &d,
        text.replacen("---\n", &format!("---\ndatum: {datum}\n"), 1),
    )
    .unwrap();
}

#[test]
fn how_a_task_went_decides_when_it_comes_back() {
    // FSRS over one review per day (lernstand.md, "Aufgabe"): after "again" the next day.
    let f = fix();
    f.knoten("Dur", f.thema);
    let a = f.aufgabe("Griff", f.thema);
    f.versuch("S1", a, "2026-11-01", "falsch", None);
    assert_eq!(erster_dran(&f, tag("2026-11-01")), tag("2026-11-02"));

    // One "good": S = 2.3065, two days at 0.90. A second "good" holds longer.
    let g = fix();
    g.knoten("Dur", g.thema);
    let b = g.aufgabe("Griff", g.thema);
    g.versuch("S1", b, "2026-11-01", "richtig", None);
    assert_eq!(erster_dran(&g, tag("2026-11-01")), tag("2026-11-03"));
    g.versuch("S2", b, "2026-11-03", "richtig", None);
    let zweite = fsrs::Stand::neu(tag("2026-11-01"), 3).weiter(tag("2026-11-03"), 3);
    let am = zweite.faellig_am(0.90);
    assert!((am - tag("2026-11-03")).num_days() > 2, "{am}");
    assert_eq!(erster_dran(&g, tag("2026-11-03")), am);

    // Two attempts on one day: the worse one counts, as "again".
    g.versuch("S3", b, &am.to_string(), "richtig", None);
    g.versuch("S4", b, &am.to_string(), "falsch", None);
    assert_eq!(erster_dran(&g, am), am.succ_opt().unwrap());
}

#[test]
fn a_task_comes_back_sooner_before_the_exam_and_in_a_weak_topic() {
    let lauf = |datum: Option<NaiveDate>, schwach: bool| {
        let f = fix();
        f.knoten("Dur", f.thema);
        let a = f.aufgabe("Griff", f.thema);
        if let Some(d) = datum {
            mit_datum(&f, &d.to_string());
        }
        for (s, d) in [
            ("S1", "2026-11-01"),
            ("S2", "2026-11-04"),
            ("S3", "2026-11-12"),
        ] {
            f.versuch(s, a, d, "richtig", None);
        }
        if schwach {
            // A mock exam after the last attempt: the topic stays open, no later day closes it.
            let themen = [f.thema.to_string()];
            f.probe("Probe", &themen, &[], 2.0, None, None, false, "2026-11-12");
        }
        let l = f.lage("2026-11-12");
        assert_eq!(!l.schwaechen.is_empty(), schwach, "{:?}", l.schwaechen);
        let t = (0..400)
            .map(|n| tag("2026-11-12").checked_add_days(Days::new(n)).unwrap())
            .find(|t| {
                f.lage(&t.to_string())
                    .uebungen
                    .iter()
                    .any(|u| u.lektion == a && u.dran)
            })
            .unwrap();
        (t - tag("2026-11-12")).num_days()
    };
    let stand = fsrs::Stand::neu(tag("2026-11-01"), 3)
        .weiter(tag("2026-11-04"), 3)
        .weiter(tag("2026-11-12"), 3);
    let tage = |ziel: f64| (stand.faellig_am(ziel) - tag("2026-11-12")).num_days();
    let (normal, nah, schwach) = (tage(0.90), tage(0.92), tage(0.95));
    assert!(normal > nah && nah > schwach, "{normal} {nah} {schwach}");
    assert_eq!(lauf(None, false), normal);
    // From 21 days before the exam on the target is 0.92: an exam five days after that due
    // day is 21 days away there. Once the exam is over, 0.90 holds again.
    let nach = |tage: i64| {
        tag("2026-11-12")
            .checked_add_days(Days::new(tage.unsigned_abs()))
            .unwrap()
    };
    assert_eq!(lauf(Some(nach(nah + 5)), false), nah);
    assert_eq!(lauf(Some(nach(3)), false), normal);
    assert_eq!(lauf(None, true), schwach);
    // The higher target wins.
    assert_eq!(lauf(Some(nach(schwach + 5)), true), schwach);
}

#[test]
fn the_importance_of_its_topic_sets_how_soon_a_task_comes_back() {
    use crate::stufen::{self, Wer, Wichtigkeit};
    let lauf = |w: Option<Wichtigkeit>| {
        let f = fix();
        f.knoten("Dur", f.thema);
        let a = f.aufgabe("Griff", f.thema);
        for (s, d) in [
            ("S1", "2026-11-01"),
            ("S2", "2026-11-04"),
            ("S3", "2026-11-12"),
        ] {
            f.versuch(s, a, d, "richtig", None);
        }
        if let Some(w) = w {
            stufen::setzen(
                &f.v,
                um("2026-11-12"),
                &f.thema.to_string(),
                Some(w),
                Wer::Nutzer,
            )
            .unwrap();
        }
        (1..400)
            .map(|n| tag("2026-11-12").checked_add_days(Days::new(n)).unwrap())
            .find(|t| {
                f.lage(&t.to_string())
                    .uebungen
                    .iter()
                    .any(|u| u.lektion == a && u.dran)
            })
            .map(|t| (t - tag("2026-11-12")).num_days())
            .unwrap()
    };
    let stand = fsrs::Stand::neu(tag("2026-11-01"), 3)
        .weiter(tag("2026-11-04"), 3)
        .weiter(tag("2026-11-12"), 3);
    let tage = |ziel: f64| (stand.faellig_am(ziel) - tag("2026-11-12")).num_days();
    // Without a choice a field proposes "behalten".
    assert_eq!(lauf(None), tage(0.90));
    assert_eq!(lauf(Some(Wichtigkeit::NichtVergessen)), tage(0.80));
    assert_eq!(lauf(Some(Wichtigkeit::Muss)), tage(0.90));
    assert!(tage(0.80) > tage(0.90));
}

#[test]
fn a_task_that_went_badly_comes_before_new_ones_without_any_weakness_left() {
    let f = fix();
    f.knoten("Dur", f.thema);
    let k = f.knoten("Moll", f.thema);
    for d in ["2026-10-20", "2026-10-22", "2026-10-24", "2026-10-26"] {
        f.karte(k, 4, d);
    }
    let neu = f.aufgabe("A neu", f.thema);
    let schlecht = f.aufgabe("Z schlecht", f.thema);
    f.versuch("S1", schlecht, "2026-10-27", "falsch", None);
    let l = f.lage("2026-10-28");
    assert!(l.schwaechen.is_empty(), "{:?}", l.schwaechen);
    assert_eq!(l.uebungen[0].lektion, schlecht);
    assert!(l.uebungen[0].vorn);
    assert_eq!(l.uebungen[1].lektion, neu);
    assert_eq!(lektion_von(&l.naechstes[0].ziel), Some(schlecht));
}

#[test]
fn one_subject_shows_only_its_own() {
    let f = fix();
    f.knoten("Dur", f.thema);
    let a = f.aufgabe("Griff", f.thema);
    f.versuch("S1", a, "2026-11-01", "falsch", Some("einheit"));
    f.versuch("S2", a, "2026-11-02", "falsch", Some("einheit"));
    let fach = f.fach.to_string();
    let l = lage(&f.v, um("2026-11-03"), Some(&fach)).unwrap();
    assert_eq!(l.schwaechen.len(), 1);
    assert_eq!(l.uebungen.len(), 1);
    assert_eq!(l.muster.len(), 1);
    assert!(
        l.muster[0].text.contains("Prüfe am Ende E"),
        "{:?}",
        l.muster
    );
    let andere = Id::new().to_string();
    let l = lage(&f.v, um("2026-11-03"), Some(&andere)).unwrap();
    assert_eq!(l, SteuerLage::default());
}

#[test]
fn a_single_error_is_no_pattern() {
    let f = fix();
    let a = f.aufgabe("Griff", f.thema);
    f.versuch("S1", a, "2026-11-01", "falsch", Some("lesen"));
    assert!(f.lage("2026-11-02").muster.is_empty());
    f.versuch("S2", a, "2026-11-02", "falsch", Some("lesen"));
    let m = f.lage("2026-11-03").muster;
    assert_eq!(m[0].hakt, Hakt::Fluechtigkeit);
    // Long ago it no longer is one.
    assert!(f.lage("2027-02-01").muster.is_empty());
}

#[test]
fn one_error_of_a_part_with_several_topics_is_one_error() {
    let f = fix();
    let zweites = f.thema_neu("Zweites");
    let drittes = f.thema_neu("Drittes");
    f.probe(
        "P",
        &[
            f.thema.to_string(),
            zweites.to_string(),
            drittes.to_string(),
        ],
        &[],
        2.0,
        Some("modell"),
        None,
        false,
        "2026-11-01",
    );
    let l = f.lage("2026-11-02");
    assert_eq!(l.schwaechen.len(), 3);
    assert!(l.muster.is_empty(), "{:?}", l.muster);
}

#[test]
fn nothing_is_written() {
    let f = fix();
    let a = f.aufgabe("Griff", f.thema);
    f.versuch("S1", a, "2026-11-01", "falsch", None);
    let vorher = log::read_all(&f.v.path("sitzungen")).unwrap().events.len();
    f.lage("2026-11-02");
    schwache_themen(&f.v, tag("2026-11-02")).unwrap();
    let nachher = log::read_all(&f.v.path("sitzungen")).unwrap().events.len();
    assert_eq!(vorher, nachher);
}

fn jetzt_von(f: &Fix, tag: &str) -> Option<JetztSchritt> {
    jetzt(&f.v, um(tag), &f.fach.to_string()).unwrap().jetzt
}

fn blatt(f: &Fix, abgabe: &str) -> String {
    crate::blatt::blatt_schreiben(
        &f.v,
        &crate::blatt::BlattEingabe {
            fach: f.fach.to_string(),
            titel: Some("Blatt 1".into()),
            abgabe: Some(abgabe.into()),
            teilaufgaben: Some(vec![crate::blatt::TeilEingabe {
                nr: "1".into(),
                ..Default::default()
            }]),
            ..Default::default()
        },
    )
    .unwrap()
}

#[test]
fn the_button_keeps_its_order() {
    let f = fix();
    // Only the path is left.
    let lernpfad = f.lektion("Pfad", f.thema, "", "");
    let j = jetzt_von(&f, "2026-11-02").unwrap();
    assert!(matches!(j.ziel, SteuerZiel::Thema { .. }), "{j:?}");
    assert_eq!(j.grund, "Noch nicht begonnen.");
    let _ = lernpfad;

    // A task that went badly before comes before the path once it may come again.
    let a = f.aufgabe("Griff", f.thema);
    f.versuch("S1", a, "2026-11-01", "richtig", None);
    let j = jetzt_von(&f, "2026-11-20").unwrap();
    assert_eq!(lektion_von(&j.ziel), Some(a), "{j:?}");
    assert_eq!(j.grund, "Wieder dran, damit es hält.");

    // A sheet due within three days goes before that task, not earlier.
    blatt(&f, "2026-11-23");
    assert_eq!(
        lektion_von(&jetzt_von(&f, "2026-11-19").unwrap().ziel),
        Some(a)
    );
    let j = jetzt_von(&f, "2026-11-20").unwrap();
    assert!(matches!(j.ziel, SteuerZiel::Blatt { .. }), "{j:?}");
    assert_eq!(j.grund, "Abgabe in 3 Tagen, 1 offen.");

    // What a mock exam left open goes before everything.
    f.probe(
        "Probe",
        &[f.thema.to_string()],
        &[],
        2.0,
        Some("modell"),
        None,
        false,
        "2026-11-19",
    );
    let j = jetzt_von(&f, "2026-11-20").unwrap();
    assert!(j.grund.contains("Probeprüfung „Probe“"), "{j:?}");
}

#[test]
fn a_mock_exam_comes_last_and_only_in_the_four_weeks_before_the_date() {
    let f = fix();
    let d = f.pfad.join("fach.md");
    let text = std::fs::read_to_string(&d).unwrap();
    std::fs::write(
        &d,
        text.replacen(
            "---
",
            "---
datum: 2026-12-20
",
            1,
        ),
    )
    .unwrap();
    let k = f.knoten("Griff", f.thema);
    let text = std::fs::read_to_string(f.v.path("knoten").join(format!("{k}-k.md"))).unwrap();
    std::fs::write(
        f.v.path("knoten").join(format!("{k}-k.md")),
        text.replace("art: formel", "art: methode"),
    )
    .unwrap();
    crate::fortschritt::melde_stufe(&f.v, &k.to_string(), crate::fortschritt::Stufe::A, "t")
        .unwrap();
    let p = f.pruefung("Klausur", &[], &[], false);

    assert_eq!(jetzt_von(&f, "2026-11-21"), None, "more than four weeks");
    let j = jetzt_von(&f, "2026-11-22").unwrap();
    assert!(
        matches!(j.ziel, SteuerZiel::Probe { pruefung, .. } if pruefung == p),
        "{j:?}"
    );
    assert_eq!(j.grund, "Noch 28 Tage bis zur Prüfung.");

    f.probe_zu(p, 9.0, None, None, "2026-11-22");
    assert_eq!(jetzt_von(&f, "2026-11-23"), None, "it has done its work");
}

#[test]
fn without_anything_the_button_says_nothing() {
    let f = fix();
    let leer = {
        let o = objekte::create(&f.v, Typ::Fach, "Leer", None).unwrap();
        o.id().unwrap()
    };
    assert_eq!(
        jetzt(&f.v, um("2026-11-02"), &leer.to_string()).unwrap(),
        FachJetzt::default()
    );
}

#[test]
fn the_mixed_start_lets_topics_take_turns_and_skips_what_waits() {
    let f = fix();
    let zweites = f.thema_neu("Zweites");
    let a1 = f.aufgabe("A1", f.thema);
    let a2 = f.aufgabe("A2", f.thema);
    let b1 = f.aufgabe("B1", zweites);
    let w = f.aufgabe("Wartet", zweites);
    f.versuch("S1", w, "2026-11-01", "richtig", None);
    let g = jetzt(&f.v, um("2026-11-02"), &f.fach.to_string())
        .unwrap()
        .gemischt;
    let ids: Vec<Option<Id>> = g.iter().map(lektion_von).collect();
    assert_eq!(ids, [Some(a1), Some(b1), Some(a2)]);
}

// The chain (0.8.5, K4): formula, start, variant; formula sheet; the wave of #586; old tasks.

fn muss(f: &Fix, thema: Id) {
    use crate::stufen::{self, Wer, Wichtigkeit};
    stufen::setzen(
        &f.v,
        um("2026-11-01"),
        &thema.to_string(),
        Some(Wichtigkeit::Muss),
        Wer::Nutzer,
    )
    .unwrap();
}

fn formel(f: &Fix, thema: Id) -> String {
    let neu = karten::NeueKarte {
        art: "formel".into(),
        thema: thema.to_string(),
        frage: "Linsengleichung".into(),
        loesung: Some("$\\frac{1}{f} = \\frac{1}{g} + \\frac{1}{b}$".into()),
        ..Default::default()
    };
    karten::anlegen(&f.v, &neu, None).unwrap().to_string()
}

fn variante(f: &Fix, thema: Id, bezug: &str, niveau: u8) -> String {
    let neu = karten::NeueKarte {
        art: "variante".into(),
        thema: thema.to_string(),
        frage: format!("Variante auf Niveau {niveau}"),
        ansatz: Some("Linsengleichung umstellen".into()),
        bezug: Some(bezug.into()),
        aenderung: Some(karten::Aenderung::Getauscht),
        niveau: Some(niveau),
        ..Default::default()
    };
    karten::anlegen(&f.v, &neu, None).unwrap().to_string()
}

fn kette_am(f: &Fix, thema: Id, tag: &str) -> KartenKette {
    kette(&f.v, um(tag), thema).unwrap()
}

/// `F`, `A` or `V<niveau>` per step.
fn folge(k: &KartenKette) -> Vec<String> {
    k.schritte
        .iter()
        .map(|s| match s {
            KettenSchritt::Formel { .. } => "F".to_string(),
            KettenSchritt::Ansatz { .. } => "A".to_string(),
            KettenSchritt::Variante { variante, .. } => format!("V{}", variante.niveau),
        })
        .collect()
}

fn mit_hilfsmitteln(f: &Fix, modus: &str) {
    let d = f.pfad.join("fach.md");
    let text = std::fs::read_to_string(&d).unwrap();
    std::fs::write(
        &d,
        text.replacen(
            "---\n",
            &format!("---\nformelsammlung: {{modus: {modus}, text: A4}}\n"),
            1,
        ),
    )
    .unwrap();
}

/// Test point 4: a round on a topic "muss" brings a formula card, then "Wie fängst du an?" to an
/// old task, then a variant of it.
#[test]
fn the_chain_brings_a_formula_then_the_start_of_an_old_task_then_a_variant() {
    let f = fix();
    muss(&f, f.thema);
    let aufgabe = f.aufgabe("Linse", f.thema);
    // A valid task lesson, so the chain can show its text.
    let datei = objekte::find(&f.v, aufgabe).unwrap().unwrap().path;
    let mut inhalt = std::fs::read_to_string(&datei).unwrap();
    inhalt.push_str("\n:::loesung\nSo.\n:::\n");
    std::fs::write(&datei, inhalt).unwrap();
    f.versuch("S1", aufgabe, "2026-11-01", "richtig", None);
    let fo = formel(&f, f.thema);
    let v = variante(&f, f.thema, &aufgabe.to_string(), 2);
    // A topic beside it with its own cards stays out of this chain.
    let anderes = f.thema_neu("Anderes");
    formel(&f, anderes);

    let k = kette_am(&f, f.thema, "2026-11-10");
    assert_eq!(folge(&k), ["F", "A", "V2"]);
    assert_eq!(k.titel, "Akkorde");
    let KettenSchritt::Formel { karte } = &k.schritte[0] else {
        panic!()
    };
    assert_eq!(karte.id, fo);
    let KettenSchritt::Ansatz { aufgabe: a } = &k.schritte[1] else {
        panic!()
    };
    assert_eq!(
        (a.aufgabe.as_str(), a.titel.as_str(), a.thema, a.ganz),
        (aufgabe.to_string().as_str(), "Linse", f.thema, true)
    );
    // The task itself, so he can say how he starts (PR #870, finding 2).
    assert_eq!(a.text.as_deref(), Some("Was?"));
    let KettenSchritt::Variante {
        variante: kv,
        leichter,
    } = &k.schritte[2]
    else {
        panic!()
    };
    assert_eq!(
        (kv.id.as_str(), kv.bezug.as_str()),
        (v.as_str(), a.aufgabe.as_str())
    );
    assert_eq!(kv.aenderung, "getauscht");
    assert!(!leichter);
    let offen = KartenKettenStand {
        formel: KettenGlied::Offen,
        ansatz: KettenGlied::Offen,
        variante: KettenGlied::Offen,
    };
    assert_eq!(k.stand, offen);

    // Formulas come mixed in, not all before the start: the second and third after it.
    formel(&f, f.thema);
    formel(&f, f.thema);
    formel(&f, f.thema);
    assert_eq!(
        folge(&kette_am(&f, f.thema, "2026-11-10")),
        ["F", "A", "F", "F", "V2"]
    );
}

#[test]
fn what_was_answered_waits_and_its_sign_is_filled() {
    let f = fix();
    muss(&f, f.thema);
    let aufgabe = f.aufgabe("Linse", f.thema);
    f.versuch("S1", aufgabe, "2026-11-10", "richtig", None);
    let fo = formel(&f, f.thema);
    let v = variante(&f, f.thema, &aufgabe.to_string(), 2);
    // The task was done today: the same task only comes back after a while.
    assert_eq!(folge(&kette_am(&f, f.thema, "2026-11-10")), ["F", "V2"]);

    let jetzt = um("2026-11-10");
    assert_eq!(
        kette_bewerten(&f.v, jetzt, &fo, "allein", Some("R")).unwrap(),
        3
    );
    assert_eq!(
        kette_bewerten(&f.v, jetzt, &v, "nachfrage", None).unwrap(),
        2
    );
    let zeilen = log::read_all(&f.v.path("reviews")).unwrap().events;
    let z: Vec<(String, u64, String, u64)> = zeilen
        .iter()
        .map(|e| {
            (
                e["karte"].as_str().unwrap().to_string(),
                e["note"].as_u64().unwrap(),
                e["quelle"].as_str().unwrap().to_string(),
                e["hinweise"].as_u64().unwrap(),
            )
        })
        .collect();
    assert_eq!(
        z,
        [
            (fo.clone(), 3, "kette".to_string(), 0),
            (v.clone(), 2, "kette".to_string(), 1)
        ]
    );
    assert_eq!(zeilen[0]["sitzung"], "R");

    let k = kette_am(&f, f.thema, "2026-11-10");
    assert!(k.schritte.is_empty(), "{:?}", folge(&k));
    let fertig = KartenKettenStand {
        formel: KettenGlied::Geschafft,
        ansatz: KettenGlied::Geschafft,
        variante: KettenGlied::Geschafft,
    };
    assert_eq!(k.stand, fertig);

    // Only a formula card or a variant, only the three verdicts of the council.
    let a = aufgabe.to_string();
    for (karte, urteil) in [
        (fo.as_str(), "gut"),
        (a.as_str(), "allein"),
        ("v-x-y", "allein"),
    ] {
        assert!(kette_bewerten(&f.v, jetzt, karte, urteil, None).is_err());
    }
    assert_eq!(log::read_all(&f.v.path("reviews")).unwrap().events.len(), 2);
}

/// Test point 5: with a formula sheet allowed at the subject the formula cards fall away.
#[test]
fn with_a_formula_sheet_the_formulas_fall_away() {
    for (modus, formeln) in [
        (None, true),
        (Some("keine"), true),
        (Some("unklar"), true),
        (Some("gestellt"), false),
        (Some("eigene"), false),
    ] {
        let f = fix();
        muss(&f, f.thema);
        if let Some(m) = modus {
            mit_hilfsmitteln(&f, m);
        }
        formel(&f, f.thema);
        let aufgabe = f.aufgabe("Linse", f.thema);
        variante(&f, f.thema, &aufgabe.to_string(), 2);
        let k = kette_am(&f, f.thema, "2026-11-10");
        assert_eq!(folge(&k).contains(&"F".to_string()), formeln, "{modus:?}");
        let glied = if formeln {
            KettenGlied::Offen
        } else {
            KettenGlied::Entfaellt
        };
        assert_eq!(k.stand.formel, glied, "{modus:?}");
        // A task nobody did is no old task yet: nothing to ask the start of.
        assert_eq!(k.stand.ansatz, KettenGlied::Entfaellt);
    }
}

/// Test point 7 (#586): after a hard variant comes an easier one of the same topic first, then
/// beyond the old level.
#[test]
fn after_a_hard_variant_the_next_round_brings_an_easier_one() {
    let f = fix();
    muss(&f, f.thema);
    let aufgabe = f.aufgabe("Linse", f.thema).to_string();
    let leicht = variante(&f, f.thema, &aufgabe, 1);
    let mittel = variante(&f, f.thema, &aufgabe, 2);
    let schwer = variante(&f, f.thema, &aufgabe, 3);
    let variante_von = |tag: &str| -> (String, bool) {
        let k = kette_am(&f, f.thema, tag);
        match k.schritte.last() {
            Some(KettenSchritt::Variante { variante, leichter }) => {
                (variante.id.clone(), *leichter)
            }
            s => panic!("{s:?}"),
        }
    };
    // First like the task.
    assert_eq!(variante_von("2026-11-10"), (mittel.clone(), false));
    kette_bewerten(&f.v, um("2026-11-10"), &mittel, "korrigiert", None).unwrap();
    // Hard: the easier one first, although the hard one is due again at once.
    assert_eq!(variante_von("2026-11-11"), (leicht.clone(), true));
    kette_bewerten(&f.v, um("2026-11-11"), &leicht, "allein", None).unwrap();
    // That went well: beyond the old level.
    assert_eq!(variante_von("2026-11-12"), (schwer.clone(), false));

    // A bad variant never comes again, the nearest level takes its place.
    let g = fix();
    muss(&g, g.thema);
    let aufgabe = g.aufgabe("Linse", g.thema).to_string();
    let mittel = variante(&g, g.thema, &aufgabe, 2);
    let schwer = variante(&g, g.thema, &aufgabe, 3);
    karten::karte_schlecht(&g.v, &mittel, None, None, um("2026-11-10")).unwrap();
    let k = kette_am(&g, g.thema, "2026-11-10");
    assert_eq!(folge(&k), ["V3"]);
    let KettenSchritt::Variante { variante, .. } = &k.schritte[0] else {
        panic!()
    };
    assert_eq!(variante.id, schwer);
}

#[test]
fn the_chain_is_only_for_must_know_topics() {
    let f = fix();
    formel(&f, f.thema);
    let e = kette(&f.v, um("2026-11-10"), f.thema).unwrap_err();
    assert!(e.to_string().contains("muss ich wirklich können"), "{e}");
    let e = kette(&f.v, um("2026-11-10"), Id::new()).unwrap_err();
    assert!(e.to_string().contains("Thema"), "{e}");
}

/// A part of a sheet without a lesson is an old task too, named as a variant names it.
#[test]
fn a_part_of_a_sheet_is_an_old_task_of_its_topic() {
    let f = fix();
    muss(&f, f.thema);
    let blatt = crate::blatt::blatt_schreiben(
        &f.v,
        &crate::blatt::BlattEingabe {
            fach: f.fach.to_string(),
            titel: Some("Blatt 3".into()),
            teilaufgaben: Some(vec![crate::blatt::TeilEingabe {
                nr: "2a".into(),
                themen: Some(vec![f.thema.to_string()]),
                ..Default::default()
            }]),
            ..Default::default()
        },
    )
    .unwrap();
    let stand = |s, tag| crate::blatt::stand_setzen(&f.v, &blatt, "2a", s, um(tag)).unwrap();
    stand(crate::blatt::TeilStand::Hilfe, "2026-11-01");
    let k = kette_am(&f, f.thema, "2026-11-10");
    let KettenSchritt::Ansatz { aufgabe } = &k.schritte[0] else {
        panic!("{:?}", folge(&k))
    };
    assert_eq!(aufgabe.aufgabe, format!("{blatt}#2a"));
    assert_eq!(aufgabe.titel, "Blatt 3, Teilaufgabe 2a");
    // Done alone today: it waits.
    stand(crate::blatt::TeilStand::Allein, "2026-11-10");
    assert_eq!(
        kette_am(&f, f.thema, "2026-11-10").stand.ansatz,
        KettenGlied::Geschafft
    );
}

/// "Übungen wiederholen": a due topic brings back one old task, the topics take turns, and only
/// "muss" is worked through.
#[test]
fn old_tasks_come_back_one_per_due_topic() {
    let f = fix();
    let zweites = f.thema_neu("Zweites");
    muss(&f, f.thema);
    let a = f.aufgabe("Linse", f.thema);
    let a2 = f.aufgabe("Linse zwei", f.thema);
    let b = f.aufgabe("Spiegel", zweites);
    // Never done: no old task.
    f.aufgabe("Prisma", zweites);
    f.versuch("S1", a, "2026-10-31", "richtig", None);
    f.versuch("S2", a2, "2026-11-01", "richtig", None);
    f.versuch("S3", b, "2026-11-01", "falsch", None);
    // Done today: nothing is due yet.
    assert!(aufgaben_wiederholen(&f.v, um("2026-11-01"), None)
        .unwrap()
        .is_empty());

    let w = aufgaben_wiederholen(&f.v, um("2026-11-20"), None).unwrap();
    let paare: Vec<(&str, bool)> = w.iter().map(|x| (x.titel.as_str(), x.ganz)).collect();
    // The topic that went worse has faded more: it comes first. One task per topic, the one
    // unseen longest, and "behalten" only says the start.
    assert_eq!(paare, [("Spiegel", false), ("Linse", true)]);
    let fach = f.fach.to_string();
    assert_eq!(
        aufgaben_wiederholen(&f.v, um("2026-11-20"), Some(&fach))
            .unwrap()
            .len(),
        2
    );
    let fremd = Id::new().to_string();
    assert!(aufgaben_wiederholen(&f.v, um("2026-11-20"), Some(&fremd))
        .unwrap()
        .is_empty());
}

/// A start said in the chain: `wb_ansatz` with `aufgabe`, on the board of the chain, no plan.
fn ansatz_in_kette(f: &Fix, aufgabe: &str, urteil: &str, hilfe: u64, tag: &str) {
    let brett = crate::bretter::anlegen(&f.v, "Kette", None, None, None)
        .unwrap()
        .id;
    let e = json!({"art": "wb_ansatz", "brett": brett, "aufgabe": aufgabe, "urteil": urteil,
        "hilfe": hilfe, "thema": f.thema.to_string()});
    crate::bretter::protokoll::schreibe(&f.v, e.as_object().unwrap().clone(), um(tag)).unwrap();
}

/// A start answered in the chain is an attempt at its old task: it waits afterwards, the sign
/// "Ansatz" is filled, and it comes back once FSRS says so.
#[test]
fn a_start_answered_in_the_chain_lets_its_task_wait() {
    let f = fix();
    muss(&f, f.thema);
    let aufgabe = f.aufgabe("Linse", f.thema);
    f.versuch("S1", aufgabe, "2026-11-01", "richtig", None);
    assert_eq!(folge(&kette_am(&f, f.thema, "2026-11-10")), ["A"]);

    ansatz_in_kette(&f, &aufgabe.to_string(), "allein", 0, "2026-11-10");
    let k = kette_am(&f, f.thema, "2026-11-11");
    assert!(k.schritte.is_empty(), "{:?}", folge(&k));
    assert_eq!(k.stand.ansatz, KettenGlied::Geschafft);
    // Not for ever: it fades and comes again.
    assert_eq!(folge(&kette_am(&f, f.thema, "2027-06-01")), ["A"]);

    // The same for a part of a sheet, named `<blatt>#<nr>`. Shown counts as Again, but it was
    // asked today, so it waits at least until tomorrow.
    let g = fix();
    muss(&g, g.thema);
    let blatt = crate::blatt::blatt_schreiben(
        &g.v,
        &crate::blatt::BlattEingabe {
            fach: g.fach.to_string(),
            titel: Some("Blatt 3".into()),
            teilaufgaben: Some(vec![crate::blatt::TeilEingabe {
                nr: "2a".into(),
                themen: Some(vec![g.thema.to_string()]),
                ..Default::default()
            }]),
            ..Default::default()
        },
    )
    .unwrap();
    crate::blatt::stand_setzen(
        &g.v,
        &blatt,
        "2a",
        crate::blatt::TeilStand::Allein,
        um("2026-10-01"),
    )
    .unwrap();
    assert_eq!(folge(&kette_am(&g, g.thema, "2026-11-10")), ["A"]);
    ansatz_in_kette(&g, &format!("{blatt}#2a"), "gezeigt", 4, "2026-11-10");
    assert_eq!(
        kette_am(&g, g.thema, "2026-11-10").stand.ansatz,
        KettenGlied::Geschafft
    );

    // A start without a plan needs the task, a plan needs its step.
    let brett = crate::bretter::anlegen(&f.v, "Kette", None, None, None)
        .unwrap()
        .id;
    for e in [
        json!({"art": "wb_ansatz", "brett": brett, "urteil": "allein", "hilfe": 0}),
        json!({"art": "wb_ansatz", "brett": brett, "plan": Id::new().to_string(), "urteil": "allein", "hilfe": 0}),
    ] {
        let fehler = crate::bretter::protokoll::schreibe(
            &f.v,
            e.as_object().unwrap().clone(),
            um("2026-11-10"),
        )
        .unwrap_err();
        assert!(fehler.to_string().contains("`aufgabe`"), "{fehler}");
    }
}

/// 0.8.5, A2: the tutor asks each step and judges it with `kette_bewerten`; the app reads what is
/// judged since the round began. „Weiß nicht“ is counted by the code, not by the tutor.
#[test]
fn the_tutor_asks_each_step_and_his_verdict_is_logged() {
    let f = fix();
    muss(&f, f.thema);
    let aid = f.aufgabe("Linse", f.thema);
    f.versuch("S1", aid, "2026-11-01", "richtig", None);
    let aufgabe = aid.to_string();
    let fo = formel(&f, f.thema);
    let va = variante(&f, f.thema, &aufgabe, 2);
    let brett = crate::bretter::anlegen(&f.v, "Kette", None, None, None)
        .unwrap()
        .id;
    let t = um("2026-11-10");
    let thema = f.thema.to_string();

    let frage = kette_auftrag(&f.v, t, f.thema, &fo, &brett, false).unwrap();
    assert!(
        frage.contains("`kette_bewerten`") && frage.contains(&fo),
        "{frage}"
    );
    assert!(frage.contains("nenn sie nicht"), "{frage}");
    let ansatz = kette_auftrag(&f.v, t, f.thema, &aufgabe, &brett, false).unwrap();
    assert!(ansatz.contains("Wie fängst du an?") && ansatz.contains(&brett));
    assert!(kette_auftrag(&f.v, t, f.thema, "gibt-es-nicht", &brett, false).is_err());
    assert!(kette_beurteilt(&f.v, &brett, t).unwrap().is_empty());

    kette_urteil(&f.v, t, &fo, "nachfrage", None, None, None).unwrap();
    // A start belongs on the board of the round: without it nothing is written.
    assert!(kette_urteil(&f.v, t, &aufgabe, "allein", None, Some(&thema), None).is_err());
    kette_urteil(
        &f.v,
        t,
        &aufgabe,
        "allein",
        Some(&brett),
        Some(&thema),
        Some("Linsengleichung nach b"),
    )
    .unwrap();
    assert!(kette_urteil(&f.v, t, &va, "gut", None, None, None).is_err());

    let mut b = kette_beurteilt(&f.v, &brett, t).unwrap();
    b.sort_by(|x, y| x.schritt.cmp(&y.schritt));
    let mut erwartet = vec![
        KettenBeurteilt {
            schritt: fo.clone(),
            satz: None,
        },
        KettenBeurteilt {
            schritt: aufgabe.clone(),
            satz: Some("Linsengleichung nach b".into()),
        },
    ];
    erwartet.sort_by(|x, y| x.schritt.cmp(&y.schritt));
    assert_eq!(b, erwartet);
    // Only since the round began.
    assert!(kette_beurteilt(&f.v, &brett, um("2026-11-11"))
        .unwrap()
        .is_empty());

    // „Weiß nicht“: the order tells him the answer, the code writes `korrigiert` (Again).
    let weiss = kette_auftrag(&f.v, t, f.thema, &va, &brett, true).unwrap();
    assert!(
        weiss.contains("weiß") && weiss.contains("ohne `kette_bewerten`"),
        "{weiss}"
    );
    assert!(kette_beurteilt(&f.v, &brett, t)
        .unwrap()
        .iter()
        .any(|x| x.schritt == va));
}

/// 0.8.5, A2: after the start is judged, its task waits and the chain would pick another task
/// and variant. The variant the app holds since the round began must still be asked.
#[test]
fn the_variant_of_the_round_is_still_asked_after_its_start_is_judged() {
    let f = fix();
    muss(&f, f.thema);
    let a = f.aufgabe("Linse", f.thema);
    let b = f.aufgabe("Spiegel", f.thema);
    f.versuch("S1", a, "2026-10-30", "richtig", None);
    f.versuch("S2", b, "2026-11-01", "richtig", None);
    let (a, b) = (a.to_string(), b.to_string());
    let va = variante(&f, f.thema, &a, 2);
    variante(&f, f.thema, &b, 2);
    let brett = crate::bretter::anlegen(&f.v, "Kette", None, None, None)
        .unwrap()
        .id;
    let t = um("2026-11-10");
    let thema = f.thema.to_string();
    let k = kette(&f.v, t, f.thema).unwrap();
    let ids: Vec<&str> = k
        .schritte
        .iter()
        .map(|s| match s {
            KettenSchritt::Ansatz { aufgabe } => aufgabe.aufgabe.as_str(),
            KettenSchritt::Variante { variante, .. } => variante.id.as_str(),
            KettenSchritt::Formel { karte } => karte.id.as_str(),
        })
        .collect();
    assert_eq!(ids, [a.as_str(), va.as_str()]);

    kette_urteil(&f.v, t, &a, "allein", Some(&brett), Some(&thema), None).unwrap();
    let frage = kette_auftrag(&f.v, t, f.thema, &va, &brett, false).unwrap();
    assert!(frage.contains("Variante auf Niveau 2"), "{frage}");
    // The start of the round can still be asked too, though it waits now.
    assert!(kette_auftrag(&f.v, t, f.thema, &a, &brett, false).is_ok());

    // An ID that is no card, variant or old task of the topic is not written as a start.
    let e = kette_urteil(
        &f.v,
        t,
        "vertippt",
        "allein",
        Some(&brett),
        Some(&thema),
        None,
    )
    .unwrap_err();
    assert!(e.to_string().contains("Schritt"), "{e}");
    assert!(!kette_beurteilt(&f.v, &brett, t)
        .unwrap()
        .iter()
        .any(|x| x.schritt == "vertippt"));
}

/// 0.8.20, T2 (Testpunkt 18): a paused subject disappears from overall `lage` (weaknesses,
/// next steps, practice tasks) and comes back once resumed; asking for it directly still works.
#[test]
fn paused_subject_is_excluded_from_overall_lage_until_resumed() {
    let f = fix();
    let aufgabe = f.aufgabe("Linse", f.thema);
    f.versuch("S1", aufgabe, "2026-11-01", "falsch", Some("modell"));

    let vorher = f.lage("2026-11-02");
    assert!(vorher.hat_belege);
    assert!(!vorher.schwaechen.is_empty());
    assert!(!vorher.naechstes.is_empty());
    assert!(!vorher.uebungen.is_empty());

    crate::pause::pausieren(&f.v, f.fach, tag("2026-11-02"), None).unwrap();

    let pausiert = f.lage("2026-11-02");
    assert!(!pausiert.hat_belege, "{pausiert:?}");
    assert!(pausiert.schwaechen.is_empty(), "{pausiert:?}");
    assert!(pausiert.naechstes.is_empty(), "{pausiert:?}");
    assert!(pausiert.uebungen.is_empty(), "{pausiert:?}");

    // Explicitly asking for the paused subject still returns its state.
    let fach_str = f.fach.to_string();
    let einzeln = lage(&f.v, um("2026-11-02"), Some(&fach_str)).unwrap();
    assert!(!einzeln.schwaechen.is_empty());
    assert!(!einzeln.uebungen.is_empty());

    // Resumed: back in overall `lage`.
    crate::pause::fortsetzen(&f.v, f.fach, tag("2026-11-03"), None).unwrap();
    let danach = f.lage("2026-11-03");
    assert!(!danach.schwaechen.is_empty());
    assert!(!danach.uebungen.is_empty());
}

/// 0.8.21, K3: a part of a sheet worked on the whiteboard comes back like an answered one
/// ("muss ich können"); with its subject on "zum Verstehen" it never does (test point 22).
#[test]
fn a_part_from_the_whiteboard_comes_back_unless_it_is_to_understand() {
    let f = fix();
    muss(&f, f.thema);
    let blatt = crate::blatt::blatt_schreiben(
        &f.v,
        &crate::blatt::BlattEingabe {
            fach: f.fach.to_string(),
            titel: Some("Blatt 3".into()),
            link: Some("blatt3.pdf".into()),
            teilaufgaben: Some(vec![crate::blatt::TeilEingabe {
                nr: "2a".into(),
                themen: Some(vec![f.thema.to_string()]),
                ..Default::default()
            }]),
            ..Default::default()
        },
    )
    .unwrap();
    f.logge(
        "sitzungen",
        json!({"art": "wb_plan", "brett": "b", "plan": "P", "ablauf": "uebung", "blatt": "Blatt3.pdf",
            "selbst": true, "schritte": [{"titel": "Aufgabe 2: Linse", "teile": ["a) Bild"]}],
            "t": "2026-11-01T10:00:00+01:00"}),
    );
    f.logge(
        "sitzungen",
        json!({"art": "wb_teilaufgabe", "brett": "b", "plan": "P", "schritt": 0, "teil": 0,
            "hilfe": 1, "t": "2026-11-01T10:30:00+01:00"}),
    );
    let ansatz = |k: &KartenKette| {
        k.schritte.iter().find_map(|s| match s {
            KettenSchritt::Ansatz { aufgabe } => Some(aufgabe.aufgabe.clone()),
            _ => None,
        })
    };
    let k = kette_am(&f, f.thema, "2026-11-10");
    assert_eq!(ansatz(&k), Some(format!("{blatt}#2a")), "{:?}", folge(&k));

    crate::bearbeiten::setze_uebung_zweck(
        &f.v,
        &f.fach.to_string(),
        Some(crate::fachformat::Zweck::Verstehen),
    )
    .unwrap();
    assert_eq!(ansatz(&kette_am(&f, f.thema, "2026-11-10")), None);
}

/// PA2: the table of a topic asks only for the topics with a gap of understanding; that set is
/// the one `lage` names, without its tasks and next steps.
#[test]
fn the_understanding_topics_are_those_of_the_lage() {
    fn aus_tabelle(f: &Fix, jetzt: DateTime<FixedOffset>) -> std::collections::BTreeSet<Id> {
        let g = Gehirn::laden(&f.v).unwrap();
        let gelesen = crate::gehirn::lernstand::Gelesen::laden(&f.v).unwrap();
        verstaendnis_themen(&f.v, jetzt, &g, &gelesen).unwrap()
    }
    let f = fix();
    let a = f.aufgabe("Griff", f.thema);
    let jetzt = um("2026-11-02");
    assert!(aus_tabelle(&f, jetzt).is_empty());

    f.versuch("S1", a, "2026-11-01", "falsch", Some("konzept"));
    let aus_lage = |j| -> std::collections::BTreeSet<Id> {
        lage(&f.v, j, None)
            .unwrap()
            .schwaechen
            .into_iter()
            .filter(|s| s.hakt == Hakt::Verstaendnis)
            .map(|s| s.thema)
            .collect()
    };
    let hier = aus_tabelle(&f, jetzt);
    assert_eq!(hier, std::iter::once(f.thema).collect());
    assert_eq!(hier, aus_lage(jetzt));

    // Next to university the field stands back, in both.
    let mut uni = objekte::create(&f.v, Typ::Fach, "E4", None).unwrap();
    uni.doc.set("datum", "2026-11-13");
    crate::frontmatter::write(&uni.path, &uni.doc).unwrap();
    assert!(aus_tabelle(&f, jetzt).is_empty());
    assert!(aus_lage(jetzt).is_empty());
}

/// PA2: the table of a topic on a vault of 150 lessons of 25 KB and 300 nodes. The vault is
/// written just now, and the read buffer does not trust a file younger than three seconds, so
/// this is the cold path: about 75 ms in release. With files a day old, as in a real vault, it
/// takes 27 ms on main before PA2 and 21.5 ms after it. The limit holds the cold path; debug
/// builds are slower and say nothing, so only release is held to it.
#[test]
fn the_table_of_a_topic_stays_fast_on_a_big_vault() {
    let f = fix();
    let fuellung = "Eine Zeile Text, damit die Lektion so groß ist wie eine echte.\n".repeat(400);
    for i in 0..150 {
        let l = f.lektion(&format!("L{i}"), f.thema, "", "1");
        let pfad = std::fs::read_dir(f.pfad.join("lektionen"))
            .unwrap()
            .map(|e| e.unwrap().path())
            .find(|p| p.to_string_lossy().contains(&l.to_string()))
            .unwrap();
        let mut text = std::fs::read_to_string(&pfad).unwrap();
        text.push_str(&fuellung);
        std::fs::write(pfad, text).unwrap();
    }
    for i in 0..300 {
        f.knoten(&format!("K{i}"), f.thema);
    }
    let jetzt = um("2026-11-02");
    let tabelle = || crate::gehirn::tabelle::tabelle(&f.v, jetzt, f.thema, None).unwrap();
    assert!(!tabelle().zeilen.is_empty());
    let n = 5;
    let t = std::time::Instant::now();
    for _ in 0..n {
        tabelle();
    }
    let je = t.elapsed() / n;
    eprintln!("PA2 tabelle: {je:?} je Aufruf");
    if !cfg!(debug_assertions) {
        assert!(je < std::time::Duration::from_millis(100), "{je:?}");
    }
}

#[test]
fn zurueckgehaltene_pdfs_stay_open_after_reset() {
    let f = fix();
    let pruefung = Id::new();
    let ordner = f.pfad.join("pruefungen");
    std::fs::create_dir_all(&ordner).unwrap();
    std::fs::write(
        ordner.join(format!("{pruefung}-p.md")),
        format!(
            "---\nid: {pruefung}\ntyp: pruefung\nschema: 1\ntitel: Klausur 2025\nfach: {}\n\
             art: pruefung\ndauer_min: 60\nunberuehrt: true\nlink: 'klausur-2025.pdf'\n\
             teilaufgaben:\n- nr: '1'\n  punkte: 10\n  link: 'teil-2025.pdf#page=2'\n  themen: []\n  lektionen: []\n---\n",
            f.fach,
        ),
    )
    .unwrap();

    // Before a mock exam is handed in, both PDFs are held back.
    let vorher = zurueckgehaltene_pdfs(&f.v).unwrap();
    assert!(vorher.contains("klausur-2025.pdf"));
    assert!(vorher.contains("teil-2025.pdf"));

    // Handing in the mock exam unlocks the exam and its PDFs.
    f.probe_zu(pruefung, 8.0, None, None, "2026-11-01");
    assert!(zurueckgehaltene_pdfs(&f.v).unwrap().is_empty());

    // Resetting the subject's learning state must not hide the handed-in exam's PDFs again.
    crate::zuruecksetzen::zuruecksetzen(
        &f.v,
        &crate::zuruecksetzen::Auswahl {
            fach: Some(f.fach),
            vor: None,
            verlauf: false,
        },
        um("2026-11-10"),
    )
    .unwrap();
    assert!(zurueckgehaltene_pdfs(&f.v).unwrap().is_empty());
    assert!(zurueckgehaltene_pruefungen(&f.v).unwrap().is_empty());
}

// Mixed card chain across confusable topics (0.8.38, FL9A / #2124).

fn knoten_mit(f: &Fix, titel: &str, thema: Id, art: &str, verwechselbar: &[Id]) -> Id {
    let id = Id::new();
    let verw = if verwechselbar.is_empty() {
        String::new()
    } else {
        let ids: Vec<String> = verwechselbar.iter().map(|x| format!("- {x}\n")).collect();
        format!("verwechselbar_mit:\n{}", ids.join(""))
    };
    let text = format!(
        "---\nid: {id}\ntyp: knoten\nschema: 1\ntitel: {titel}\nart: {art}\nfach: {}\nthemen:\n- {thema}\n{verw}---\n$x = y$\n",
        f.fach
    );
    std::fs::write(f.v.path("knoten").join(format!("{id}-k.md")), text).unwrap();
    id
}

#[test]
fn mixed_chain_selects_2_to_4_confusable_topics_and_interleaves_steps() {
    let f = fix();
    let t1 = f.thema;
    let t2 = f.thema_neu("Brechung");
    let t3 = f.thema_neu("Beugung");
    let t4 = f.thema_neu("Interferenz");
    let t5 = f.thema_neu("Polarisation");

    let k1 = knoten_mit(&f, "K1", t1, "formel", &[]);
    let k2 = knoten_mit(&f, "K2", t2, "formel", &[k1]);
    let k3 = knoten_mit(&f, "K3", t3, "formel", &[k2]);
    let k4 = knoten_mit(&f, "K4", t4, "formel", &[k3]);
    let _k5 = knoten_mit(&f, "K5", t5, "formel", &[k4]);

    // Blocked learning happened for all 5 topics, and each has multiple due steps.
    for (i, t) in [t1, t2, t3, t4, t5].into_iter().enumerate() {
        let a = f.aufgabe(&format!("Aufgabe {i}"), t);
        f.versuch(&format!("S{i}"), a, "2026-11-01", "richtig", None);
        formel(&f, t);
        variante(&f, t, &a.to_string(), 2);
    }

    let k = kette_gemischt(&f.v, um("2026-11-10"), f.fach).unwrap();
    assert!(k.gemischt);
    assert_eq!(k.themen.len(), 4, "capped at 4 topics: {:?}", k.themen);
    // Chapter names must not leak into the mixed chain title or card topic titles.
    for name in [
        "Akkorde",
        "Brechung",
        "Beugung",
        "Interferenz",
        "Polarisation",
    ] {
        assert!(
            !k.titel.contains(name),
            "title leaked topic {name}: {}",
            k.titel
        );
    }
    assert!(k.schritte.len() >= 8);
    let mut themen_folge = Vec::new();
    for s in &k.schritte {
        let th = s.thema().expect("every mixed step knows its real topic");
        assert!(k.themen.contains(&th));
        if let KettenSchritt::Formel { karte } = s {
            assert_eq!(karte.thema_titel, None, "card must hide chapter title");
        }
        themen_folge.push(th);
    }
    for pair in themen_folge.windows(2) {
        assert_ne!(
            pair[0], pair[1],
            "no two consecutive steps from same topic: {themen_folge:?}"
        );
    }
    // Deterministic order across repeated calls.
    let k_nochmal = kette_gemischt(&f.v, um("2026-11-10"), f.fach).unwrap();
    assert_eq!(k, k_nochmal);
}

#[test]
fn mixed_chain_also_connects_topics_via_shared_exam_family() {
    let f = fix();
    let t1 = f.thema;
    let t2 = f.thema_neu("Fadenpendel");
    let a1 = f.aufgabe("Feder", t1);
    let a2 = f.aufgabe("Pendel", t2);
    f.versuch("S1", a1, "2026-11-01", "richtig", None);
    f.versuch("S2", a2, "2026-11-01", "richtig", None);
    formel(&f, t1);
    formel(&f, t2);

    // No verwechselbar_mit, only a shared exam family "Schwingungen".
    let pruefung = Id::new();
    let ordner = f.pfad.join("pruefungen");
    std::fs::create_dir_all(&ordner).unwrap();
    std::fs::write(
        ordner.join(format!("{pruefung}-p.md")),
        format!(
            "---\nid: {pruefung}\ntyp: pruefung\nschema: 1\ntitel: Klausur 2025\nfach: {}\n\
             art: pruefung\ndauer_min: 60\nunberuehrt: false\nteilaufgaben:\n\
             - nr: '1'\n  punkte: 10\n  familie: Schwingungen\n  themen:\n  - {t1}\n\
             - nr: '2'\n  punkte: 10\n  familie: Schwingungen\n  themen:\n  - {t2}\n---\n",
            f.fach
        ),
    )
    .unwrap();

    let k = kette_gemischt(&f.v, um("2026-11-10"), f.fach).unwrap();
    assert!(k.gemischt);
    assert_eq!(k.themen.len(), 2);
    assert!(k.themen.contains(&t1) && k.themen.contains(&t2));
    let themen_folge: Vec<Id> = k.schritte.iter().filter_map(KettenSchritt::thema).collect();
    assert!(themen_folge.len() >= 4);
    for pair in themen_folge.windows(2) {
        assert_ne!(pair[0], pair[1], "{themen_folge:?}");
    }
}

#[test]
fn mixed_chain_ignores_held_back_exams_for_family_links() {
    let f = fix();
    let t1 = f.thema;
    let t2 = f.thema_neu("Fadenpendel");
    let a1 = f.aufgabe("Feder", t1);
    let a2 = f.aufgabe("Pendel", t2);
    f.versuch("S1", a1, "2026-11-01", "richtig", None);
    f.versuch("S2", a2, "2026-11-01", "richtig", None);
    formel(&f, t1);
    formel(&f, t2);

    // Only a held-back (`unberuehrt: true`) exam shares a family -> must not link topics.
    let pruefung = Id::new();
    let ordner = f.pfad.join("pruefungen");
    std::fs::create_dir_all(&ordner).unwrap();
    std::fs::write(
        ordner.join(format!("{pruefung}-p.md")),
        format!(
            "---\nid: {pruefung}\ntyp: pruefung\nschema: 1\ntitel: Klausur 2026\nfach: {}\n\
             art: pruefung\ndauer_min: 60\nunberuehrt: true\nteilaufgaben:\n\
             - nr: '1'\n  punkte: 10\n  familie: Schwingungen\n  themen:\n  - {t1}\n\
             - nr: '2'\n  punkte: 10\n  familie: Schwingungen\n  themen:\n  - {t2}\n---\n",
            f.fach
        ),
    )
    .unwrap();

    let k = kette_gemischt(&f.v, um("2026-11-10"), f.fach).unwrap();
    assert!(k.gemischt);
    assert!(
        k.themen.is_empty(),
        "held-back exam must not link topics: {:?}",
        k.themen
    );
    assert!(k.schritte.is_empty());
}

#[test]
fn mixed_chain_excludes_unlearned_topics_and_pure_term_cards() {
    let f = fix();
    let t_gelernt = f.thema;
    let t_neu = f.thema_neu("Unberuehrt");
    let t_begriff = f.thema_neu("Vokabeln");
    let t_zweit = f.thema_neu("Optik");

    let k_gel = knoten_mit(&f, "F1", t_gelernt, "formel", &[]);
    let _k_neu = knoten_mit(&f, "F2", t_neu, "formel", &[k_gel]);
    let k_beg = knoten_mit(&f, "Begriff1", t_begriff, "begriff", &[k_gel]);
    let _k_zw = knoten_mit(&f, "F3", t_zweit, "formel", &[k_gel]);

    // t_gelernt: blocked-learned with a task + formula.
    let a1 = f.aufgabe("Aufgabe 1", t_gelernt);
    f.versuch("S1", a1, "2026-11-01", "richtig", None);
    formel(&f, t_gelernt);

    // t_neu: untouched (never learned), only has a formula card.
    formel(&f, t_neu);

    // t_begriff: only has a pure term/word card, even if reviewed.
    f.karte(k_beg, 3, "2026-11-01");

    // t_zweit: untouched so far -> fewer than 2 eligible topics -> empty chain, no panic.
    let leer = kette_gemischt(&f.v, um("2026-11-10"), f.fach).unwrap();
    assert!(leer.gemischt);
    assert!(leer.schritte.is_empty(), "{:?}", leer.schritte);
    assert!(leer.themen.is_empty());

    // Now learn t_zweit and give it both a formula and a pure term card.
    let a2 = f.aufgabe("Aufgabe 2", t_zweit);
    f.versuch("S2", a2, "2026-11-01", "richtig", None);
    let beg_zweit = knoten_mit(&f, "Wortkarte", t_zweit, "begriff", &[]);
    formel(&f, t_zweit);

    let k = kette_gemischt(&f.v, um("2026-11-10"), f.fach).unwrap();
    assert!(k.gemischt);
    assert_eq!(k.themen.len(), 2);
    assert!(k.themen.contains(&t_gelernt) && k.themen.contains(&t_zweit));
    assert!(!k.themen.contains(&t_neu));
    assert!(!k.themen.contains(&t_begriff));
    // Pure term/word cards must never appear in the mixed chain.
    for s in &k.schritte {
        if let KettenSchritt::Formel { karte } = s {
            assert_eq!(karte.art, karten::KartenArt::Formel);
            assert_ne!(karte.id, beg_zweit.to_string());
            assert_ne!(karte.id, k_beg.to_string());
        }
    }
}

#[test]
fn mixed_chain_auftrag_hides_topic_name_and_asks_method_and_why() {
    let f = fix();
    let t1 = f.thema; // "Akkorde"
    let t2 = f.thema_neu("Spiegelformel");
    let k1 = knoten_mit(&f, "K1", t1, "formel", &[]);
    let _k2 = knoten_mit(&f, "K2", t2, "formel", &[k1]);

    let a1 = f.aufgabe("Akkorde: Klausur 2024", t1);
    let a2 = f.aufgabe("Spiegelformel: Klausur 2025", t2);
    f.versuch("S1", a1, "2026-11-01", "richtig", None);
    f.versuch("S2", a2, "2026-11-01", "richtig", None);
    let fo1 = formel(&f, t1);
    let va2 = variante(&f, t2, &a2.to_string(), 2);
    let brett = crate::bretter::anlegen(&f.v, "Gemischt", None, None, None)
        .unwrap()
        .id;
    let t = um("2026-11-10");

    // Mixed chain steps strip `"{thema_titel}: "` from old task titles too.
    let k = kette_gemischt(&f.v, t, f.fach).unwrap();
    let ansatz_titel: Vec<&str> = k
        .schritte
        .iter()
        .filter_map(|s| match s {
            KettenSchritt::Ansatz { aufgabe } => Some(aufgabe.titel.as_str()),
            _ => None,
        })
        .collect();
    assert!(ansatz_titel.contains(&"Klausur 2024"), "{ansatz_titel:?}");
    assert!(ansatz_titel.contains(&"Klausur 2025"), "{ansatz_titel:?}");
    for titel in &ansatz_titel {
        assert!(
            !titel.contains("Akkorde"),
            "leaked topic in step title: {titel}"
        );
        assert!(
            !titel.contains("Spiegelformel"),
            "leaked topic in step title: {titel}"
        );
    }

    for (thema, schritt, verdeckter_name) in [
        (t1, fo1.as_str(), "Akkorde"),
        (t1, &a1.to_string(), "Akkorde"),
        (t2, va2.as_str(), "Spiegelformel"),
    ] {
        let text = kette_auftrag_gemischt(&f.v, t, thema, schritt, &brett, false).unwrap();
        assert!(
            text.contains("Welche Methode und warum?"),
            "missing guiding question: {text}"
        );
        assert!(
            !text.contains(verdeckter_name),
            "topic name {verdeckter_name:?} leaked in mixed prompt: {text}"
        );
    }

    // weiss_nicht in mixed mode also hides the chapter name.
    let weiss = kette_auftrag_gemischt(&f.v, t, t2, &va2, &brett, true).unwrap();
    assert!(!weiss.contains("Spiegelformel"), "{weiss}");
    assert!(weiss.contains("ohne `kette_bewerten`"), "{weiss}");

    // Single-topic kette_auftrag remains unchanged and still shows the topic title.
    let einzeln = kette_auftrag(&f.v, t, t1, &fo1, &brett, false).unwrap();
    assert!(einzeln.contains("Akkorde"), "{einzeln}");
    assert!(!einzeln.contains("Welche Methode und warum?"), "{einzeln}");
}

#[test]
fn mixed_chain_verdict_and_evaluation_book_against_real_topic() {
    let f = fix();
    let t1 = f.thema;
    let t2 = f.thema_neu("Spiegel");
    muss(&f, t1);
    let k1 = knoten_mit(&f, "K1", t1, "formel", &[]);
    let _k2 = knoten_mit(&f, "K2", t2, "formel", &[k1]);

    let a1 = f.aufgabe("Aufgabe A", t1);
    let a2 = f.aufgabe("Aufgabe B", t2);
    f.versuch("S1", a1, "2026-11-01", "richtig", None);
    f.versuch("S2", a2, "2026-11-01", "richtig", None);
    let fo1 = formel(&f, t1);
    let va2 = variante(&f, t2, &a2.to_string(), 2);

    let brett = crate::bretter::anlegen(&f.v, "Gemischt", None, None, None)
        .unwrap()
        .id;
    let t = um("2026-11-10");

    let k = kette_gemischt(&f.v, t, f.fach).unwrap();
    assert!(k.gemischt);
    assert_eq!(k.themen.len(), 2);

    // Judge a formula card, an old-task start (with its real topic), and a variant.
    assert_eq!(kette_bewerten(&f.v, t, &fo1, "allein", None).unwrap(), 3);
    let t1_str = t1.to_string();
    kette_urteil(
        &f.v,
        t,
        &a1.to_string(),
        "allein",
        Some(&brett),
        Some(&t1_str),
        Some("Energieerhaltung ansetzen"),
    )
    .unwrap();
    kette_urteil(&f.v, t, &va2, "nachfrage", None, None, None).unwrap();

    let beurteilt = kette_beurteilt(&f.v, &brett, t).unwrap();
    let schritte: Vec<&str> = beurteilt.iter().map(|b| b.schritt.as_str()).collect();
    assert!(schritte.contains(&fo1.as_str()), "{schritte:?}");
    assert!(schritte.contains(&a1.to_string().as_str()), "{schritte:?}");
    assert!(schritte.contains(&va2.as_str()), "{schritte:?}");

    // Existing single-topic kette remains backwards-compatible.
    let einzeln = kette(&f.v, t, t1).unwrap();
    assert!(!einzeln.gemischt);
    assert!(einzeln.themen.is_empty());
}

// Exam mix: flags and optional start topic (0.8.38, FL9K / #2124).

#[test]
fn pruefungsmix_sets_hint_flags_only_in_mixed_chain() {
    let f = fix();
    let t1 = f.thema;
    let t2 = f.thema_neu("Spiegel");
    muss(&f, t1);
    let k1 = knoten_mit(&f, "K1", t1, "formel", &[]);
    let _k2 = knoten_mit(&f, "K2", t2, "formel", &[k1]);
    for (i, t) in [t1, t2].into_iter().enumerate() {
        let a = f.aufgabe(&format!("Aufgabe {i}"), t);
        f.versuch(&format!("S{i}"), a, "2026-11-01", "richtig", None);
        formel(&f, t);
    }
    let t = um("2026-11-10");

    let mix = kette_pruefungsmix(&f.v, t, f.fach, None).unwrap();
    assert_eq!(mix.themen.len(), 2);
    assert!(mix.verberge_kapitelhinweis && mix.methodenfrage_vorweg);
    let json = serde_json::to_value(&mix).unwrap();
    assert_eq!(json["verberge_kapitelhinweis"], true);
    assert_eq!(json["methodenfrage_vorweg"], true);

    // Single-topic chain: both false and absent from the JSON, as before.
    let einzeln = kette(&f.v, t, t1).unwrap();
    assert!(!einzeln.verberge_kapitelhinweis && !einzeln.methodenfrage_vorweg);
    let json = serde_json::to_value(&einzeln).unwrap();
    assert!(json.get("verberge_kapitelhinweis").is_none(), "{json}");
    assert!(json.get("methodenfrage_vorweg").is_none(), "{json}");
}

#[test]
fn pruefungsmix_starts_from_given_topic_and_falls_back_without_panic() {
    let f = fix();
    // Two separate confusable pairs: (t1, t2) and (t3, t4).
    let t1 = f.thema;
    let t2 = f.thema_neu("Brechung");
    let t3 = f.thema_neu("Beugung");
    let t4 = f.thema_neu("Interferenz");
    let t5 = f.thema_neu("Allein");
    let k1 = knoten_mit(&f, "K1", t1, "formel", &[]);
    let _k2 = knoten_mit(&f, "K2", t2, "formel", &[k1]);
    let k3 = knoten_mit(&f, "K3", t3, "formel", &[]);
    let _k4 = knoten_mit(&f, "K4", t4, "formel", &[k3]);
    let _k5 = knoten_mit(&f, "K5", t5, "formel", &[]);
    for (i, t) in [t1, t2, t3, t4, t5].into_iter().enumerate() {
        let a = f.aufgabe(&format!("Aufgabe {i}"), t);
        f.versuch(&format!("S{i}"), a, "2026-11-01", "richtig", None);
        formel(&f, t);
    }
    let t = um("2026-11-10");

    let von_t3 = kette_pruefungsmix(&f.v, t, f.fach, Some(t3)).unwrap();
    assert_eq!(von_t3.themen, vec![t3, t4]);
    let von_t4 = kette_pruefungsmix(&f.v, t, f.fach, Some(t4)).unwrap();
    assert_eq!(von_t4.themen, vec![t4, t3], "the start topic comes first");

    // A start topic without a confusable partner: empty mix, no panic.
    let leer = kette_pruefungsmix(&f.v, t, f.fach, Some(t5)).unwrap();
    assert!(leer.gemischt && leer.themen.is_empty() && leer.schritte.is_empty());

    // Without a start topic the old choice stays.
    assert_eq!(
        kette_pruefungsmix(&f.v, t, f.fach, None).unwrap(),
        kette_gemischt(&f.v, t, f.fach).unwrap()
    );
}

#[test]
fn pruefungsmix_includes_guiding_question_and_strips_variant_topic_prefix() {
    let f = fix();
    let t1 = f.thema; // "Akkorde"
    let t2 = f.thema_neu("Spiegelformel");
    muss(&f, t1);
    let k1 = knoten_mit(&f, "K1", t1, "formel", &[]);
    let _k2 = knoten_mit(&f, "K2", t2, "formel", &[k1]);
    let a1 = f.aufgabe("Akkorde: Klausur A", t1);
    let a2 = f.aufgabe("Spiegelformel: Klausur B", t2);
    f.versuch("S1", a1, "2026-11-01", "richtig", None);
    f.versuch("S2", a2, "2026-11-01", "richtig", None);
    formel(&f, t1);
    let v_id = karten::anlegen(
        &f.v,
        &karten::NeueKarte {
            art: "variante".into(),
            thema: t2.to_string(),
            frage: "Spiegelformel: Gegeben b und g, gesucht f.".into(),
            ansatz: Some("Umstellen".into()),
            loesung: Some("f = 20 cm".into()),
            bezug: Some(a2.to_string()),
            aenderung: Some(karten::Aenderung::Getauscht),
            niveau: Some(2),
        },
        None,
    )
    .unwrap()
    .to_string();
    let brett = crate::bretter::anlegen(&f.v, "Gemischt", None, None, None)
        .unwrap()
        .id;
    let t = um("2026-11-10");

    let mix = kette_pruefungsmix(&f.v, t, f.fach, None).unwrap();
    assert_eq!(mix.leitfrage.as_deref(), Some("Welche Methode und warum?"));
    let mix_json = serde_json::to_value(&mix).unwrap();
    assert_eq!(mix_json["leitfrage"], "Welche Methode und warum?");

    let variante_frage = mix
        .schritte
        .iter()
        .find_map(|s| match s {
            KettenSchritt::Variante { variante, .. } if variante.id == v_id => {
                Some(variante.frage.as_str())
            }
            _ => None,
        })
        .expect("variant step missing");
    assert_eq!(variante_frage, "Gegeben b und g, gesucht f.");
    assert!(!variante_frage.contains("Spiegelformel"));

    let auftrag = kette_auftrag_gemischt(&f.v, t, t2, &v_id, &brett, false).unwrap();
    assert!(auftrag.contains("Welche Methode und warum?"), "{auftrag}");
    assert!(!auftrag.contains("Spiegelformel"), "{auftrag}");

    // Empty mix and single-topic chain carry no leitfrage and omit it from JSON.
    let einzeln = kette(&f.v, t, t1).unwrap();
    assert_eq!(einzeln.leitfrage, None);
    let einzeln_json = serde_json::to_value(&einzeln).unwrap();
    assert!(einzeln_json.get("leitfrage").is_none(), "{einzeln_json}");

    let fach_leer = objekte::create(&f.v, Typ::Fach, "Leerfach", None)
        .unwrap()
        .id()
        .unwrap();
    let leer = kette_pruefungsmix(&f.v, t, fach_leer, None).unwrap();
    assert!(leer.schritte.is_empty());
    assert_eq!(leer.leitfrage, None);
}
