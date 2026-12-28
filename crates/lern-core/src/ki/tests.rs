use std::path::PathBuf;

use super::*;
use crate::ablauf::{Bewertung, Phase};
use crate::lektion::{Frage, Stufe};

struct Fake;

impl Bewerter for Fake {
    fn bewerte(&self, _frage: &Frage, eingabe: &str) -> Bewertung {
        if eingabe == "richtig" {
            Bewertung::Richtig
        } else {
            Bewertung::Falsch
        }
    }
}

type Test = Sitzung<Fake, Vec<Event>>;

fn beispiel(stufe: Stufe) -> Test {
    let pfad = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join(
        "../../docs/beispiel/vault/faecher/01M61H2CE45YKR6N0PCTWSMM3C-testfach-mechanik\
         /lektionen/01M61H2CRWABBTQCJQ6750P1X2-federpendel-beispiel.md",
    );
    let mut s = Sitzung::neu(
        &std::fs::read_to_string(pfad).unwrap(),
        stufe,
        0,
        "01M61J0000000000000000000A".parse().unwrap(),
        Fake,
        Vec::new(),
    )
    .unwrap();
    s.start().unwrap();
    s
}

fn vault() -> (tempfile::TempDir, Vault) {
    let dir = tempfile::tempdir().unwrap();
    let v = Vault::init(dir.path()).unwrap();
    v.set_device("pc").unwrap();
    (dir, v)
}

fn aufruf(modell: &str, ein: u64, aus: u64) -> Aufruf {
    Aufruf {
        zweck: "tutor".into(),
        modell: modell.into(),
        prompt_version: 1,
        verbrauch: Verbrauch {
            tokens_ein: ein,
            tokens_aus: aus,
            ..Verbrauch::default()
        },
        sitzung: None,
        verbindung: None,
    }
}

// Pieces of the example lesson that must never leak before they are open.
const ANTWORT_AUSDRUCK: &str = "sqrt(D/m)";
const ANTWORT_ZAHL: &str = "3.1416";
const LOESUNG_ANSATZ: &str = "Zweimal ableiten";
const HINWEIS_1: &str = "Leite $x(t)$ zweimal";
const HINWEIS_2: &str = "Vergleiche das mit";
const ERKLAERUNG_ANSATZ: &str = "Die Feder zieht mit";
const KERNAUSSAGE: &str = "hängt nicht von der Amplitude ab";

fn kein_leck(k: &str) {
    for geheim in [ANTWORT_AUSDRUCK, ANTWORT_ZAHL, "- [x]", "bereich", "8.9"] {
        assert!(!k.contains(geheim), "{geheim:?} im Kontext:\n{k}");
    }
}

#[test]
fn bundled_prompt_is_valid_and_short() {
    let p = standard_prompt();
    assert_eq!(p.version, 4);
    assert!(p.datei.is_none());
    assert!(p.text.contains("drei Sätze"));
    assert!(p.text.contains(WERKZEUG_HINWEIS));
    assert!(p.text.contains(WERKZEUG_APPLET));
    // The tool only offers a button; the prompt must not promise a release.
    assert!(p.text.contains("Knopf"));
    assert!(!p.text.contains("gibt die nächste Stufe"));
}

#[test]
fn vault_prompt_overrides_default_and_is_checked() {
    let (dir, v) = vault();
    assert_eq!(lade_prompt(&v, STANDARD_NAME).unwrap(), standard_prompt());
    let ordner = dir.path().join("prompts/tutor");
    std::fs::create_dir_all(&ordner).unwrap();
    std::fs::write(
        ordner.join("eigen.md"),
        "---\nid: 01M61H2CRWABBTQCJQ6750P1X2\ntyp: prompt\nschema: 1\ntitel: Eigen\nversion: 3\n---\nSei knapp.\n",
    )
    .unwrap();
    let p = lade_prompt(&v, "eigen").unwrap();
    assert_eq!((p.version, p.text.as_str()), (3, "Sei knapp."));

    std::fs::write(
        ordner.join("kaputt.md"),
        "---\nid: 01M61H2CRWABBTQCJQ6750P1X2\ntyp: prompt\nschema: 1\ntitel: K\n---\nText\n",
    )
    .unwrap();
    assert!(matches!(
        lade_prompt(&v, "kaputt"),
        Err(KiFehler::Prompt { .. })
    ));
    assert!(matches!(
        lade_prompt(&v, "../vault"),
        Err(KiFehler::PromptName(_))
    ));
}

#[test]
fn prices_per_model_with_cache_and_opus_fallback() {
    let v = Verbrauch {
        tokens_ein: 1_000_000,
        tokens_aus: 1_000_000,
        ..Verbrauch::default()
    };
    assert!((v.kosten_usd("claude-haiku-5-5") - 0.60).abs() < 1e-9);
    assert!((v.kosten_usd("claude-haiku-5-5-20261001") - 0.60).abs() < 1e-9);
    assert!((v.kosten_usd("claude-sonnet-5-5") - 12.0).abs() < 1e-9);
    assert!((v.kosten_usd("claude-opus-5-5") - 24.0).abs() < 1e-9);
    // an unknown model costs as much as the dearest one in the table (gpt-6-astra)
    assert!((v.kosten_usd("claude-neu-9") - 60.0).abs() < 1e-9);
    assert!((v.kosten_usd("claude-haiku-5-55") - 60.0).abs() < 1e-9);

    let cache = Verbrauch {
        tokens_cache_lesen: Some(1_000_000),
        tokens_cache_schreiben: Some(1_000_000),
        ..Verbrauch::default()
    };
    assert!((cache.kosten_usd("claude-sonnet-5-5") - (0.2 + 2.5)).abs() < 1e-9);
}

