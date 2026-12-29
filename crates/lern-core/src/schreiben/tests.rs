//! Ported from `docs/entwurf/v0.8.30/schreib-coach/logic.test.mjs` (the parts that belong to the
//! core text logic), plus UTF-16 positions and the word count.

use super::*;

fn verdicts(pairs: &[(&str, &str)]) -> Verdicts {
    pairs
        .iter()
        .map(|(a, b)| (a.to_string(), b.to_string()))
        .collect()
}

fn all_ok(t: &str) -> Verdicts {
    words(t)
        .into_iter()
        .map(|w| (w.word.clone(), w.word))
        .collect()
}

fn ws(t: &str) -> Vec<String> {
    words(t).into_iter().map(|w| w.word).collect()
}

fn sents(t: &str, pos: Option<u32>, idle: bool) -> Vec<(String, bool)> {
    sentences(t, pos, idle)
        .into_iter()
        .map(|s| (s.text, s.done))
        .collect()
}

fn rules(t: &str, pos: Option<u32>, idle: bool) -> Vec<(String, Art, String)> {
    let m = text::mask(t);
    let pos = pos.map(|p| p as usize);
    text::sentences(t, pos, idle)
        .iter()
        .flat_map(|s| text::rule_findings(t, &m, s))
        .map(|f| (f.word, f.art, f.right))
        .collect()
}

fn r(w: &str, art: Art, right: &str) -> (String, Art, String) {
    (w.to_string(), art, right.to_string())
}

fn s(t: &str, done: bool) -> (String, bool) {
    (t.to_string(), done)
}

fn mark(start: u32, end: u32, art: Art) -> Mark {
    Mark {
        start,
        end,
        word: "x".into(),
        art,
        frage: String::new(),
        right: String::new(),
        nach: None,
    }
}

fn slice16(t: &str, a: u32, b: u32) -> String {
    let u: Vec<u16> = t.encode_utf16().collect();
    String::from_utf16(&u[a as usize..b as usize]).unwrap()
}

#[test]
fn words_with_positions_umlauts_apostrophe_hyphen_english() {
    let t = "Grüße aus Zürich, it's a well-known Fuß-Ball.";
    let got: Vec<(String, u32, u32)> = words(t)
        .into_iter()
        .map(|w| (w.word, w.start, w.end))
        .collect();
    let want = [
        ("Grüße", 0, 5),
        ("aus", 6, 9),
        ("Zürich", 10, 16),
        ("it's", 18, 22),
        ("well-known", 25, 35),
        ("Fuß-Ball", 36, 44),
    ];
    assert_eq!(got, want.map(|(w, a, b)| (w.to_string(), a, b)));
    for w in words(t) {
        assert_eq!(slice16(t, w.start, w.end), w.word);
    }
}

#[test]
fn positions_are_utf16_also_after_emoji_and_decomposed_umlauts() {
    // 😀 is two UTF-16 units, "ü" decomposed is u + U+0308.
    let t = "😀 dan Mu\u{0308}he dan";
    let v = verdicts(&[("dan", "dann")]);
    let ms = marks(t, &v, &Findings::new(), None, false);
    assert_eq!(
        ms.iter().map(|m| (m.start, m.end)).collect::<Vec<_>>(),
        [(3, 6), (13, 16)]
    );
    for m in &ms {
        assert_eq!(slice16(t, m.start, m.end), "dan");
    }
    assert!(ws(t).contains(&"Mu\u{0308}he".to_string()));
    // the cursor in UTF-16 hides the word it sits in
    assert_eq!(marks(t, &v, &Findings::new(), Some(16), false).len(), 1);
}

#[test]
fn never_checked_math_commands_code_urls_numbers_short_words() {
    let t = "Wort $E=mc^2$ $$\\int fx$$ \\(ab+cd\\) \\[xy\\] \\alpha \\textbf{fett} `let foo` https://example.com/seite www.test.de 42 3kg H2O x und";
    assert_eq!(ws(t), ["Wort", "fett", "und"]);
    assert_eq!(ws("```\nconst bar\n``` Ende"), ["Ende"]);
}

#[test]
fn marks_follow_the_spelling_twice_and_skip_the_cursor_word() {
    let v = verdicts(&[("dan", "dann"), ("und", "und")]);
    let f = Findings::new();
    let at = |t: &str, c| {
        let ms = marks(t, &v, &f, c, false);
        ms.into_iter()
            .filter(|m| m.art == Art::Wort)
            .map(|m| (m.start, m.right))
            .collect::<Vec<_>>()
    };
    assert_eq!(
        at("dan und dan", None),
        [(0, "dann".to_string()), (8, "dann".to_string())]
    );
    assert_eq!(at("dan und dan", Some(11)), [(0, "dann".to_string())]);
    assert_eq!(at("dann und dan", None), [(9, "dann".to_string())]);
}

#[test]
fn pending_words_only_unjudged_unique_not_at_cursor() {
    let t = "Die Zeit dan Zeit neu";
    assert_eq!(
        pending_words(t, &verdicts(&[("Die", "Die")]), Some(t.len() as u32)),
        ["Zeit", "dan"]
    );
}

#[test]
fn finished_word_goes_out_at_once_cursor_word_after_pause() {
    let none = Verdicts::new();
    assert_eq!(pending_words("Ich hab", &none, Some(7)), ["Ich"]);
    assert_eq!(pending_words("Ich hab ", &none, Some(8)), ["Ich", "hab"]);
    assert_eq!(pending_words("Ich hab,", &none, Some(8)), ["Ich", "hab"]);
    assert_eq!(pending_words("Ich hab", &none, None), ["Ich", "hab"]);
    let v = verdicts(&[("Ich", "Ich"), ("hba", "hab")]);
    assert!(all_marks("Ich hba", &v, &Findings::new(), Some(7), false).is_empty());
}

#[test]
fn a_remark_is_its_own_kind_and_the_key_jumps_to_it_like_to_any_mark() {
    assert_eq!(Art::Anmerkung.klasse(), Klasse::Anmerkung);
    let m = [mark(0, 3, Art::Wort), mark(10, 14, Art::Anmerkung)];
    assert_eq!(jump_target(&m, 20, false).unwrap().art, Art::Anmerkung);
}