#[test]
fn gpt_models_have_their_own_prices_and_dated_variants_match() {
    let p = preis("gpt-6.1-sol-2026-11-01");
    assert_eq!(
        p,
        Preis {
            ein: 2.0,
            aus: 10.0
        }
    );
    assert_eq!(
        preis("gpt-6.2-astra"),
        Preis {
            ein: 8.0,
            aus: 40.0
        }
    );
    assert_eq!(
        preis("gpt-6.2-sol"),
        Preis {
            ein: 2.0,
            aus: 10.0
        }
    );
    assert_eq!(
        preis("gpt-6.2-sol-2026-11-18"),
        Preis {
            ein: 2.0,
            aus: 10.0
        }
    );
    assert_eq!(
        preis("gpt-6-astra"),
        Preis {
            ein: 10.0,
            aus: 50.0
        }
    );
    assert_eq!(preis("gpt-6.1-terra"), Preis { ein: 1.0, aus: 5.0 });
    assert_eq!(
        preis("gpt-6-luna"),
        Preis {
            ein: 0.10,
            aus: 0.50
        }
    );
}

#[test]
fn gemini_models_have_their_own_safe_prices_and_dated_variants_match() {
    assert_eq!(
        preis("gemini-4-argon"),
        Preis {
            ein: 4.0,
            aus: 20.0
        }
    );
    assert_eq!(
        preis("gemini-4-argon-2026-11-01"),
        Preis {
            ein: 4.0,
            aus: 20.0
        }
    );
    assert_eq!(
        preis("gemini-4-neon"),
        Preis {
            ein: 3.0,
            aus: 15.0
        }
    );
    assert_eq!(
        preis("gemini-4-neon-2026-11-18"),
        Preis {
            ein: 3.0,
            aus: 15.0
        }
    );
    assert_eq!(
        preis("gemini-4-carbon"),
        Preis {
            ein: 4.0,
            aus: 20.0
        }
    );
    assert_eq!(
        preis("gemini-3.8-flash"),
        Preis {
            ein: 1.50,
            aus: 7.50
        }
    );
    assert_eq!(
        preis("gemini-3.5-flash-lite"),
        Preis {
            ein: 0.30,
            aus: 2.50
        }
    );
    assert_eq!(
        preis("gemini-decision-1"),
        Preis {
            ein: 0.10,
            aus: 0.0
        }
    );
    assert_eq!(
        preis("gemini-decision-1-2026-12-01"),
        Preis {
            ein: 0.10,
            aus: 0.0
        }
    );
    assert_eq!(
        preis("gemini-helium"),
        Preis {
            ein: 1.50,
            aus: 7.50
        }
    );
    assert_eq!(
        preis("gemini-helium-2026-12-01"),
        Preis {
            ein: 1.50,
            aus: 7.50
        }
    );
}

#[test]
fn gemini_helium_pricing_cache_read_and_context_metadata() {
    assert_eq!(kontext_tokens("gemini-helium"), Some(1_000_000));
    assert_eq!(kontext_tokens("gemini-helium-2026-12-01"), Some(1_000_000));
    assert_eq!(kontext_tokens("unbekannt"), None);

    assert!((cache_lesen_preis("gemini-helium") - 0.075).abs() < 1e-12);
    assert!((cache_lesen_preis("gemini-helium-2026-12-01") - 0.075).abs() < 1e-12);
    // Other models keep the default 10 % of input price.
    assert!((cache_lesen_preis("gemini-4-argon") - 0.40).abs() < 1e-12);

    let v = Verbrauch {
        tokens_ein: 1_000_000,
        tokens_aus: 1_000_000,
        tokens_cache_lesen: Some(1_000_000),
        ..Verbrauch::default()
    };
    assert!((v.kosten_usd("gemini-helium") - (1.50 + 7.50 + 0.075)).abs() < 1e-9);
    assert!((v.kosten_usd("gemini-helium-2026-12-01") - (1.50 + 7.50 + 0.075)).abs() < 1e-9);
}

#[test]
fn expense_log_has_no_price_and_sums_over_devices() {
    let (dir, v) = vault();
    let mut a = aufruf("claude-haiku-5-5", 1000, 200);
    a.verbrauch.tokens_cache_lesen = Some(500);
    a.sitzung = Some("01M61J0000000000000000000A".parse().unwrap());
    let pfad = schreibe_ausgabe(&v, Id::new(), &a).unwrap();
    assert!(pfad.starts_with(dir.path().join("ausgaben")));
    let zeile = std::fs::read_to_string(&pfad).unwrap();
    let e: Value = serde_json::from_str(zeile.trim()).unwrap();
    assert_eq!(e["art"], "ki");
    assert_eq!(e["zweck"], "tutor");
    assert_eq!(e["tokens_cache_lesen"], 500);
    assert!(e.get("tokens_cache_schreiben").is_none());
    assert!(!zeile.contains("usd") && !zeile.contains("kosten"));

    // A second device and an unrelated event.
    log::append(
        &v.path("ausgaben"),
        "laptop",
        json!({"art": "ki", "zweck": "tutor", "modell": "claude-opus-5-5", "prompt_version": 1, "tokens_ein": 1_000_000, "tokens_aus": 0})
            .as_object()
            .unwrap()
            .clone(),
    )
    .unwrap();
    log::append(
        &v.path("ausgaben"),
        "laptop",
        json!({"art": "anderes", "tokens_ein": 1_000_000})
            .as_object()
            .unwrap()
            .clone(),
    )
    .unwrap();
    let soll = a.kosten_usd() + 4.0;
    assert!((ausgegeben_usd(&v).unwrap() - soll).abs() < 1e-9);
}