#[test]
fn jump_target_nearest_before_else_first_after_repeat_wraps() {
    let m = [
        mark(0, 3, Art::Wort),
        mark(10, 14, Art::Wort),
        mark(20, 25, Art::Wort),
    ];
    assert_eq!(jump_target(&m, 18, false).unwrap().start, 10);
    assert_eq!(jump_target(&m, 30, false).unwrap().start, 20);
    assert_eq!(jump_target(&m[1..], 5, false).unwrap().start, 10);
    assert_eq!(jump_target(&m, 10, true).unwrap().start, 0);
    assert_eq!(jump_target(&m, 0, true).unwrap().start, 20);
    assert!(jump_target(&[], 5, false).is_none());
}

#[test]
fn sentences_with_positions_and_when_done() {
    let t = "Das ist gut. Ist es? Noch";
    let got = sentences(t, Some(t.len() as u32), false);
    for x in &got {
        assert_eq!(slice16(t, x.start, x.end), x.text);
    }
    assert_eq!(
        sents(t, Some(t.len() as u32), false),
        [
            s("Das ist gut.", true),
            s("Ist es?", true),
            s("Noch", false)
        ]
    );
    assert_eq!(
        sents("Zeile eins\nzwei", None, false),
        [s("Zeile eins", true), s("zwei", false)]
    );
    assert_eq!(sents("was essen", Some(9), true), [s("was essen", true)]);
    assert_eq!(sents("was essen", Some(6), true), [s("was essen", false)]);
    assert_eq!(sents("Ende.", Some(5), false), [s("Ende.", true)]);
    assert_eq!(
        sents("Ich glaube das ist gut.", Some(23), false),
        [s("Ich glaube das ist gut.", true)]
    );
    assert_eq!(sents("Ist es? ", Some(8), false), [s("Ist es?", true)]);
    assert_eq!(
        sents("Er sagt „gut.“", Some(14), false),
        [s("Er sagt „gut.“", true)]
    );
    assert_eq!(
        sents("Das ist z.B.", Some(12), false),
        [s("Das ist z.B.", false)]
    );
    assert_eq!(
        sents("Siehe https://a.de.", Some(19), false),
        [s("Siehe https://a.de.", false)]
    );
    assert_eq!(sents("Ende.", Some(5), true), [s("Ende.", true)]);
    assert_eq!(sentences("Eins. Zwei.", None, true)[1].prev, "Eins.");
}

#[test]
fn no_sentences_headings_list_points_empty_lines_formulas_abbreviations_do_not_split() {
    assert_eq!(
        sents(
            "# Pendel\n\n- Faden messen\n- Ich messe den Faden.\n$$x=1$$\n",
            None,
            false
        ),
        [s("Ich messe den Faden.", true)]
    );
    assert_eq!(
        sents(
            "Das ist z.B. ein Test, vgl. oben am 3. Mai. Gut",
            Some(0),
            false
        ),
        [
            s("Das ist z.B. ein Test, vgl. oben am 3. Mai.", true),
            s("Gut", false)
        ]
    );
    assert_eq!(
        sents("1. Ich messe. Dann rechne ich.\n", None, false),
        [s("Ich messe.", true), s("Dann rechne ich.", true)]
    );
    // shortcut accepted: a dot right after a URL belongs to the URL, so the sentence goes on
    assert_eq!(
        sents("Siehe https://a.de. Gut", Some(0), false),
        [s("Siehe https://a.de. Gut", false)]
    );
}

#[test]
fn rule_a_no_end_mark() {
    assert_eq!(
        rules("was essen", Some(9), true),
        [
            r("was", Art::Gross, "Was"),
            r("essen", Art::Zeichen, "essen.")
        ]
    );
    assert_eq!(
        rules("Das ist gut\nNoch", None, true),
        [
            r("gut", Art::Zeichen, "gut."),
            r("Noch", Art::Zeichen, "Noch.")
        ]
    );
    assert!(rules("Gilt das:\nJa!", None, true).is_empty());
    assert!(rules("Er sagt „gut.“", None, true).is_empty());
    assert_eq!(
        rules("Die Energie ist $E=mc^2$\n", None, true),
        [r("$E=mc^2$", Art::Zeichen, "$E=mc^2$.")]
    );
    assert_eq!(
        rules("was essen", Some(9), false),
        [r("was", Art::Gross, "Was")]
    );
}

#[test]
fn rule_b_small_first_letter_not_after_abbreviation() {
    assert_eq!(
        rules("Das ist gut. dann gehen wir.", None, true),
        [r("dann", Art::Gross, "Dann")]
    );
    assert!(rules("Das ist z.B. gut.", None, true).is_empty());
    assert!(rules("$x$ ist klein.", None, true).is_empty());
    assert!(rules("pH ist sauer. eV ist klein.", None, true).is_empty());
    assert_eq!(
        rules("über alles.", None, true),
        [r("über", Art::Gross, "Über")]
    );
}

#[test]
fn rule_c_space_before_punctuation() {
    assert_eq!(
        rules("Ja , das ist gut .", None, true),
        [
            r("Ja ,", Art::Zeichen, "Ja,"),
            r("gut .", Art::Zeichen, "gut.")
        ]
    );
    assert!(rules("Es ist $a ,b$ gleich.", None, true).is_empty());
    let ms = all_marks(
        "Ja , gut.",
        &all_ok("Ja , gut."),
        &Findings::new(),
        None,
        true,
    );
    assert_eq!(ms.len(), 1);
    assert!(ms[0].frage.chars().count() > 5 && !ms[0].frage.contains("Ja,"));
}

#[test]
fn a_claude_finding_the_rules_already_report_counts_once() {
    let t = "was essen";
    let f: Findings = [(
        "was essen".to_string(),
        vec![
            Finding {
                at: 4,
                len: 5,
                word: "essen".into(),
                art: Art::Zeichen,
                frage: "Satzzeichen?".into(),
                right: "essen.".into(),
                nach: None,
            },
            Finding {
                at: 0,
                len: 9,
                word: "was essen".into(),
                art: Art::Satz,
                frage: "Wer macht was?".into(),
                right: "Was essen wir?".into(),
                nach: None,
            },
        ],
    )]
    .into();
    let mut got: Vec<(String, Art)> = all_marks(t, &all_ok(t), &f, None, true)
        .into_iter()
        .map(|m| (m.word, m.art))
        .collect();
    got.sort_by(|a, b| a.0.cmp(&b.0));
    assert_eq!(
        got,
        [
            ("essen".to_string(), Art::Zeichen),
            ("was".to_string(), Art::Gross),
            ("was essen".to_string(), Art::Satz)
        ]
    );
}

#[test]
fn claude_marks_vanish_as_soon_as_the_sentence_changes() {
    let f: Findings = [(
        "Ich glaube das ist gut.".to_string(),
        vec![Finding {
            at: 4,
            len: 10,
            word: "glaube das".into(),
            art: Art::Komma,
            frage: "?".into(),
            right: "glaube, das".into(),
            nach: None,
        }],
    )]
    .into();
    let v = verdicts(&[
        ("Ich", "Ich"),
        ("glaube", "glaube"),
        ("das", "das"),
        ("ist", "ist"),
        ("gut", "gut"),
        ("sehr", "sehr"),
    ]);
    let one = all_marks("Ich glaube das ist gut. ", &v, &f, None, false);
    assert_eq!(one.len(), 1);
    assert_eq!((one[0].start, one[0].end), (4, 14));
    assert!(all_marks("Ich glaube das ist sehr gut. ", &v, &f, None, false).is_empty());
    // the finding counts in the sentence: text before it moves the mark along
    let moved = all_marks("Vorher. Ich glaube das ist gut. ", &v, &f, None, false);
    assert_eq!((moved[0].start, moved[0].end), (12, 22));
}

#[test]
fn red_wins_shorter_wins_cursor_hides_unfinished() {
    let got = merge_marks(vec![
        mark(10, 20, Art::Satz),
        mark(4, 8, Art::Wort),
        mark(6, 12, Art::Zeichen),
        mark(14, 16, Art::Komma),
        mark(30, 35, Art::Grammatik),
        mark(30, 35, Art::Gross),
    ]);
    assert_eq!(
        got.iter().map(|m| (m.start, m.art)).collect::<Vec<_>>(),
        [(4, Art::Wort), (14, Art::Komma), (30, Art::Grammatik)]
    );
    let t = "Das ist\ngut .\n";
    let v = verdicts(&[("Das", "Das"), ("ist", "ist"), ("gut", "gut")]);
    let c = all_marks(t, &v, &Findings::new(), None, false)
        .into_iter()
        .find(|m| m.word == "gut .")
        .unwrap();
    assert_eq!(slice16(t, c.start, c.end), "gut .");
    assert!(all_marks(
        "Ja ,",
        &verdicts(&[("Ja", "Ja")]),
        &Findings::new(),
        Some(4),
        false
    )
    .is_empty());
    assert_eq!(
        all_marks(
            "Ja , gut",
            &verdicts(&[("Ja", "Ja"), ("gut", "gut")]),
            &Findings::new(),
            Some(8),
            false
        )
        .len(),
        1
    );
}

#[test]
fn three_kinds_each_with_its_class() {
    let got: Vec<Klasse> = [
        Art::Wort,
        Art::Komma,
        Art::Zeichen,
        Art::Gross,
        Art::Grammatik,
        Art::Satz,
    ]
    .map(Art::klasse)
    .to_vec();
    assert_eq!(
        got,
        [
            Klasse::Falsch,
            Klasse::Zeichen,
            Klasse::Zeichen,
            Klasse::Grammatik,
            Klasse::Grammatik,
            Klasse::Grammatik
        ]
    );
}

#[test]
fn jump_treats_all_marks_the_same() {
    let t = "Ich glaube das ist gut. ";
    let m = [mark(0, 3, Art::Wort), mark(4, 14, Art::Komma)];
    assert_eq!(jump_target(&m, t.len() as u32, false).unwrap().start, 4);
}

#[test]
fn marks_json_has_the_draft_field_names() {
    let t = "dan";
    let m = &marks(
        t,
        &verdicts(&[("dan", "dann")]),
        &Findings::new(),
        None,
        false,
    )[0];
    let v = serde_json::to_value(m).unwrap();
    assert_eq!(
        v,
        serde_json::json!({"start": 0, "end": 3, "word": "dan", "art": "wort", "frage": "", "right": "dann"})
    );
}

#[test]
fn the_case_from_the_test_page() {
    // Testliste 5, 9: "dan" and "Stopuhr" red, "was essen" gets two marks without AI.
    let t = "Die Zeit haben wir dan mit der Stopuhr gemesen.\n\nwas essen";
    let mut v = all_ok(t);
    v.insert("dan".into(), "dann".into());
    v.insert("Stopuhr".into(), "Stoppuhr".into());
    v.insert("gemesen".into(), "gemessen".into());
    let got: Vec<(String, Klasse)> = marks(t, &v, &Findings::new(), None, true)
        .into_iter()
        .map(|m| (m.word, m.art.klasse()))
        .collect();
    assert_eq!(
        got,
        [
            ("dan".to_string(), Klasse::Falsch),
            ("Stopuhr".to_string(), Klasse::Falsch),
            ("gemesen".to_string(), Klasse::Falsch),
            ("was".to_string(), Klasse::Grammatik),
            ("essen".to_string(), Klasse::Zeichen),
        ]
    );
}

#[test]
fn count_words_numbers_and_hyphens_not_formulas_code_links() {
    let c = count("# Titel\n\nDas ist ein well-known Test am 3. Mai, $E=mc^2$ und `code` https://a.de.\n\n- Punkt eins");
    // Titel Das ist ein well-known Test am 3 Mai und Punkt eins
    assert_eq!(
        c,
        Count {
            words: 12,
            without_references: 12
        }
    );
}