#[test]
fn budget_defaults_to_ten_and_is_overridable() {
    let (dir, v) = vault();
    assert_eq!(einstellungen(&v).unwrap().budget_usd, 10.0);
    setze_budget(&v, 2.5).unwrap();
    let text = std::fs::read_to_string(dir.path().join("ki.json")).unwrap();
    assert_eq!(text, "{\n  \"budget_usd\": 2.5\n}\n");
    assert_eq!(budgetstand(&v).unwrap().rest_usd, 2.5);
    assert!(setze_budget(&v, -1.0).is_err());
    std::fs::write(dir.path().join("ki.json"), "{\"budget_usd\": \"viel\"}").unwrap();
    assert!(matches!(einstellungen(&v), Err(KiFehler::Einstellungen(_))));
}

#[test]
fn budget_lock_counts_the_worst_case_of_the_call() {
    let (_dir, v) = vault();
    setze_budget(&v, 1.0).unwrap();
    // 0.99 $ spent with Opus input.
    schreibe_ausgabe(&v, Id::new(), &aufruf("claude-opus-5-5", 247_500, 0)).unwrap();
    let stand = budgetstand(&v).unwrap();
    assert!((stand.rest_usd - 0.01).abs() < 1e-9);

    // Haiku, small: (1000 + 1000) * 0.1 + 1024 * 0.5 = 712 µ$ -> fits.
    pruefe_budget(&v, "claude-haiku-5-5", 1000, 1024, None).unwrap();
    // Opus, 1024 output alone costs 0.02 $ -> refused.
    let e = pruefe_budget(&v, "claude-opus-5-5", 10, 1024, None).unwrap_err();
    assert!(matches!(e, KiFehler::Budget { .. }));
    assert!(e.to_string().contains("ohne Tutor"));

    schreibe_ausgabe(&v, Id::new(), &aufruf("claude-opus-5-5", 10_000, 0)).unwrap();
    assert_eq!(budgetstand(&v).unwrap().rest_usd, 0.0);
    assert!(pruefe_budget(&v, "claude-haiku-5-5", 1, 1, None).is_err());
}

/// A finished call of 1 $ (Opus input) at `t`, written like `schreibe_ausgabe` does.
fn ein_dollar_am(v: &Vault, t: &str) {
    let mut e = Event::new();
    e.insert("art".into(), "ki".into());
    e.insert("aufruf".into(), Id::new().to_string().into());
    e.insert("zustand".into(), "fertig".into());
    e.insert("modell".into(), "claude-opus-5-5".into());
    e.insert("tokens_ein".into(), 250_000.into());
    e.insert("tokens_aus".into(), 0.into());
    e.insert("t".into(), t.into());
    log::append(&v.path(ORDNER_AUSGABEN), "pc", e).unwrap();
}

fn jetzt(t: &str) -> chrono::DateTime<chrono::FixedOffset> {
    chrono::DateTime::parse_from_rfc3339(t).unwrap()
}

#[test]
fn old_ki_json_without_period_keeps_the_whole_history() {
    let (dir, v) = vault();
    std::fs::write(dir.path().join("ki.json"), "{\"budget_usd\": 3, \"x\": 1}").unwrap();
    let e = einstellungen(&v).unwrap();
    assert_eq!((e.budget_usd, e.zeitraum), (3.0, None));
    setze_zeitraum(&v, Some(Zeitraum::Woche)).unwrap();
    let e = einstellungen(&v).unwrap();
    assert_eq!((e.budget_usd, e.zeitraum), (3.0, Some(Zeitraum::Woche)));
    assert_eq!(e.rest["x"], json!(1));
    std::fs::write(
        dir.path().join("ki.json"),
        "{\"budget_usd\": 3, \"zeitraum\": \"jahr\"}",
    )
    .unwrap();
    assert!(matches!(einstellungen(&v), Err(KiFehler::Einstellungen(_))));
}

#[test]
fn month_resets_on_the_first_in_the_local_day_of_each_call() {
    let (_dir, v) = vault();
    setze_budget(&v, 5.0).unwrap();
    setze_zeitraum(&v, Some(Zeitraum::Monat)).unwrap();
    ein_dollar_am(&v, "2026-10-31T23:30:00+01:00");
    // 00:30 in Vienna, still 31 October in UTC: belongs to November.
    ein_dollar_am(&v, "2026-11-01T00:30:00+01:00");
    ein_dollar_am(&v, "2026-11-15T12:00:00+01:00");
    let s = budgetstand_am(&v, jetzt("2026-11-20T10:00:00+01:00")).unwrap();
    assert_eq!(s.zeitraum, Some(Zeitraum::Monat));
    assert!((s.ausgegeben_usd - 2.0).abs() < 1e-9);
    assert!((s.rest_usd - 3.0).abs() < 1e-9);
    // The whole history is still there for the overview.
    assert!((ausgegeben_usd(&v).unwrap() - 3.0).abs() < 1e-9);
    // Without a period, as before: everything counts, whatever the month.
    setze_zeitraum(&v, None).unwrap();
    let s = budgetstand_am(&v, jetzt("2026-12-20T10:00:00+01:00")).unwrap();
    assert_eq!(s.zeitraum, None);
    assert!((s.ausgegeben_usd - 3.0).abs() < 1e-9);
    assert!(!std::fs::read_to_string(v.root().join("ki.json"))
        .unwrap()
        .contains("zeitraum"));
}