#[test]
fn count_without_references_section() {
    let t = "# Arbeit\n\n## Einleitung\nEins zwei drei.\n\n## Literaturverzeichnis\nMüller 2020 Titel.\n### Online\nSeite\n\n## Anhang\nvier fünf";
    // all: Arbeit Einleitung Eins zwei drei Literaturverzeichnis Müller 2020 Titel Online Seite Anhang vier fünf
    assert_eq!(
        count(t),
        Count {
            words: 14,
            without_references: 8
        }
    );
    // a heading inside a code block is no heading
    assert_eq!(
        count("Text\n```\n# Literatur\n```\nmehr").without_references,
        2
    );
    assert_eq!(
        count("Text.\n\n# References:\nA. Author").without_references,
        1
    );
}

#[test]
fn never_panics_on_mixed_text_and_any_cursor() {
    // Each call runs on every keystroke; a panic would take the page down. Cheap fixed-seed walk.
    let pool = [
        "a",
        "Ü",
        "ß",
        "😀",
        "u\u{0308}",
        " ",
        "\n",
        ".",
        ",",
        " ,",
        "$",
        "$$",
        "`",
        "```",
        "\\(",
        "\\)",
        "\\alpha",
        "https://x.y",
        "# ",
        "- ",
        "1. ",
        "z.B.",
        "„",
        "“",
        "'",
        "-",
        "?",
        "!",
        ":",
        "\t",
        "3",
    ];
    let mut seed: u64 = 7;
    for _ in 0..400 {
        let mut t = String::new();
        for _ in 0..25 {
            seed = seed
                .wrapping_mul(6364136223846793005)
                .wrapping_add(1442695040888963407);
            t.push_str(pool[(seed >> 33) as usize % pool.len()]);
        }
        let n = t.encode_utf16().count() as u32;
        let v = all_ok(&t);
        for c in [None, Some(0), Some(n / 2), Some(n)] {
            let ms = marks(&t, &v, &Findings::new(), c, c.is_none());
            for m in &ms {
                assert!(m.start <= m.end && m.end <= n);
            }
            let _ = (
                pending_words(&t, &Verdicts::new(), c),
                sentences(&t, c, true),
                count(&t),
            );
        }
    }
}

#[test]
fn findings_out_of_range_are_dropped_without_panic() {
    let t = "Hallo Welt.";
    let f = |at, len| -> Findings {
        [(
            t.to_string(),
            vec![Finding {
                at,
                len,
                word: "x".into(),
                art: Art::Grammatik,
                frage: "?".into(),
                right: "y".into(),
                nach: None,
            }],
        )]
        .into()
    };
    assert!(marks(t, &all_ok(t), &f(u32::MAX, 5), None, true).is_empty());
    assert!(marks(t, &all_ok(t), &f(4, u32::MAX), None, true).len() == 1);
    assert!(marks(t, &all_ok(t), &f(40, 2), None, true).is_empty());
}

#[test]
fn years_split_ordinals_and_single_letters_do_not_quotes_end_too() {
    assert_eq!(
        sents("Das war 2020. danach kam es.", None, false),
        [s("Das war 2020.", true), s("danach kam es.", true)]
    );
    assert_eq!(
        rules("Das war 2020. danach kam es.", None, true),
        [r("danach", Art::Gross, "Danach")]
    );
    assert_eq!(
        sents("Am 3. Mai kam es.", None, false),
        [s("Am 3. Mai kam es.", true)]
    );
    // decided: a single letter with a dot stays an abbreviation (initials, "A. Einstein")
    assert_eq!(
        sents("Siehe Plan B. Dann gut.", None, false),
        [s("Siehe Plan B. Dann gut.", true)]
    );
    assert_eq!(
        sents("Er sagt: \"Hi.\" dann geht er.", None, false),
        [s("Er sagt: \"Hi.\"", true), s("dann geht er.", true)]
    );
    assert_eq!(
        sents("Er sagt „gut.“ Dann", None, false),
        [s("Er sagt „gut.“", true), s("Dann", false)]
    );
}

#[test]
fn table_rows_are_no_sentences() {
    assert!(rules("| a | b |\n|---|---|\n| eins | zwei |\n", None, true).is_empty());
}

#[test]
fn decimal_numbers_count_as_one_word() {
    assert_eq!(count("Es sind 3,5 m und 3.14 rad, also 2, 3.").words, 10);
}

// --- Wortliste (K2) ---

fn liste(words: &[&str]) -> Wortliste {
    let bytes = Wortliste::bauen(words.iter().map(|w| w.to_string())).unwrap();
    Wortliste::aus_bytes(bytes).unwrap()
}

/// The draft's test words (`index.html`, the small list) plus a few neighbours that must lose.
fn deutsch() -> Wortliste {
    liste(&[
        "die",
        "Zeit",
        "haben",
        "wir",
        "dann",
        "den",
        "an",
        "mit",
        "der",
        "Stoppuhr",
        "Uhr",
        "gemessen",
        "gewesen",
        "vielleicht",
        "Standard",
        "Straße",
        "Strafe",
        "Maße",
        "Masse",
        "Physik",
        "Vorlesung",
        "Mail",
        "geht",
        "receive",
        "relieve",
        "don't",
        "DNA",
    ])
}

const SZ: Schreibung = Schreibung::Eszett;
const SS: Schreibung = Schreibung::Ss;

#[test]
fn wortliste_build_ignores_order_flags_duplicates_and_comments() {
    let l = liste(&[
        "Zeit/N",
        "  dann ",
        "dann",
        "# Kommentar",
        "",
        "zwei Wörter",
    ]);
    assert_eq!(l.len(), 2);
    assert!(l.kennt("Zeit", SZ));
    assert!(l.kennt("dann", SZ));
    assert!(Wortliste::aus_bytes(b"kein fst".to_vec()).is_err());
}

#[test]
fn wortliste_knows_sentence_start_capitals_and_nfc() {
    let l = deutsch();
    assert!(l.kennt("Die", SZ), "sentence start");
    assert!(l.kennt("ZEIT", SZ));
    assert!(l.kennt("DNA", SZ));
    assert!(!l.kennt("zeit", SZ), "a noun in lower case is wrong");
    assert!(!l.kennt("dan", SZ));
    // A decomposed umlaut (NFD) is the same word.
    assert!(liste(&["Brücke"]).kennt("Bru\u{308}cke", SZ));
}