#[test]
fn week_starts_on_monday() {
    let (_dir, v) = vault();
    setze_budget(&v, 5.0).unwrap();
    setze_zeitraum(&v, Some(Zeitraum::Woche)).unwrap();
    // Sunday 8 and Monday 9 November 2026.
    ein_dollar_am(&v, "2026-11-08T23:59:00+01:00");
    ein_dollar_am(&v, "2026-11-09T00:01:00+01:00");
    let s = budgetstand_am(&v, jetzt("2026-11-15T22:00:00+01:00")).unwrap();
    assert_eq!(s.zeitraum, Some(Zeitraum::Woche));
    assert!((s.ausgegeben_usd - 1.0).abs() < 1e-9);
    let s = budgetstand_am(&v, jetzt("2026-11-16T00:00:00+01:00")).unwrap();
    assert_eq!(s.ausgegeben_usd, 0.0);
    // A week across a month boundary: Mon 30 November to Sun 6 December.
    assert_eq!(
        Zeitraum::Woche.beginn(chrono::NaiveDate::from_ymd_opt(2026, 12, 6).unwrap()),
        chrono::NaiveDate::from_ymd_opt(2026, 11, 30).unwrap()
    );
}

#[test]
fn a_period_can_start_on_another_day_and_says_when_it_renews() {
    let (_dir, v) = vault();
    setze_budget(&v, 5.0).unwrap();
    // Without a period there is nothing to start.
    assert!(setze_zeitraum_start(&v, Some(3)).is_err());
    setze_zeitraum(&v, Some(Zeitraum::Woche)).unwrap();
    // Wednesday 11 November counts again in the week that started on Wednesday 4 November.
    setze_zeitraum_start(&v, Some(3)).unwrap();
    ein_dollar_am(&v, "2026-11-03T12:00:00+01:00");
    ein_dollar_am(&v, "2026-11-04T12:00:00+01:00");
    ein_dollar_am(&v, "2026-11-10T12:00:00+01:00");
    let s = budgetstand_am(&v, jetzt("2026-11-10T20:00:00+01:00")).unwrap();
    assert_eq!(
        (s.zeitraum_start, s.erneuert_am.as_deref()),
        (3, Some("2026-11-11"))
    );
    assert!((s.ausgegeben_usd - 2.0).abs() < 1e-9);
    // On the start day itself the new period has begun.
    let s = budgetstand_am(&v, jetzt("2026-11-11T08:00:00+01:00")).unwrap();
    assert_eq!(s.ausgegeben_usd, 0.0);
    // Out of range for a week, fine for a month; a new period forgets the old start.
    assert!(setze_zeitraum_start(&v, Some(8)).is_err());
    setze_zeitraum(&v, Some(Zeitraum::Monat)).unwrap();
    assert_eq!(einstellungen(&v).unwrap().zeitraum_start, None);
    setze_zeitraum_start(&v, Some(15)).unwrap();
    assert!(setze_zeitraum_start(&v, Some(29)).is_err());
    // The 20th is after the 15th, the 10th still belongs to the month that began on 15 October.
    let d = |m, t| chrono::NaiveDate::from_ymd_opt(2026, m, t).unwrap();
    let jan = chrono::NaiveDate::from_ymd_opt(2027, 1, 15).unwrap();
    assert_eq!(Zeitraum::Monat.beginn_ab(d(11, 20), 15), d(11, 15));
    assert_eq!(Zeitraum::Monat.beginn_ab(d(11, 10), 15), d(10, 15));
    assert_eq!(Zeitraum::Monat.erneuert_am(d(12, 20), 15), jan);
    // Without `zeitraum_start` everything is as before: Monday and the 1st.
    assert_eq!(Zeitraum::Woche.beginn_ab(d(12, 6), 1), d(11, 30));
    assert_eq!(Zeitraum::Monat.beginn_ab(d(12, 6), 1), d(12, 1));
    setze_zeitraum_start(&v, None).unwrap();
    assert!(!std::fs::read_to_string(v.root().join("ki.json"))
        .unwrap()
        .contains("zeitraum_start"));
}

#[test]
fn lines_without_a_time_always_count() {
    let (dir, v) = vault();
    std::fs::create_dir_all(dir.path().join("ausgaben")).unwrap();
    std::fs::write(
        dir.path().join("ausgaben/pc-2020-01.jsonl"),
        "{\"art\":\"ki\",\"modell\":\"claude-opus-5-5\",\"tokens_ein\":250000,\"tokens_aus\":0}\n{\"art\":\"ki\",\"tok",
    )
    .unwrap();
    setze_zeitraum(&v, Some(Zeitraum::Woche)).unwrap();
    let s = budgetstand_am(&v, jetzt("2026-11-20T10:00:00+01:00")).unwrap();
    assert!((s.ausgegeben_usd - 1.0 - UNLESBAR_USD).abs() < 1e-9);
}

#[test]
fn context_shows_only_what_is_open() {
    // Stage H: s-ansatz is covered and has question, hints and solution.
    let mut s = beispiel(Stufe::H);
    s.ueberspringen().unwrap(); // introduction -> s-wette
    s.ueberspringen().unwrap(); // -> s-ansatz
    let k = TutorKern::kontext(&s);
    kein_leck(&k);
    for geheim in [LOESUNG_ANSATZ, HINWEIS_1, ERKLAERUNG_ANSATZ, KERNAUSSAGE] {
        assert!(!k.contains(geheim), "{geheim:?} vor dem Tor:\n{k}");
    }
    assert!(k.contains("Für welches $\\omega$"));
    assert!(k.contains("erst nach einem eigenen Versuch"));
    // FB2268: the open question is marked, so a back-question does not get its answer.
    assert!(k.contains(crate::bretter::protokoll::OFFEN_NICHT_VERRATEN));

    s.versuch("2 sqrt(D)", None).unwrap();
    let k = TutorKern::kontext(&s);
    kein_leck(&k);
    assert!(k.contains("„2 sqrt(D)“: falsch"));
    assert!(!k.contains(HINWEIS_1) && !k.contains(LOESUNG_ANSATZ));

    let r = s.hinweis_anbieten();
    assert_eq!(r.angeboten, Some(1));
    // Offered is not released: the hint text stays out of the context.
    assert!(!r.text.contains(HINWEIS_1));
    assert!(!TutorKern::kontext(&s).contains(HINWEIS_1));
    s.hinweis().unwrap();
    let k = TutorKern::kontext(&s);
    assert!(k.contains(HINWEIS_1));
    assert!(!k.contains(HINWEIS_2) && !k.contains(LOESUNG_ANSATZ));

    s.loesung().unwrap();
    let k = TutorKern::kontext(&s);
    assert!(k.contains(LOESUNG_ANSATZ) && k.contains(ERKLAERUNG_ANSATZ));
    kein_leck(&k);
    assert!(!k.contains(crate::bretter::protokoll::OFFEN_NICHT_VERRATEN));

    // Through all remaining steps: the number key and the ticked option
    // never show up, the lesson's key statement only after the own one.
    s.weiter().unwrap();
    s.weiss_nicht().unwrap();
    s.loesung().unwrap();
    kein_leck(&TutorKern::kontext(&s));
    s.weiter().unwrap();
    s.auswahl(&[0], None).unwrap();
    kein_leck(&TutorKern::kontext(&s));
    s.weiter().unwrap();
    assert_eq!(s.ansicht().phase, Phase::Kernaussage);
    assert!(!TutorKern::kontext(&s).contains(KERNAUSSAGE));
    s.ende("T hängt von m und D ab.").unwrap();
    assert!(TutorKern::kontext(&s).contains(KERNAUSSAGE));
}

#[test]
fn hint_tool_only_offers_and_goes_through_the_attempt_gate() {
    let mut s = beispiel(Stufe::H);
    s.ueberspringen().unwrap();
    s.ueberspringen().unwrap();
    let vorher = s.ereignisse().len();
    let r = s.hinweis_anbieten();
    assert!(r.fehler);
    assert_eq!(r.angeboten, None);
    assert_eq!(r.text, AblaufFehler::TorZu.to_string());
    assert!(!r.text.contains(HINWEIS_1));
    assert_eq!(s.ereignisse().len(), vorher, "nothing logged");

    s.weiss_nicht().unwrap();
    let hinweise = |s: &Test| {
        s.ereignisse()
            .iter()
            .filter(|e| e["art"] == "hinweis")
            .count()
    };
    for stufe in 1..=3 {
        // Asking twice offers the same level and releases nothing.
        for _ in 0..2 {
            let r = s.hinweis_anbieten();
            assert_eq!((r.fehler, r.angeboten), (false, Some(stufe)));
            assert!(!r.text.contains(HINWEIS_1) && !r.text.contains(HINWEIS_2));
        }
        assert_eq!(hinweise(&s), stufe - 1);
        // Only the learner's click releases it.
        assert_eq!(s.hinweis().unwrap(), stufe);
    }
    assert!(s.hinweis_anbieten().fehler);
    assert_eq!(hinweise(&s), 3);
}

#[test]
fn tutor_event_lands_in_the_session_and_step() {
    let mut s = beispiel(Stufe::C);
    s.ueberspringen().unwrap();
    let mut a = aufruf("claude-haiku-5-5", 120, 40);
    a.sitzung = TutorKern::sitzung(&s);
    s.tutor_protokollieren(&a).unwrap();
    let e = Value::Object(s.ereignisse().last().unwrap().clone());
    assert_eq!(
        e,
        json!({
            "art": "tutor",
            "sitzung": "01M61J0000000000000000000A",
            "lektion": "01M61H2CRWABBTQCJQ6750P1X2",
            "schritt": "s-wette",
            "modell": "claude-haiku-5-5",
            "prompt_version": 1,
            "tokens_ein": 120,
            "tokens_aus": 40,
        })
    );
    // Unknown events do not change grades.
    assert_eq!(s.note("s-wette"), None);
}

#[test]
fn without_lesson_there_are_no_hints_and_no_session() {
    let k = OhneLektion("Notiz".into());
    assert!(k.hinweis_anbieten().fehler);
    assert_eq!(k.sitzung(), None);
    assert!(system_text(&standard_prompt(), &k.kontext()).ends_with("sieht\n\nNotiz"));
}