#[test]
fn wortliste_hyphen_and_apostrophe() {
    let l = deutsch();
    assert!(l.kennt("Physik-Vorlesung", SZ));
    assert!(l.kennt("E-Mail", SZ), "single letters count as known");
    assert!(!l.kennt("Fysik-Vorlesung", SZ));
    assert!(l.kennt("geht's", SZ));
    assert!(l.kennt("geht’s", SZ), "typographic apostrophe");
    assert!(l.kennt("don’t", SZ));
}

#[test]
fn wortliste_suggests_the_usual_slip() {
    let l = deutsch();
    assert_eq!(l.vorschlag("dan", SZ).as_deref(), Some("dann"));
    assert_eq!(l.vorschlag("Stopuhr", SZ).as_deref(), Some("Stoppuhr"));
    assert_eq!(l.vorschlag("gemesen", SZ).as_deref(), Some("gemessen"));
    assert_eq!(l.vorschlag("vieleicht", SZ).as_deref(), Some("vielleicht"));
    assert_eq!(l.vorschlag("Standart", SZ).as_deref(), Some("Standard"));
    assert_eq!(l.vorschlag("recieve", SZ).as_deref(), Some("receive"));
    assert_eq!(
        l.vorschlag("Gemesen", SZ).as_deref(),
        Some("Gemessen"),
        "sentence start"
    );
    assert_eq!(l.vorschlag("stoppuhr", SZ).as_deref(), Some("Stoppuhr"));
    assert_eq!(l.vorschlag("Quantenchromodynamik", SZ), None);
}

#[test]
fn wortliste_eszett_or_ss() {
    let l = deutsch();
    assert!(l.kennt("Straße", SZ));
    assert!(!l.kennt("Strasse", SZ));
    assert_eq!(l.vorschlag("Strasse", SZ).as_deref(), Some("Straße"));
    assert!(l.kennt("Strasse", SS));
    assert!(!l.kennt("Straße", SS), "no ß in Swiss spelling");
    assert_eq!(l.vorschlag("Straße", SS).as_deref(), Some("Strasse"));
    assert_eq!(l.vorschlag("Strase", SS).as_deref(), Some("Strasse"));
    // Both are words: „Masse“ and „Maße“.
    assert!(l.kennt("Masse", SZ));
    assert!(l.kennt("Masse", SS));
}

#[test]
fn wortliste_verdicts_with_own_words() {
    let l = deutsch();
    let eigene: std::collections::HashSet<String> = [normal(" Schrödinger ")].into();
    let words = ws("Die Zeit haben wir dan mit der Stopuhr gemesen. Schrödinger Xyzzyqq");
    let v = l.urteile(&words, &eigene, SZ);
    assert_eq!(v["Zeit"], "Zeit");
    assert_eq!(v["dan"], "dann");
    assert_eq!(v["Stopuhr"], "Stoppuhr");
    assert_eq!(v["Schrödinger"], "Schrödinger");
    assert_eq!(
        v["Xyzzyqq"], "",
        "unknown without a near word: a mark without a solution"
    );
    let m = marks(
        "Die Zeit haben wir dan mit der Stopuhr gemesen.",
        &v,
        &Findings::new(),
        None,
        true,
    );
    let marked: Vec<_> = m
        .iter()
        .map(|m| (m.word.as_str(), m.right.as_str()))
        .collect();
    assert!(marked.contains(&("dan", "dann")));
    assert!(marked.contains(&("gemesen", "gemessen")));
}

/// With the real list (`scripts/wortliste/laden.sh`): WORTLISTE=<path to wortliste.fst>
/// cargo test -p lern-core --release -- --ignored wortliste_echt --nocapture
#[test]
#[ignore = "needs the downloaded word list"]
fn wortliste_echt() {
    let path = std::env::var("WORTLISTE").expect("WORTLISTE=<path to wortliste.fst>");
    let l = Wortliste::laden(std::path::Path::new(&path)).unwrap();
    for w in [
        "Die",
        "Zeit",
        "Schrödingergleichung",
        "Stoppuhr",
        "gemessen",
        "Impuls",
        "Wellenfunktion",
        "receive",
        "measurement",
        "don't",
        "Physik-Vorlesung",
        "Straße",
    ] {
        assert!(l.kennt(w, SZ), "{w} should be known");
    }
    let start = std::time::Instant::now();
    for (typo, right) in [
        ("dan", "dann"),
        ("Stopuhr", "Stoppuhr"),
        ("gemesen", "gemessen"),
        ("vieleicht", "vielleicht"),
        ("Standart", "Standard"),
        ("recieve", "receive"),
        ("Strasse", "Straße"),
        ("wiederum", "wiederum"),
        ("Wiederstand", "Widerstand"),
        ("seperate", "separate"),
        ("Rythmus", "Rhythmus"),
        ("Beschleunigng", "Beschleunigung"),
        ("Geschwindikeit", "Geschwindigkeit"),
        ("Energieerhaltng", "Energieerhaltung"),
        ("Messwerd", "Messwert"),
        ("ausserdem", "außerdem"),
        ("warscheinlich", "wahrscheinlich"),
    ] {
        let got = if l.kennt(typo, SZ) {
            typo.to_string()
        } else {
            l.vorschlag(typo, SZ).unwrap_or_default()
        };
        println!("{typo} -> {got}");
        assert_eq!(got, right, "{typo}");
    }
    println!("{:?} for the suggestions", start.elapsed());
}

#[test]
fn the_ai_reads_only_finished_sentences_with_right_words_and_never_twice() {
    let t = "Die Zeit ist dann gemessen. Die Zeit ist dan gemessen. Die Zeit ist dann gemessen. Noch am Schreiben";
    let mut v = all_ok(t);
    v.insert("dan".into(), "dann".into());
    let f = Findings::new();
    let fragen = |f: &Findings, liste: bool| -> Vec<String> {
        sentences_to_ask(t, &v, f, None, false, liste)
            .into_iter()
            .map(|s| s.text)
            .collect()
    };
    // The wrong word holds its sentence back, the same text is asked once, the unfinished one waits.
    assert_eq!(fragen(&f, true), ["Die Zeit ist dann gemessen."]);
    // Without a word list no word is judged, so no word holds anything back.
    assert_eq!(fragen(&f, false).len(), 2);
    // Asked once, also when the answer was „fine“ (an empty list): not again.
    let mut f = Findings::new();
    f.insert("Die Zeit ist dann gemessen.".into(), vec![]);
    assert!(fragen(&f, true).is_empty());
    // A sentence whose words are not judged yet waits.
    assert!(sentences_to_ask(t, &Verdicts::new(), &Findings::new(), None, true, true).is_empty());
}