#[test]
fn tool_definition_has_the_hint_tool_only() {
    let w = werkzeuge();
    assert_eq!(w.as_array().unwrap().len(), 1);
    assert_eq!(w[0]["name"], WERKZEUG_HINWEIS);
    assert_eq!(w[0]["input_schema"]["type"], "object");
}

#[test]
fn reservation_counts_until_closed_and_unreadable_lines_cost_a_fixed_amount() {
    let (dir, v) = vault();
    setze_budget(&v, 1.0).unwrap();
    let id = reserviere(&v, "tutor", "claude-opus-5-5", 1, 1000, 1024, None, None).unwrap();
    let offen = hoechstkosten_usd("claude-opus-5-5", 1000, 1024);
    assert!((ausgegeben_usd(&v).unwrap() - offen).abs() < 1e-12);

    let fertig = aufruf("claude-opus-5-5", 100, 10);
    schreibe_ausgabe(&v, id, &fertig).unwrap();
    assert!((ausgegeben_usd(&v).unwrap() - fertig.kosten_usd()).abs() < 1e-12);
    let gelesen = log::read_all(&v.path("ausgaben")).unwrap();
    let zustaende: Vec<_> = gelesen
        .events
        .iter()
        .map(|e| e["zustand"].clone())
        .collect();
    assert_eq!(zustaende, [json!("offen"), json!("fertig")]);

    // A torn line from a crash.
    std::fs::write(
        dir.path().join("ausgaben/laptop-2026-01.jsonl"),
        "{\"art\":\"ki\",\"tok",
    )
    .unwrap();
    let soll = fertig.kosten_usd() + UNLESBAR_USD;
    assert!((ausgegeben_usd(&v).unwrap() - soll).abs() < 1e-12);

    // The lock refuses a reservation that does not fit and writes nothing.
    setze_budget(&v, 0.0).unwrap();
    assert!(reserviere(&v, "tutor", "claude-haiku-5-5", 1, 1, 1, None, None).is_err());
    assert_eq!(log::read_all(&v.path("ausgaben")).unwrap().events.len(), 2);
}

/// A finished call of 1 $ (Opus input) through `verbindung`, as the app logs it.
fn ein_dollar_ueber(v: &Vault, verbindung: &str) {
    let id = reserviere(
        v,
        "tutor",
        "claude-haiku-5-5",
        1,
        0,
        0,
        None,
        Some(verbindung),
    )
    .unwrap();
    let mut a = aufruf("claude-opus-5-5", 250_000, 0);
    a.verbindung = Some(verbindung.into());
    schreibe_ausgabe(v, id, &a).unwrap();
}

#[test]
fn every_new_line_carries_its_connection_and_old_lines_count_only_to_the_total() {
    let (_dir, v) = vault();
    // An old line, written before connections were logged.
    schreibe_ausgabe(&v, Id::new(), &aufruf("claude-opus-5-5", 250_000, 0)).unwrap();
    ein_dollar_ueber(&v, "api");
    let gelesen = log::read_all(&v.path("ausgaben")).unwrap();
    let verbindungen: Vec<_> = gelesen
        .events
        .iter()
        .map(|e| e.get("verbindung").cloned())
        .collect();
    assert_eq!(verbindungen, [None, Some(json!("api")), Some(json!("api"))]);
    let s = budgetstand(&v).unwrap();
    assert!((s.ausgegeben_usd - 2.0).abs() < 1e-9);
    assert_eq!(
        s.ausgegeben_je_verbindung.len(),
        1,
        "unknown is no connection"
    );
    assert!((s.ausgegeben_je_verbindung["api"] - 1.0).abs() < 1e-9);
}

#[test]
fn the_voice_pays_apart_from_the_brain_and_per_provider() {
    let (_dir, v) = vault();
    buche_stimme(&v, ANBIETER_ELEVENLABS, "stimme", "eleven_v4_turbo", 0.5).unwrap();
    buche_stimme(&v, ANBIETER_GEMINI_LIVE, "live", "gemini-live", 0.25).unwrap();
    assert_eq!(budgetstand(&v).unwrap().ausgegeben_usd, 0.0);
    assert_eq!(ausgegeben_usd(&v).unwrap(), 0.0);
    let el = stimme_stand(&v, ANBIETER_ELEVENLABS).unwrap();
    assert!((el.ausgegeben_usd - 0.5).abs() < 1e-12);
    assert_eq!(el.grenze_usd, STANDARD_GRENZE_STIMME_USD);
    let live = stimme_stand(&v, ANBIETER_GEMINI_LIVE).unwrap();
    assert!((live.ausgegeben_usd - 0.25).abs() < 1e-12);
    // And the brain's money never counts against the voice.
    ein_dollar_ueber(&v, "api");
    let el = stimme_stand(&v, ANBIETER_ELEVENLABS).unwrap();
    assert!((el.ausgegeben_usd - 0.5).abs() < 1e-12);
}