#[test]
fn a_sentence_that_leans_on_the_one_before_is_found_after_a_move() {
    let text = "Wir messen die Zeit. Daher ist der Wert klein. Die Messung lief zwei Stunden.";
    // The place inside the second sentence: its first word leans.
    let a = connectors_at(text, &[25]);
    assert_eq!(a.len(), 1);
    assert_eq!(a[0].wort, "Daher");
    assert_eq!(
        &text[a[0].at as usize..(a[0].at + a[0].len) as usize],
        "Daher"
    );
    // A sentence that stands alone, or a place twice: nothing, or once.
    assert!(connectors_at(text, &[0, 50]).is_empty());
    assert_eq!(connectors_at(text, &[22, 30]).len(), 1);
    // Umlauts before it count in UTF-16, not bytes.
    let u = "Größe prüfen wir. Deshalb gilt es.";
    let b = connectors_at(u, &[20]);
    assert_eq!(b[0].at, 18);
}

fn replace16(t: &str, m: &Mark) -> String {
    let mut u: Vec<u16> = t.encode_utf16().collect();
    let rep: Vec<u16> = m.right.encode_utf16().collect();
    u.splice(m.start as usize..m.end as usize, rep);
    String::from_utf16(&u).unwrap()
}

#[test]
fn markdown_note_produces_no_false_positives() {
    let note = "\
---
id: 01JXYZ00000000000000000000
tags: [physik, mechanik]
---

# Überschrift

## Unterüberschrift

Kapitel
=======

Das ist **Fett**, *Kursiv*, _Unterstrich_, __Doppelt__, ~~Gestrichen~~ und ==Markiert==.
Das ist **wichtig.** *Achtung!* _Wirklich?_ ==Genau.== **Hinweis:**
Inline `let foo_bar = 42;` und ``foo ` bar`` sowie $E=mc^2$, \\(a+b\\), \\[c+d\\] und 100\\$.

$$
\\int_0^\\infty f(x)\\,dx
$$

```rust
fn main() {
    let fehler_wort = \"xyzzy\";
}
```

~~~python
def fehler_func():
    return None
~~~

Siehe [Link](https://example.com), [Kraft](https://de.wikipedia.org/wiki/Kraft_(Physik)), [Datei](./ordner/notiz_1.md), [Anker](#mein-abschnitt), [Mail](mailto:test@example.com) und [Verweis][ref-1].
Außerdem [[01ABC-mein-slug]] und [[01ABC-mein-slug|Anzeige]] sowie H<sub>2</sub>O<br>.

![Diagramm](anhang/abb_1.png)
![[diagramm_01.png]]

[ref-1]: https://example.com \"Titel\"

> Ein Zitat mit **Betonung.**
> # Zitat-Titel
> - Zitat-Punkt
> [!NOTE] Hinweis

- Punkt eins
* Punkt zwei mit `inline_code`
+ Punkt drei
1. Erster Punkt
- [ ] Aufgabe offen
- [x] Aufgabe erledigt.

---

***

| Spalte A | Spalte B |
| --- | --- |
| Wert | Zahl |

Begriff | Einheit
--- | ---
Kraft | Newton

<!-- TODO: komisches_kommentar_wort -->
";
    // Dictionary contains ONLY the genuine prose words — none of the Markdown/code/URL/HTML tokens.
    let prose = [
        "Überschrift",
        "Unterüberschrift",
        "Kapitel",
        "Das",
        "ist",
        "Fett",
        "Kursiv",
        "Unterstrich",
        "Doppelt",
        "Gestrichen",
        "und",
        "Markiert",
        "wichtig",
        "Achtung",
        "Wirklich",
        "Genau",
        "Hinweis",
        "Inline",
        "sowie",
        "Siehe",
        "Link",
        "Kraft",
        "Datei",
        "Anker",
        "Mail",
        "Verweis",
        "Außerdem",
        "Anzeige",
        "Ein",
        "Zitat",
        "mit",
        "Betonung",
        "Zitat-Titel",
        "Zitat-Punkt",
        "Punkt",
        "eins",
        "zwei",
        "drei",
        "Erster",
        "Aufgabe",
        "offen",
        "erledigt",
        "Spalte",
        "Wert",
        "Zahl",
        "Begriff",
        "Einheit",
        "Newton",
    ];
    let l = liste(&prose);
    let offen = pending_words(note, &Verdicts::new(), None);
    let urteile = l.urteile(&offen, &Default::default(), SZ);
    let ms = marks(note, &urteile, &Findings::new(), None, true);
    assert!(ms.is_empty(), "Fehlalarme auf Markdown-Notiz: {ms:#?}");
}

#[test]
fn markdown_typos_keep_exact_offsets_and_preserve_syntax_on_replace() {
    let cases = [
        (
            "# Übreschrift",
            "Übreschrift",
            "Überschrift",
            "# Überschrift",
        ),
        (
            "😀 Das ist **Froschungfrage**.",
            "Froschungfrage",
            "Forschungsfrage",
            "😀 Das ist **Forschungsfrage**.",
        ),
        (
            "Das ist *Froschungfrage*.",
            "Froschungfrage",
            "Forschungsfrage",
            "Das ist *Forschungsfrage*.",
        ),
        (
            "Das ist _Froschungfrage_.",
            "Froschungfrage",
            "Forschungsfrage",
            "Das ist _Forschungsfrage_.",
        ),
        (
            "Das ist ~~Froschungfrage~~.",
            "Froschungfrage",
            "Forschungsfrage",
            "Das ist ~~Forschungsfrage~~.",
        ),
        (
            "Das ist ==Froschungfrage==.",
            "Froschungfrage",
            "Forschungsfrage",
            "Das ist ==Forschungsfrage==.",
        ),
        (
            "- Froschungfrage",
            "Froschungfrage",
            "Forschungsfrage",
            "- Forschungsfrage",
        ),
        (
            "- [ ] Froschungfrage",
            "Froschungfrage",
            "Forschungsfrage",
            "- [ ] Forschungsfrage",
        ),
        (
            "> Froschungfrage.",
            "Froschungfrage",
            "Forschungsfrage",
            "> Forschungsfrage.",
        ),
        (
            "Siehe [Froschungfrage](https://example.com).",
            "Froschungfrage",
            "Forschungsfrage",
            "Siehe [Forschungsfrage](https://example.com).",
        ),
        (
            "Siehe [[01ABC-ziel|Froschungfrage]].",
            "Froschungfrage",
            "Forschungsfrage",
            "Siehe [[01ABC-ziel|Forschungsfrage]].",
        ),
        (
            "| Froschungfrage | Wert |",
            "Froschungfrage",
            "Forschungsfrage",
            "| Forschungsfrage | Wert |",
        ),
    ];
    for (input, wrong, right, want) in cases {
        let mut v = all_ok(input);
        v.insert(wrong.into(), right.into());
        let ms = marks(input, &v, &Findings::new(), None, true);
        assert_eq!(ms.len(), 1, "input={input:?}, marks={ms:?}");
        assert_eq!(ms[0].art, Art::Wort, "input={input:?}");
        assert_eq!(slice16(input, ms[0].start, ms[0].end), wrong);
        assert_eq!(replace16(input, &ms[0]), want);
    }
}

#[test]
fn markdown_rules_preserve_syntax_and_split_sentences_correctly() {
    // Link destination must not swallow the sentence-ending dot.
    assert_eq!(
        sents(
            "Siehe [Beispiel](https://example.com). Danach weiter.",
            None,
            false
        ),
        [
            s("Siehe [Beispiel](https://example.com).", true),
            s("Danach weiter.", true),
        ]
    );
    // Bold sentence end splits cleanly and lowercase start after it is caught.
    assert_eq!(
        sents("Er sagt **das ist gut.** danach gehen wir.", None, false),
        [
            s("Er sagt **das ist gut.**", true),
            s("danach gehen wir.", true),
        ]
    );
    assert_eq!(
        rules("Er sagt **das ist gut.** danach gehen wir.", None, true),
        [r("danach", Art::Gross, "Danach")]
    );
    // Lowercase sentence start inside formatting or blockquote preserves markers.
    for (input, want) in [
        ("**klein** am Anfang.", "**Klein** am Anfang."),
        ("> klein am Anfang.", "> Klein am Anfang."),
        ("Das ist **wichtig**", "Das ist **wichtig.**"),
    ] {
        let ms = marks(input, &all_ok(input), &Findings::new(), None, true);
        assert_eq!(ms.len(), 1, "input={input:?}, ms={ms:?}");
        assert_eq!(replace16(input, &ms[0]), want, "input={input:?}");
    }
    // No false positives on valid Markdown constructs.
    for ok in [
        "Das ist **wichtig.**",
        "Das ist [ein Link](https://example.com)",
        "- $x$ ist klein.",
        "```rust\nfn unclosed_while_typing() { let foo_bar = 1; }",
        "Siehe [mein Link](https://example.com) , oder?",
    ] {
        assert!(
            rules(ok, None, true).is_empty(),
            "unexpected rules for {ok:?}: {:?}",
            rules(ok, None, true)
        );
    }
    assert!(ws("```rust\nfn unclosed_while_typing() { let foo_bar = 1; }").is_empty());
}