#[test]
fn the_monthly_limit_of_the_voice_locks_hard_and_starts_over_next_month() {
    let (_dir, v) = vault();
    setze_grenze_stimme(&v, ANBIETER_ELEVENLABS, 0.01).unwrap();
    pruefe_stimme(&v, ANBIETER_ELEVENLABS, 0.01).unwrap();
    buche_stimme(&v, ANBIETER_ELEVENLABS, "stimme", "eleven_v4_turbo", 0.012).unwrap();
    let e = pruefe_stimme(&v, ANBIETER_ELEVENLABS, 0.0).unwrap_err();
    assert!(matches!(e, KiFehler::StimmeGrenze { .. }), "{e}");
    assert!(e.to_string().contains("Einstellungen › Sprache"), "{e}");
    assert!(!stimme_stand(&v, ANBIETER_ELEVENLABS).unwrap().frei());
    // Gemini Live has its own limit.
    assert!(stimme_stand(&v, ANBIETER_GEMINI_LIVE).unwrap().frei());
    let naechster = Local::now().fixed_offset() + chrono::Duration::days(40);
    let s = stimme_stand_am(&v, ANBIETER_ELEVENLABS, naechster).unwrap();
    assert_eq!(s.ausgegeben_usd, 0.0);
    assert!(s.frei());
    assert!(setze_grenze_stimme(&v, ANBIETER_GEMINI_LIVE, -1.0).is_err());
    let text = std::fs::read_to_string(v.root().join(DATEI_EINSTELLUNGEN)).unwrap();
    assert!(text.contains("\"grenze_stimme\""), "{text}");
}

#[test]
fn the_voice_falls_back_from_elevenlabs_to_gemini_live_to_local_to_a_message() {
    use Gespraechsweg::*;
    assert_eq!(ausweichen(Kette, true, true, true), Some(Kette));
    assert_eq!(ausweichen(Kette, false, true, true), Some(GeminiLive));
    assert_eq!(ausweichen(Kette, false, false, true), Some(Lokal));
    assert_eq!(ausweichen(Kette, false, false, false), None);
    // Gemini Live chosen in the settings never climbs up to ElevenLabs.
    assert_eq!(ausweichen(GeminiLive, true, false, true), Some(Lokal));
    assert_eq!(ausweichen(GeminiLive, true, false, false), None);
    assert_eq!(ausweichen(GeminiLive, true, true, false), Some(GeminiLive));
    assert_eq!(ausweichen(Lokal, true, true, true), Some(Lokal));
    assert!(!KEIN_WEG.is_empty() && !Lokal.ansage().is_empty());
}

#[test]
fn the_limit_of_a_connection_applies_on_top_of_the_total_and_each_connection_counts_alone() {
    let (dir, v) = vault();
    setze_budget(&v, 10.0).unwrap();
    setze_budget_verbindung(&v, "api", Some(1.5)).unwrap();
    assert!(setze_budget_verbindung(&v, "api", Some(f64::NAN)).is_err());
    ein_dollar_ueber(&v, "api");
    ein_dollar_ueber(&v, "zweite");
    // 1 $ + 0.02 $ fits into 1.5 $; another 1 $ of Opus input would not.
    pruefe_budget(&v, "claude-opus-5-5", 10, 1024, Some("api")).unwrap();
    let e = pruefe_budget(&v, "claude-opus-5-5", 250_000, 0, Some("api")).unwrap_err();
    assert!(matches!(e, KiFehler::BudgetVerbindung { .. }), "{e}");
    assert!(e.to_string().contains("Einstellungen › Verbindungen"));
    // The other connection has no limit of its own and is not charged with the first one.
    pruefe_budget(&v, "claude-opus-5-5", 250_000, 0, Some("zweite")).unwrap();
    setze_budget_verbindung(&v, "zweite", Some(1.5)).unwrap();
    pruefe_budget(&v, "claude-opus-5-5", 10, 1024, Some("zweite")).unwrap();
    // No connection (the agent, an old caller): only the total.
    pruefe_budget(&v, "claude-opus-5-5", 250_000, 0, None).unwrap();
    let text = std::fs::read_to_string(dir.path().join("ki.json")).unwrap();
    assert!(text.contains("\"budget_je_verbindung\""), "{text}");
    setze_budget_verbindung(&v, "zweite", None).unwrap();
    assert!(!einstellungen(&v)
        .unwrap()
        .budget_je_verbindung
        .contains_key("zweite"));
}

#[test]
fn the_total_still_stops_a_connection_with_room_left() {
    let (_dir, v) = vault();
    setze_budget(&v, 2.5).unwrap();
    setze_budget_verbindung(&v, "api", Some(100.0)).unwrap();
    ein_dollar_ueber(&v, "api");
    ein_dollar_ueber(&v, "weg");
    let e = pruefe_budget(&v, "claude-opus-5-5", 250_000, 0, Some("api")).unwrap_err();
    assert!(matches!(e, KiFehler::Budget { .. }), "{e}");
}

#[test]
fn a_deleted_connection_keeps_counting_to_the_total() {
    let (_dir, v) = vault();
    setze_budget(&v, 5.0).unwrap();
    setze_budget_verbindung(&v, "weg", Some(1.0)).unwrap();
    ein_dollar_ueber(&v, "weg");
    // The connection is gone from the device; its money is not gone from the vault.
    let s = budgetstand(&v).unwrap();
    assert!((s.ausgegeben_usd - 1.0).abs() < 1e-9);
    assert!((s.rest_usd - 4.0).abs() < 1e-9);
    pruefe_budget(&v, "claude-opus-5-5", 10, 1024, Some("neu")).unwrap();
}