#[test]
fn markdown_fences_footnotes_links_tables_and_callouts_handle_edge_cases() {
    // Closing code fence must have only optional whitespace/CR on its line (no trailing info).
    assert_eq!(
        ws("```markdown\n```beispiel\nlet xyzzy_code = 1;\n```\nDanach Stopuhr."),
        ["Danach", "Stopuhr"]
    );
    assert_eq!(
        ws("```markdown\n``` beispiel\nlet xyzzy_code = 1;\n```\nDanach Stopuhr."),
        ["Danach", "Stopuhr"]
    );
    assert!(ws("```markdown\n```beispiel\nlet xyzzy_code = 1;").is_empty());
    assert_eq!(
        ws("~~~markdown\n~~~info\nlet xyzzy_code = 1;\n~~~\nDanach Stopuhr."),
        ["Danach", "Stopuhr"]
    );
    assert_eq!(
        ws("```rust\r\nlet xyzzy_code = 1;\r\n```  \r\nStopuhr."),
        ["Stopuhr"]
    );

    // Unclosed inline `>= 3` backticks stop at the next blank line (LF and CRLF) and never invert blocks.
    let unclosed_lf = "Tipp: ```beispiel\n\nHier steht eine echte Stopuhr.\n\n```rust\nlet xyzzy = 1;\n```\nEnde.";
    let got_lf = ws(unclosed_lf);
    assert!(got_lf.contains(&"Stopuhr".to_string()), "{got_lf:?}");
    assert!(got_lf.contains(&"Ende".to_string()), "{got_lf:?}");
    assert!(!got_lf.contains(&"xyzzy".to_string()), "{got_lf:?}");
    let unclosed_crlf = unclosed_lf.replace('\n', "\r\n");
    assert_eq!(ws(&unclosed_crlf), got_lf);
    // Closed multi-line inline ``` within one paragraph still masks its content.
    assert_eq!(
        ws("Tipp: ```zeile_eins\nzeile_zwei``` danach."),
        ["Tipp", "danach"]
    );

    // Footnotes: inline ref, ref followed by [ref]: url on same line, and footnote definition prose.
    assert_eq!(
        ws("Das ist wichtig[^1] und richtig."),
        ["Das", "ist", "wichtig", "und", "richtig"]
    );
    assert_eq!(
        ws("[^1] verweist auf [ref]: https://example.com"),
        ["verweist", "auf", "ref"]
    );
    assert_eq!(
        sents("[^1]: klein am Anfang.", None, true),
        [s("klein am Anfang.", true)]
    );
    let fn_input = "[^1]: klein am Anfang.";
    let fn_ms = marks(fn_input, &all_ok(fn_input), &Findings::new(), None, true);
    assert_eq!(fn_ms.len(), 1, "{fn_ms:?}");
    assert_eq!(replace16(fn_input, &fn_ms[0]), "[^1]: Klein am Anfang.");
    assert_eq!(
        sents("[^1]: $x$ ist klein.", None, true),
        [s("$x$ ist klein.", true)]
    );
    assert!(rules("[^1]: $x$ ist klein.", None, true).is_empty());

    // Abbreviations inside links / wikilinks / bold links must not split sentences.
    for abbr_case in [
        "Siehe [Abb.](https://example.com) zeigt das.",
        "Das ist [[01ABC-slug|z.B.]] gut.",
        "Das ist **[Abb.](https://example.com)** zeigt das.",
    ] {
        assert_eq!(
            sents(abbr_case, None, false),
            [s(abbr_case, true)],
            "{abbr_case:?}"
        );
        assert!(
            rules(abbr_case, None, true).is_empty(),
            "{abbr_case:?}: {:?}",
            rules(abbr_case, None, true)
        );
    }
    assert!(rules("Siehe **[Satz.](https://example.com)**", None, true).is_empty());

    // Rule a) must never mark hidden Markdown syntax wrapped in inline emphasis.
    for no_rule_a in [
        "Siehe **[Link](https://example.com)**",
        "Siehe **[Link](https://example.com/a_b)**",
        "Siehe **[[01ABC-slug|Begriff]]**",
        "Das ist **`code`**",
        "Das ist **$E=mc^2$**",
    ] {
        assert!(
            rules(no_rule_a, None, true).is_empty(),
            "{no_rule_a:?}: {:?}",
            rules(no_rule_a, None, true)
        );
    }

    // Link reference definition vs prose `[Hinweis]: ...`.
    assert_eq!(
        ws("[Hinweis]: Bitte Stopuhr messen."),
        ["Hinweis", "Bitte", "Stopuhr", "messen"]
    );
    assert_eq!(count("[Hinweis]: Bitte Stopuhr messen.").words, 4);
    assert!(ws("[ref-1]: https://example.com \"Titel\"").is_empty());
    assert!(ws("[ref-2]: <https://example.com/a b> 'Titel'").is_empty());

    // Table detection respects blockquote depth and does not swallow prose outside the quote.
    assert_eq!(
        sents(
            "> A | B\n> --- | ---\nDer Wert |x| ist positiv.",
            None,
            true
        ),
        [s("Der Wert |x| ist positiv.", true)]
    );
    assert_eq!(
        sents("> A | B\n> --- | ---\n> 1 | 2\nDanach normal.", None, true),
        [s("Danach normal.", true)]
    );

    // Callout marker requires a non-empty single-token type (no spaces inside `[!...]`).
    assert_eq!(
        ws("> [!Hinweis auf X] Stopuhr."),
        ["Hinweis", "auf", "Stopuhr"]
    );
    assert_eq!(
        sents("> [!Hinweis auf X] Stopuhr.", None, true),
        [s("[!Hinweis auf X] Stopuhr.", true)]
    );
    assert_eq!(
        sents("> [!NOTE] Titel\n> Inhalt.", None, true),
        [s("Inhalt.", true)]
    );
}