#[test]
fn session_is_ready_only_after_start() {
    let pfad = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join(
        "../../docs/beispiel/vault/faecher/01M61H2CE45YKR6N0PCTWSMM3C-testfach-mechanik\
         /lektionen/01M61H2CRWABBTQCJQ6750P1X2-federpendel-beispiel.md",
    );
    let s: Test = Sitzung::neu(
        &std::fs::read_to_string(pfad).unwrap(),
        Stufe::C,
        0,
        Id::new(),
        Fake,
        Vec::new(),
    )
    .unwrap();
    assert!(s.bereit().is_err());
    assert!(beispiel(Stufe::C).bereit().is_ok());
}

#[test]
fn concurrent_ki_settings_updates_keep_all_keys() {
    let (_dir, v) = vault();
    let barriere = std::sync::Arc::new(std::sync::Barrier::new(5));
    let root = v.root().to_path_buf();
    let spawn = |f: fn(&Vault) -> Result<()>| {
        let r = root.clone();
        let b = std::sync::Arc::clone(&barriere);
        std::thread::spawn(move || {
            let v = Vault::open(&r).unwrap();
            b.wait();
            for _ in 0..10 {
                f(&v).unwrap();
            }
        })
    };
    let handles = [
        spawn(|v| setze_budget(v, 42.0)),
        spawn(|v| setze_budget_verbindung(v, "api", Some(12.5))),
        spawn(|v| setze_zeitraum(v, Some(Zeitraum::Monat))),
        spawn(|v| setze_grenze_stimme(v, ANBIETER_ELEVENLABS, 7.5)),
        spawn(|v| {
            crate::redemenge::setze(
                v,
                crate::redemenge::Redemenge {
                    aktion: crate::redemenge::Aktion::Normal,
                    erklaerung: crate::redemenge::Erklaerung::Knapp,
                },
            )
        }),
    ];
    for h in handles {
        h.join().unwrap();
    }
    let e = einstellungen(&v).unwrap();
    assert_eq!(e.budget_usd, 42.0);
    assert_eq!(e.budget_je_verbindung.get("api"), Some(&12.5));
    assert_eq!(e.zeitraum, Some(Zeitraum::Monat));
    assert_eq!(e.grenze_stimme.get(ANBIETER_ELEVENLABS), Some(&7.5));
    assert_eq!(
        e.redemenge,
        Some(crate::redemenge::Redemenge {
            aktion: crate::redemenge::Aktion::Normal,
            erklaerung: crate::redemenge::Erklaerung::Knapp,
        })
    );
}

#[test]
fn api_verbrauch_starts_at_zero_on_empty_vault() {
    let (_dir, v) = vault();
    let s = api_verbrauch_am(&v, jetzt("2026-12-28T12:00:00+01:00")).unwrap();
    assert_eq!(s.heute_usd, 0.0);
    assert_eq!(s.monat_usd, 0.0);
    assert_eq!(s.gesamt_usd, 0.0);
    assert_eq!(s.stimme_monat_usd, 0.0);
    assert_eq!(s.budget.budget_usd, STANDARD_BUDGET_USD);
    assert_eq!(s.budget.ausgegeben_usd, 0.0);
    assert_eq!(s.budget.rest_usd, STANDARD_BUDGET_USD);
}

#[test]
fn api_verbrauch_aggregates_today_month_total_and_voice() {
    let (_dir, v) = vault();
    setze_budget(&v, 10.0).unwrap();
    setze_zeitraum(&v, Some(Zeitraum::Monat)).unwrap();

    // Previous month, earlier this month, and today (in local offset).
    ein_dollar_am(&v, "2026-11-30T22:00:00+01:00");
    ein_dollar_am(&v, "2026-12-05T09:00:00+01:00");
    ein_dollar_am(&v, "2026-12-28T00:15:00+01:00");

    // Voice expense in the current month and in the previous month.
    let mut stimme_jetzt = Event::new();
    stimme_jetzt.insert("art".into(), "stimme".into());
    stimme_jetzt.insert("anbieter".into(), ANBIETER_ELEVENLABS.into());
    stimme_jetzt.insert("kosten_usd".into(), 0.42.into());
    stimme_jetzt.insert("t".into(), "2026-12-20T10:00:00+01:00".into());
    log::append(&v.path(ORDNER_AUSGABEN), "pc", stimme_jetzt).unwrap();

    let mut stimme_alt = Event::new();
    stimme_alt.insert("art".into(), "stimme".into());
    stimme_alt.insert("anbieter".into(), ANBIETER_GEMINI_LIVE.into());
    stimme_alt.insert("kosten_usd".into(), 0.99.into());
    stimme_alt.insert("t".into(), "2026-11-15T10:00:00+01:00".into());
    log::append(&v.path(ORDNER_AUSGABEN), "pc", stimme_alt).unwrap();

    let s = api_verbrauch_am(&v, jetzt("2026-12-28T12:00:00+01:00")).unwrap();
    assert!((s.heute_usd - 1.0).abs() < 1e-9);
    assert!((s.monat_usd - 2.0).abs() < 1e-9);
    assert!((s.gesamt_usd - 3.0).abs() < 1e-9);
    assert!((s.stimme_monat_usd - 0.42).abs() < 1e-9);
    assert!((s.budget.ausgegeben_usd - 2.0).abs() < 1e-9);
    assert!((s.budget.rest_usd - 8.0).abs() < 1e-9);
    assert_eq!(s.budget.zeitraum, Some(Zeitraum::Monat));
}