#[test]
fn markdown_ai_findings_cannot_flag_or_corrupt_syntax() {
    let text =
        "Wir nutzen **das Ergebnis** und `code` aus [Kapitel](https://example.com) sowie $E=mc^2$.";
    let sent = &sentences(text, None, true)[0];
    let u = Units::new(&sent.text);
    let make = |needle: &str, art: Art, right: &str| {
        let b = sent.text.find(needle).unwrap();
        Finding {
            at: u.u16(b),
            len: needle.encode_utf16().count() as u32,
            word: needle.into(),
            art,
            frage: "Hinweis".into(),
            right: right.into(),
            nach: None,
        }
    };
    let f: Findings = [(
        sent.text.clone(),
        vec![
            // Must be dropped: strips **, targets code/link/math/bare markers.
            make("**das Ergebnis**", Art::Zeichen, "das Ergebnis"),
            make("`code`", Art::Zeichen, "code"),
            make("https://example.com", Art::Zeichen, "example"),
            make("$E=mc^2$", Art::Zeichen, "E=mc^2"),
            make("**", Art::Zeichen, ""),
            // Must be kept: prose inside **...** without touching markers.
            make("das Ergebnis", Art::Grammatik, "dem Ergebnis"),
        ],
    )]
    .into();
    let ms = marks(text, &all_ok(text), &f, None, true);
    assert_eq!(ms.len(), 1, "{ms:?}");
    assert_eq!(ms[0].word, "das Ergebnis");
    assert_eq!(
        replace16(text, &ms[0]),
        "Wir nutzen **dem Ergebnis** und `code` aus [Kapitel](https://example.com) sowie $E=mc^2$."
    );
}

#[test]
fn never_panics_on_malformed_or_half_typed_markdown() {
    let pool = [
        "Wort",
        "Übung",
        "😀",
        " ",
        "\n",
        "**",
        "*",
        "_",
        "~~",
        "==",
        "> ",
        "# ",
        "- ",
        "- [ ] ",
        "1. ",
        "|",
        "---",
        "===",
        "```",
        "~~~",
        "`",
        "``",
        "[",
        "](",
        ")",
        "[[",
        "]]",
        "![",
        "![[",
        "[^1]",
        "<!--",
        "-->",
        "<br>",
        "<https://a.de>",
        "$",
        "$$",
        "\\",
        "\\$",
        ".",
        ",",
    ];
    let mut seed: u64 = 42;
    for _ in 0..300 {
        let mut t = String::new();
        for _ in 0..30 {
            seed = seed
                .wrapping_mul(6364136223846793005)
                .wrapping_add(1442695040888963407);
            t.push_str(pool[(seed >> 33) as usize % pool.len()]);
        }
        let n = t.encode_utf16().count() as u32;
        let v = all_ok(&t);
        for c in [None, Some(0), Some(n / 2), Some(n)] {
            let ms = marks(&t, &v, &Findings::new(), c, c.is_none());
            for m in &ms {
                assert!(m.start <= m.end && m.end <= n);
            }
            let _ = (words(&t), sentences(&t, c, true), count(&t));
        }
    }
}
