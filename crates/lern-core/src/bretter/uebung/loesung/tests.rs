use super::*;
use crate::loesungsblatt::kern::naechste_stufe;

/// The answer of a preparation: the plan, then the solution as data.
pub(in crate::bretter::uebung) const ANTWORT: &str = "Titel: Blatt 5\n\
    1. Aufgabe 1: Isotherme Expansion\n   - a) Zeige die Relation\n   - b) Berechne ΔS\n\
    2. Aufgabe 2: Carnot\n\n\
    Aufgabe 1: n = 1 mol, T = 300 K; Hinweis vom Blatt: Maxwell. Theorie: Skriptum S. 12\n\
    Aufgabe 2: keine Angaben. Theorie: S. 20\n\
    ```loesung\n\
    {\"sprache\": \"de\", \"abschnitte\": [\
    {\"aufgabe\": \"1\", \"teil\": \"a)\", \"art\": \"gegeben\", \"zeilen\": [\
      {\"art\": \"formel\", \"formel\": \"$n = 1\\\\,\\\\mathrm{mol}$\", \"schicht\": \"ansatz\"}]},\
    {\"aufgabe\": \"1\", \"teil\": \"a\", \"art\": \"schritt\", \"titel\": \"Maxwell\", \"zeilen\": [\
      {\"art\": \"formel\", \"formel\": \"$dF = -S\\\\,dT - p\\\\,dV$\", \"schicht\": \"ansatz\"},\
      {\"art\": \"kette\", \"formeln\": [\"$a = b$\", \"$b = c$\"], \"schicht\": \"zwischen\"},\
      {\"art\": \"formel\", \"formel\": \"$c = d$\", \"schicht\": \"zwischen\"},\
      {\"art\": \"ergebnis\", \"formel\": \"$\\\\left(\\\\frac{\\\\partial S}{\\\\partial V}\\\\right)_T = \\\\left(\\\\frac{\\\\partial p}{\\\\partial T}\\\\right)_V$\", \"stufe\": \"schluss\", \"schicht\": \"ergebnis\"}]},\
    {\"aufgabe\": \"1\", \"teil\": \"b\", \"art\": \"schritt\", \"titel\": \"Entropie\", \"zeilen\": [\
      {\"art\": \"formel\", \"formel\": \"$\\\\Delta S = nR \\\\ln 2$\", \"schicht\": \"ansatz\"},\
      {\"art\": \"ergebnis\", \"formel\": \"$\\\\Delta S = 5{,}76\\\\,\\\\mathrm{J/K}$\", \"stufe\": \"schluss\", \"schicht\": \"ergebnis\"}]},\
    {\"aufgabe\": \"2\", \"art\": \"schritt\", \"titel\": \"Carnot\", \"zeilen\": [\
      {\"art\": \"ergebnis\", \"formel\": \"$\\\\eta = 1 - T_2/T_1$\", \"stufe\": \"schluss\", \"schicht\": \"ergebnis\"}]}\
    ]}\n\
    ```\n";

#[test]
fn the_solution_is_read_out_of_the_answer_every_line_covered() {
    let v = aus(ANTWORT).unwrap().unwrap();
    assert_eq!(v.sprache, Sprache::De);
    assert_eq!(v.abschnitte.len(), 4);
    // „a)“ is the letter `a`, as the plan's parts are read.
    assert_eq!(v.abschnitte[0].teil.as_deref(), Some("a"));
    let zeilen: Vec<&Zeile> = v.abschnitte.iter().flat_map(|a| &a.zeilen).collect();
    assert!(zeilen
        .iter()
        .all(|z| z.verdeckt && z.fassung.herkunft == Herkunft::Vorbereitet && z.schicht.is_some()));
    // The plan reader never sees the block.
    let ohne_block = ohne(ANTWORT);
    assert!(!ohne_block.contains("loesung") && ohne_block.contains("Aufgabe 2: keine Angaben"));
    // No block: no solution, as before LZ1.
    assert_eq!(aus("Titel: x\n1. Aufgabe 1").unwrap(), None);
}

#[test]
fn a_solution_that_does_not_hold_is_refused_with_the_reason() {
    let kaputt = "```loesung\n{\"sprache\": \"de\", \"abschnitte\": [}\n```";
    let err = aus(kaputt).unwrap_err();
    assert!(err.contains("kein gültiges JSON"), "{err}");
    assert!(!err.contains('`'), "{err}");
    // A formula without `$…$` breaks the rules of the sheet.
    let ohne_dollar = "```loesung\n{\"sprache\": \"de\", \"abschnitte\": [{\"aufgabe\": \"1\", \
        \"art\": \"schritt\", \"titel\": \"x\", \"zeilen\": [{\"art\": \"ergebnis\", \
        \"formel\": \"E = 0\", \"stufe\": \"schluss\", \"schicht\": \"ergebnis\"}]}]}\n```";
    let err = aus(ohne_dollar).unwrap_err();
    assert!(!err.contains('`'), "{err}");
    // Every part ends in exactly one final value.
    let ohne_schluss = "```loesung\n{\"sprache\": \"de\", \"abschnitte\": [{\"aufgabe\": \"1\", \
        \"art\": \"schritt\", \"titel\": \"x\", \"zeilen\": [{\"art\": \"formel\", \
        \"formel\": \"$E = 0$\", \"schicht\": \"ansatz\"}]}]}\n```";
    let err = aus(ohne_schluss).unwrap_err();
    assert!(
        err.contains("Aufgabe 1") && err.contains("keinen Schlusswert"),
        "{err}"
    );
    assert!(!err.contains('`'), "{err}");
}

#[test]
fn shared_header_section_without_teil_needs_no_final_value_when_subtasks_exist() {
    let mit_gemeinsamem_gegeben = "```loesung\n\
        {\"sprache\": \"de\", \"abschnitte\": [\
        {\"aufgabe\": \"1\", \"art\": \"gegeben\", \"zeilen\": [\
          {\"art\": \"formel\", \"formel\": \"$m = 2\\\\,\\\\mathrm{kg}$\", \"schicht\": \"ansatz\"}]},\
        {\"aufgabe\": \"1\", \"teil\": \"a\", \"art\": \"schritt\", \"titel\": \"Kraft\", \"zeilen\": [\
          {\"art\": \"ergebnis\", \"formel\": \"$F = 10\\\\,\\\\mathrm{N}$\", \"stufe\": \"schluss\", \"schicht\": \"ergebnis\"}]},\
        {\"aufgabe\": \"1\", \"teil\": \"b\", \"art\": \"schritt\", \"titel\": \"Arbeit\", \"zeilen\": [\
          {\"art\": \"ergebnis\", \"formel\": \"$W = 20\\\\,\\\\mathrm{J}$\", \"stufe\": \"schluss\", \"schicht\": \"ergebnis\"}]},\
        {\"aufgabe\": \"1\", \"teil\": \"c\", \"art\": \"schritt\", \"titel\": \"Leistung\", \"zeilen\": [\
          {\"art\": \"ergebnis\", \"formel\": \"$P = 5\\\\,\\\\mathrm{W}$\", \"stufe\": \"schluss\", \"schicht\": \"ergebnis\"}]},\
        {\"aufgabe\": \"2\", \"art\": \"schritt\", \"titel\": \"Impuls\", \"zeilen\": [\
          {\"art\": \"ergebnis\", \"formel\": \"$p = 4\\\\,\\\\mathrm{Ns}$\", \"stufe\": \"schluss\", \"schicht\": \"ergebnis\"}]}\
        ]}\n```";
    let v = aus(mit_gemeinsamem_gegeben).unwrap().unwrap();
    assert_eq!(v.abschnitte.len(), 5);
    assert_eq!(v.abschnitte[0].aufgabe.as_deref(), Some("1"));
    assert_eq!(v.abschnitte[0].teil, None);
    assert_eq!(v.abschnitte[1].teil.as_deref(), Some("a"));
    assert_eq!(v.abschnitte[2].teil.as_deref(), Some("b"));
    assert_eq!(v.abschnitte[3].teil.as_deref(), Some("c"));
    assert_eq!(v.abschnitte[4].aufgabe.as_deref(), Some("2"));
    assert_eq!(v.abschnitte[4].teil, None);
}

#[test]
fn shared_header_section_still_enforces_final_values_on_subtasks_and_rejects_header_final_value() {
    // Missing final value in sub-task b) is still refused cleanly without raw backticks.
    let fehlender_teil = "```loesung\n\
        {\"sprache\": \"de\", \"abschnitte\": [\
        {\"aufgabe\": \"1\", \"art\": \"gegeben\", \"zeilen\": [\
          {\"art\": \"formel\", \"formel\": \"$m = 2\\\\,\\\\mathrm{kg}$\", \"schicht\": \"ansatz\"}]},\
        {\"aufgabe\": \"1\", \"teil\": \"a\", \"art\": \"schritt\", \"titel\": \"Kraft\", \"zeilen\": [\
          {\"art\": \"ergebnis\", \"formel\": \"$F = 10\\\\,\\\\mathrm{N}$\", \"stufe\": \"schluss\", \"schicht\": \"ergebnis\"}]},\
        {\"aufgabe\": \"1\", \"teil\": \"b\", \"art\": \"schritt\", \"titel\": \"Arbeit\", \"zeilen\": [\
          {\"art\": \"formel\", \"formel\": \"$W = F\\\\,s$\", \"schicht\": \"ansatz\"}]}\
        ]}\n```";
    let err = aus(fehlender_teil).unwrap_err();
    assert!(
        err.contains("Aufgabe 1 b)") && err.contains("keinen Schlusswert"),
        "{err}"
    );
    assert!(!err.contains('`'), "{err}");

    // A final value inside the shared header section (teil: None) while sub-tasks exist is refused.
    let schluss_im_kopf = "```loesung\n\
        {\"sprache\": \"de\", \"abschnitte\": [\
        {\"aufgabe\": \"1\", \"art\": \"gegeben\", \"zeilen\": [\
          {\"art\": \"ergebnis\", \"formel\": \"$m = 2\\\\,\\\\mathrm{kg}$\", \"stufe\": \"schluss\", \"schicht\": \"ergebnis\"}]},\
        {\"aufgabe\": \"1\", \"teil\": \"a\", \"art\": \"schritt\", \"titel\": \"Kraft\", \"zeilen\": [\
          {\"art\": \"ergebnis\", \"formel\": \"$F = 10\\\\,\\\\mathrm{N}$\", \"stufe\": \"schluss\", \"schicht\": \"ergebnis\"}]}\
        ]}\n```";
    let err = aus(schluss_im_kopf).unwrap_err();
    assert!(
        err.contains("Aufgabe 1") && err.contains("gemeinsamen Abschnitt"),
        "{err}"
    );
    assert!(!err.contains('`'), "{err}");

    // Multiple final values in one sub-task are refused without raw schema backticks.
    let doppelt = "```loesung\n\
        {\"sprache\": \"de\", \"abschnitte\": [\
        {\"aufgabe\": \"1\", \"teil\": \"a\", \"art\": \"schritt\", \"titel\": \"Kraft\", \"zeilen\": [\
          {\"art\": \"ergebnis\", \"formel\": \"$F_1 = 10\\\\,\\\\mathrm{N}$\", \"stufe\": \"schluss\", \"schicht\": \"ergebnis\"},\
          {\"art\": \"ergebnis\", \"formel\": \"$F_2 = 20\\\\,\\\\mathrm{N}$\", \"stufe\": \"schluss\", \"schicht\": \"ergebnis\"}]}\
        ]}\n```";
    let err = aus(doppelt).unwrap_err();
    assert!(
        err.contains("Aufgabe 1 a)") && err.contains("2 Schlusswerte"),
        "{err}"
    );
    assert!(!err.contains('`'), "{err}");

    // Task 2 without sub-tasks still requires its own final value even when Task 1 has sub-tasks.
    let zweite_ohne_schluss = "```loesung\n\
        {\"sprache\": \"de\", \"abschnitte\": [\
        {\"aufgabe\": \"1\", \"art\": \"gegeben\", \"zeilen\": [\
          {\"art\": \"formel\", \"formel\": \"$m = 2\\\\,\\\\mathrm{kg}$\", \"schicht\": \"ansatz\"}]},\
        {\"aufgabe\": \"1\", \"teil\": \"a\", \"art\": \"schritt\", \"titel\": \"Kraft\", \"zeilen\": [\
          {\"art\": \"ergebnis\", \"formel\": \"$F = 10\\\\,\\\\mathrm{N}$\", \"stufe\": \"schluss\", \"schicht\": \"ergebnis\"}]},\
        {\"aufgabe\": \"2\", \"art\": \"gegeben\", \"zeilen\": [\
          {\"art\": \"formel\", \"formel\": \"$v = 3\\\\,\\\\mathrm{m/s}$\", \"schicht\": \"ansatz\"}]}\
        ]}\n```";
    let err = aus(zweite_ohne_schluss).unwrap_err();
    assert!(
        err.contains("Aufgabe 2") && err.contains("keinen Schlusswert"),
        "{err}"
    );
    assert!(!err.contains('`'), "{err}");
}

#[test]
fn prepared_solution_preserves_script_source_and_page_on_given_formulas() {
    let mit_skript = "```loesung\n\
        {\"sprache\": \"en\", \"abschnitte\": [\
        {\"aufgabe\": \"1\", \"art\": \"gegeben\", \"zeilen\": [\
          {\"art\": \"formel\", \"formel\": \"$H = \\\\hbar\\\\omega a^\\\\dagger a + \\\\text{h.c.}$\", \
           \"schicht\": \"ansatz\", \"skript\": {\"quelle\": \"QM/Skriptum.pdf\", \"seite\": 42}}]},\
        {\"aufgabe\": \"1\", \"art\": \"schritt\", \"titel\": \"Result\", \"zeilen\": [\
          {\"art\": \"ergebnis\", \"formel\": \"$E_0 = 0$\", \"stufe\": \"schluss\", \"schicht\": \"ergebnis\"}]}\
        ]}\n```";
    let v = aus(mit_skript).unwrap().unwrap();
    let skript = v.abschnitte[0].zeilen[0]
        .fassung
        .skript
        .as_ref()
        .expect("skript source and page must be preserved on prepared formulas");
    assert_eq!(skript.quelle, "QM/Skriptum.pdf");
    assert_eq!(skript.seite, 42);

    // Invalid page 0 is rejected by sheet validation.
    let kaputt_seite = mit_skript.replace("\"seite\": 42", "\"seite\": 0");
    assert!(aus(&kaputt_seite).is_err());
}

#[test]
fn the_next_stage_is_the_run_of_covered_lines_of_one_layer_within_one_section() {
    let mut v = aus(ANTWORT).unwrap().unwrap();
    let refs = |a: &[Abschnitt]| -> Vec<Id> { naechste_stufe(&a.iter().collect::<Vec<_>>()) };
    let z0 = v.abschnitte[0].zeilen[0].id;
    let z1 = v.abschnitte[1].zeilen[0].id;
    let z2 = v.abschnitte[1].zeilen[1].id;
    let z3 = v.abschnitte[1].zeilen[2].id;
    // Given and the first line of the step are both `ansatz`, but in separate sections: never
    // uncovered together across the section boundary.
    assert_eq!(refs(&v.abschnitte[..2]), vec![z0]);
    v.abschnitte[0].zeilen[0].verdeckt = false;
    assert_eq!(refs(&v.abschnitte[..2]), vec![z1]);
    v.abschnitte[1].zeilen[0].verdeckt = false;
    assert_eq!(refs(&v.abschnitte[..2]), vec![z2, z3]);
    for a in &mut v.abschnitte[..2] {
        for z in &mut a.zeilen {
            z.verdeckt = false;
        }
    }
    assert!(refs(&v.abschnitte[..2]).is_empty());
}

#[test]
fn two_consecutive_step_sections_with_same_layer_do_not_spoiler_each_other() {
    let zwei_schritte = "```loesung\n\
        {\"sprache\": \"en\", \"abschnitte\": [\
        {\"aufgabe\": \"1\", \"teil\": \"a\", \"art\": \"schritt\", \"titel\": \"Mean field\", \"zeilen\": [\
          {\"art\": \"formel\", \"formel\": \"$\\\\langle E \\\\rangle = 0$\", \"schicht\": \"zwischen\"}]},\
        {\"aufgabe\": \"1\", \"teil\": \"a\", \"art\": \"schritt\", \"titel\": \"Square of the field\", \"zeilen\": [\
          {\"art\": \"formel\", \"formel\": \"$\\\\langle E^2 \\\\rangle = \\\\hbar\\\\omega$\", \"schicht\": \"zwischen\"},\
          {\"art\": \"ergebnis\", \"formel\": \"$\\\\Delta E = \\\\sqrt{\\\\hbar\\\\omega}$\", \"stufe\": \"schluss\", \"schicht\": \"ergebnis\"}]}\
        ]}\n```";
    let mut v = aus(zwei_schritte).unwrap().unwrap();
    let s1 = v.abschnitte[0].zeilen[0].id;
    let s2 = v.abschnitte[1].zeilen[0].id;
    let s3 = v.abschnitte[1].zeilen[1].id;
    fn abs(v: &Vorlage) -> Vec<&Abschnitt> {
        v.abschnitte.iter().collect()
    }

    // `naechste_stufe` opens only section 1 ("Mean field"), never section 2 ("Square of the field").
    assert_eq!(naechste_stufe(&abs(&v)), vec![s1]);
    // Matching section 1's formula via `treffer` also stops at the section boundary.
    assert_eq!(treffer(&abs(&v), "$\\langle E \\rangle = 0$"), vec![s1]);
    // `treffer_schicht` also stops at section 1 instead of jumping to section 2.
    assert_eq!(treffer_schicht(&abs(&v), Schicht::Zwischen), vec![s1]);

    v.abschnitte[0].zeilen[0].verdeckt = false;
    assert_eq!(naechste_stufe(&abs(&v)), vec![s2]);
    assert_eq!(treffer_schicht(&abs(&v), Schicht::Zwischen), vec![s2]);
    v.abschnitte[1].zeilen[0].verdeckt = false;
    assert_eq!(naechste_stufe(&abs(&v)), vec![s3]);
}

#[test]
fn his_formula_matches_a_covered_line_written_a_little_differently() {
    let v = aus(ANTWORT).unwrap().unwrap();
    let abs: Vec<&Abschnitt> = v.abschnitte[..2].iter().collect();
    let a: Vec<&Zeile> = abs.iter().flat_map(|a| &a.zeilen).collect();
    // Spaces, `\,` and braces do not count.
    assert!(passt("$dF=-S dT-p dV$", a[1]));
    assert!(passt(
        "$(\\frac{\\partial S}{\\partial V})_T=(\\frac{\\partial p}{\\partial T})_V$",
        a[4]
    ));
    let mut bruch = a[1].clone();
    bruch.fassung.inhalt = Inhalt::Formel {
        formel: "$E = \\frac{1}{2m}$".into(),
        nr: None,
    };
    assert!(passt("$E=\\frac{1}{2m}$", &bruch));
    assert!(!passt("$E = \\frac{12}{m}$", &bruch));
    // A link of a chain.
    assert!(passt("$b = c$", a[2]) && !passt("$b = c$", a[3]));
    assert!(!passt("$x = y$", a[3]) && !passt("", a[3]));

    // A hit uncovers every covered line of the part up to it and the rest of its stage.
    let bis = treffer(&abs, "$c = d$");
    assert_eq!(bis, a[..4].iter().map(|z| z.id).collect::<Vec<_>>());
    assert!(treffer(&abs, "$q = r$").is_empty());
}

#[test]
fn theory_first_solution_variants_are_normalized_and_accepted() {
    let erst_theorie = "Titel: Kurvenintegrale & Ideales Gas\n\
        1. Aufgabe 5.1: Kurvenintegral\n   - a) Parametrisierung\n   - b) Auswertung\n\
        2. Aufgabe 2: Ideales Gas\n\n\
        ```loesung json\n\
        {\"sprache\": \"de\", \"abschnitte\": [\
        {\"aufgabe\": \"Aufgabe 5.1\", \"art\": \"gegeben\", \"titel\": \"Gegeben\", \"zeilen\": [\
          {\"art\": \"satz\", \"text\": \"Kurvenintegral aus dem Skriptum\", \"schicht\": \"ansatz\", \
           \"skript\": {\"quelle\": \"Mathe/Skriptum.pdf\", \"seite\": 18}},\
          {\"art\": \"formel\", \"formel\": \" $\\\\gamma(t) = (\\\\cos t, \\\\sin t)$ für $t \\\\in [0, 2\\\\pi]$ \", \
           \"nr\": \"\", \"schicht\": \"ansatz\", \"skript\": {\"quelle\": \" Mathe/Skriptum.pdf \", \"seite\": 19}}]},\
        {\"aufgabe\": \"Aufgabe 5.1: Kurvenintegral\", \"teil\": \"(a)\", \"art\": \"gesucht\", \"titel\": \"\", \"zeilen\": [\
          {\"art\": \"formel\", \"formel\": \"$$\\\\dot{\\\\gamma}(t)$$\", \"schicht\": \"ansatz\"}]},\
        {\"aufgabe\": \"5.1\", \"teil\": \"a) Parametrisierung\", \"art\": \"schritt\", \"titel\": \"Ableitung\\nParameter\", \"zeilen\": [\
          {\"art\": \"kette\", \"formeln\": [\"\\\\(\\\\dot{\\\\gamma}(t) = (-\\\\sin t, \\\\cos t)\\\\)\"], \"schicht\": \"zwischen\"},\
          {\"art\": \"ergebnis\", \"formel\": \"$\\\\dot{\\\\gamma}(t) = (-\\\\sin t, \\\\cos t)$ (Einheitskreis)\", \"stufe\": \"schluss\", \"schicht\": \"ergebnis\"}]},\
        {\"aufgabe\": \"5.1\", \"teil\": \"Teilaufgabe b)\", \"art\": \"schritt\", \"zeilen\": [\
          {\"art\": \"formel\", \"formel\": \"$\\\\htmlClass{t-i}{I} = \\\\int_0^{2\\\\pi} 1\\\\,dt$\", \"schicht\": \"zwischen\"},\
          {\"art\": \"ergebnis\", \"formel\": \"\\\\[I = 2\\\\pi\\\\]\", \"stufe\": \"schluss\", \"schicht\": \"ergebnis\"}]},\
        {\"aufgabe\": \"Aufgabe 2\", \"art\": \"gegeben\", \"zeilen\": [\
          {\"art\": \"formel\", \"formel\": \"$T = 300\\\\,\\\\mathrm{K}$, $V_2 = 2V_1$\", \"schicht\": \"ansatz\"}]},\
        {\"aufgabe\": \"2\", \"art\": \"schritt\", \"titel\": \"Zustandsgleichung\", \"zeilen\": [\
          {\"art\": \"ergebnis\", \"formel\": \"$pV = Nk_B T$.\", \"stufe\": \"schluss\", \"schicht\": \"ergebnis\"}]}\
        ]}\n```";
    let v = aus(erst_theorie).unwrap().unwrap();
    assert_eq!(v.abschnitte.len(), 6);
    assert_eq!(v.abschnitte[0].aufgabe.as_deref(), Some("5.1"));
    assert_eq!(v.abschnitte[0].titel, None);
    assert_eq!(v.abschnitte[0].zeilen[0].fassung.skript, None);
    assert_eq!(
        v.abschnitte[0].zeilen[1]
            .fassung
            .skript
            .as_ref()
            .map(|s| s.quelle.as_str()),
        Some("Mathe/Skriptum.pdf")
    );
    assert_eq!(v.abschnitte[1].teil.as_deref(), Some("a"));
    assert_eq!(v.abschnitte[1].titel, None);
    assert_eq!(
        v.abschnitte[2].titel.as_deref(),
        Some("Ableitung Parameter")
    );
    assert!(matches!(
        v.abschnitte[2].zeilen[0].fassung.inhalt,
        Inhalt::Formel { .. }
    ));
    assert_eq!(v.abschnitte[3].teil.as_deref(), Some("b"));
    assert_eq!(v.abschnitte[3].titel.as_deref(), Some("Rechenschritt"));
    assert_eq!(v.abschnitte[4].aufgabe.as_deref(), Some("2"));
    assert_eq!(
        v.abschnitte[4].zeilen[0].fassung.inhalt,
        Inhalt::Formel {
            formel: "$T = 300\\,\\mathrm{K},\\quad V_2 = 2V_1$".into(),
            nr: None,
        }
    );
}

#[test]
fn invalid_solution_reports_concrete_validation_reason_without_backticks() {
    let ohne_dollar = "```loesung\n{\"sprache\": \"de\", \"abschnitte\": [{\"aufgabe\": \"1\", \
        \"teil\": \"b\", \"art\": \"schritt\", \"titel\": \"x\", \"zeilen\": [{\"art\": \"ergebnis\", \
        \"formel\": \"E = 0\", \"stufe\": \"schluss\", \"schicht\": \"ergebnis\"}]}]}\n```";
    let err = aus(ohne_dollar).unwrap_err();
    assert!(
        err.contains("Aufgabe 1 b)") && err.contains("Abschnitt 1") && err.contains("Zeile 1"),
        "{err}"
    );
    assert!(err.contains("genau eine Formel"), "{err}");
    assert!(!err.contains('`'), "{err}");

    let verboten = "```loesung\n{\"sprache\": \"de\", \"abschnitte\": [{\"aufgabe\": \"2\", \
        \"art\": \"schritt\", \"titel\": \"x\", \"zeilen\": [{\"art\": \"ergebnis\", \
        \"formel\": \"$\\\\href{https://x}{y}$\", \"stufe\": \"schluss\", \"schicht\": \"ergebnis\"}]}]}\n```";
    let err = aus(verboten).unwrap_err();
    assert!(
        err.contains("Aufgabe 2") && err.contains("nicht erlaubt"),
        "{err}"
    );
    assert!(!err.contains('`'), "{err}");

    let kaputt_json = "```loesung\n{\"sprache\": \"de\", \"abschnitte\": [}\n```";
    let err = aus(kaputt_json).unwrap_err();
    assert!(
        err.contains("kein gültiges JSON") && err.contains("line 1"),
        "{err}"
    );
    assert!(!err.contains('`'), "{err}");
}

#[test]
fn multiple_solution_blocks_use_the_last_and_ohne_strips_all() {
    let doppelt = "Titel: Blatt 3\n1. Aufgabe 1: Ideales Gas\n\
        ```loesung\n{\"sprache\": \"de\", \"abschnitte\": [}\n```\n\
        Korrigiert:\n\
        ```loesung\n{\"sprache\": \"de\", \"abschnitte\": [{\"aufgabe\": \"1\", \"art\": \"schritt\", \
        \"titel\": \"Gas\", \"zeilen\": [{\"art\": \"ergebnis\", \"formel\": \"$pV = Nk_BT$\", \
        \"stufe\": \"schluss\", \"schicht\": \"ergebnis\"}]}]}\n```";
    let v = aus(doppelt).unwrap().unwrap();
    assert_eq!(v.abschnitte.len(), 1);
    let bereinigt = ohne(doppelt);
    assert!(!bereinigt.contains("loesung"), "{bereinigt}");
    assert!(
        bereinigt.contains("1. Aufgabe 1: Ideales Gas"),
        "{bereinigt}"
    );
}

/// Review #401, finding 2: the plan's „Aufgabe 5.1“ reads as `5.1` like the section, so 5.1
/// uncovers only its own lines and never those of 5.2.
#[test]
fn a_dotted_task_number_selects_only_its_own_lines() {
    let antwort = "Titel: Blatt 5\n1. Aufgabe 5.1: Kurve\n2. Aufgabe 5.2: Fläche\n\
        ```loesung\n{\"sprache\": \"de\", \"abschnitte\": [\
        {\"aufgabe\": \"Aufgabe 5.1\", \"art\": \"schritt\", \"titel\": \"Kurve\", \"zeilen\": [\
          {\"art\": \"ergebnis\", \"formel\": \"$L = 2\\\\pi$\", \"stufe\": \"schluss\", \"schicht\": \"ergebnis\"}]},\
        {\"aufgabe\": \"5.2\", \"art\": \"schritt\", \"titel\": \"Fläche\", \"zeilen\": [\
          {\"art\": \"ergebnis\", \"formel\": \"$A = \\\\pi$\", \"stufe\": \"schluss\", \"schicht\": \"ergebnis\"}]}\
        ]}\n```";
    let v = aus(antwort).unwrap().unwrap();
    let mut b = Loesungsblatt::neu("Lösung", Id::new(), v.sprache);
    b.abschnitte = v.abschnitte;
    let plan = crate::bretter::uebung::plan_aus(&ohne(antwort)).unwrap();
    for (s, formel) in [(0, "$L = 2\\pi$"), (1, "$A = \\pi$")] {
        let zeilen = zeilen_im_teil(&b, &plan.schritte, s, None, false);
        assert_eq!(zeilen.len(), 1, "Schritt {s}");
        assert_eq!(
            zeilen[0].fassung.inhalt,
            Inhalt::Ergebnis {
                formel: formel.into(),
                stufe: crate::loesungsblatt::Stufe::Schluss,
            },
            "Schritt {s}"
        );
    }
}

/// Review #401, finding 3: a visible LaTeX brace `\{` inside a term mark is no group; the mark
/// is stripped and the formula kept.
#[test]
fn a_term_mark_around_a_masked_brace_is_stripped() {
    assert_eq!(
        ohne_term_marken("\\htmlClass{t-f}{f(x)=\\left\\{ x\\right.}"),
        "f(x)=\\left\\{ x\\right."
    );
    let antwort = "```loesung\n{\"sprache\": \"de\", \"abschnitte\": [{\"aufgabe\": \"1\", \
        \"art\": \"schritt\", \"titel\": \"x\", \"zeilen\": [{\"art\": \"ergebnis\", \
        \"formel\": \"$\\\\htmlClass{t-f}{f(x)=\\\\left\\\\{ x\\\\right.}$\", \"stufe\": \"schluss\", \
        \"schicht\": \"ergebnis\"}]}]}\n```";
    let v = aus(antwort).unwrap().unwrap();
    assert!(matches!(
        &v.abschnitte[0].zeilen[0].fassung.inhalt,
        Inhalt::Ergebnis { formel, .. } if !formel.contains("htmlClass")
    ));
}

/// Review #401, should 4: valid JSON with an unknown `schicht` is a field error, not a JSON
/// error, and names task, section and line for the correction round.
#[test]
fn a_field_error_names_task_section_and_line() {
    let antwort = "```loesung\n{\"sprache\": \"de\", \"abschnitte\": [{\"aufgabe\": \"Aufgabe 3\", \
        \"teil\": \"b)\", \"art\": \"schritt\", \"titel\": \"x\", \"zeilen\": [\
        {\"art\": \"formel\", \"formel\": \"$a = b$\", \"schicht\": \"ansatz\"},\
        {\"art\": \"ergebnis\", \"formel\": \"$E = 0$\", \"stufe\": \"schluss\", \"schicht\": \"oben\"}]}]}\n```";
    let err = aus(antwort).unwrap_err();
    assert!(!err.contains("kein gültiges JSON"), "{err}");
    assert!(
        err.contains("Aufgabe 3 b)") && err.contains("Abschnitt 1") && err.contains("Zeile 2"),
        "{err}"
    );
    assert!(err.contains("oben") && !err.contains('`'), "{err}");
}

#[test]
fn unicode_braket_and_latex_variants_match_without_false_positives() {
    let zeile = |formel: &str| Zeile {
        id: Id::new(),
        fassung: Fassung {
            inhalt: Inhalt::Ergebnis {
                formel: formel.into(),
                stufe: crate::loesungsblatt::Stufe::Schluss,
            },
            herkunft: Herkunft::Vorbereitet,
            skript: None,
        },
        vorher: Vec::new(),
        schicht: Some(Schicht::Ergebnis),
        verdeckt: true,
        pruef_siegel: None,
    };

    // #1924: Bra-Ket, Greek Unicode, \hat, \varepsilon vs \epsilon, \cdot and brace variants.
    let feld = zeile("$\\langle n | \\hat{E}^2 | n \\rangle = \\varepsilon_\\omega^2 (2n+1)$");
    assert!(passt("$<n|E^2|n> = ε_ω^2 (2n+1)$", &feld));
    assert!(passt(
        "$\\langle n | E^{2} | n \\rangle = \\epsilon_{\\omega}^{2} \\cdot (2n + 1)$",
        &feld
    ));
    // Wrong exponent or different physics still does not match.
    assert!(!passt("$<n|E^2|n> = ε_ω^2 (n+1)$", &feld));
    assert!(!passt("$<n|E|n> = ε_ω^2 (2n+1)$", &feld));

    // Decimal comma vs dot and \mathrm unit wrappers.
    let wert = zeile("$\\Delta S = 5{,}76\\,\\mathrm{J/K}$");
    assert!(passt("$ΔS = 5.76 J/K$", &wert));
    assert!(passt("$\\Delta S = 5,76 \\text{J/K}$", &wert));
    assert!(!passt("$\\Delta S = 5.75 J/K$", &wert));

    // Relaxed match when tutor confirms mathematical equivalence (e.g. |f|^2 = 1 omitted).
    let mit_f =
        zeile("$\\langle n | \\hat{E}^2 | n \\rangle = \\varepsilon_\\omega^2 |f|^2 (2n+1)$");
    let mit_f_id = mit_f.id;
    assert!(!passt("$<n|E^2|n> = ε_ω^2 (2n+1)$", &mit_f));
    let mit_f_abschnitt = Abschnitt {
        id: Id::new(),
        art: AbschnittArt::Schritt,
        aufgabe: Some("1".into()),
        teil: None,
        titel: Some("Feld".into()),
        zeilen: vec![mit_f],
    };
    assert_eq!(
        treffer_locker(&[&mit_f_abschnitt], "$<n|E^2|n> = ε_ω^2 (2n+1)$"),
        vec![mit_f_id]
    );
    assert!(treffer_locker(&[&mit_f_abschnitt], "$y = z$").is_empty());

    // #1965: Semantic accents (\overline, \bar, \tilde) must NOT be stripped away.
    let konjugiert = zeile("$\\overline{z_1 z_2} = \\bar z_1 \\bar z_2$");
    assert!(!passt("$z_1 z_2 = z_1 z_2$", &konjugiert));
    let ohne_strich = zeile("$z_1 z_2 = z_1 z_2$");
    assert!(!passt(
        "$\\overline{z_1 z_2} = \\bar z_1 \\bar z_2$",
        &ohne_strich
    ));
    let fourier = zeile("$\\tilde{f}(k) = g(k)$");
    assert!(!passt("$f(k) = g(k)$", &fourier));
    // Purely typographic wrappers (\operatorname, \mathrm, \text, \hat) still unwrap cleanly.
    let realteil = zeile("$\\operatorname{Re}(z) = x$");
    assert!(passt("$Re(z) = x$", &realteil));
}

/// #1965: plan says „Aufgabe 5.1“ / „Aufgabe 5.2“, solution block splits them as
/// `aufgabe: "5", teil: "1"` / `"2"` — must select only the matching task instead of falling back
/// to the entire sheet.
#[test]
fn split_dotted_task_number_selects_only_its_own_lines() {
    let antwort = "Titel: Blatt 5\n1. Aufgabe 5.1: Kurve\n2. Aufgabe 5.2: Fläche\n\
        ```loesung\n{\"sprache\": \"de\", \"abschnitte\": [\
        {\"aufgabe\": \"5\", \"teil\": \"1\", \"art\": \"schritt\", \"titel\": \"Kurve\", \"zeilen\": [\
          {\"art\": \"ergebnis\", \"formel\": \"$L = 2\\\\pi$\", \"stufe\": \"schluss\", \"schicht\": \"ergebnis\"}]},\
        {\"aufgabe\": \"5\", \"teil\": \"2\", \"art\": \"schritt\", \"titel\": \"Fläche\", \"zeilen\": [\
          {\"art\": \"ergebnis\", \"formel\": \"$A = \\\\pi$\", \"stufe\": \"schluss\", \"schicht\": \"ergebnis\"}]}\
        ]}\n```";
    let v = aus(antwort).unwrap().unwrap();
    let mut b = Loesungsblatt::neu("Lösung", Id::new(), v.sprache);
    b.abschnitte = v.abschnitte;
    let plan = crate::bretter::uebung::plan_aus(&ohne(antwort)).unwrap();
    for (s, formel) in [(0, "$L = 2\\pi$"), (1, "$A = \\pi$")] {
        let zeilen = zeilen_im_teil(&b, &plan.schritte, s, None, false);
        assert_eq!(zeilen.len(), 1, "Schritt {s}");
        assert_eq!(
            zeilen[0].fassung.inhalt,
            Inhalt::Ergebnis {
                formel: formel.into(),
                stufe: crate::loesungsblatt::Stufe::Schluss,
            },
            "Schritt {s}"
        );
    }
}

#[test]
fn blende_rueckwaerts_aus_fades_last_k_step_lines_per_part_and_opens_gesucht() {
    use crate::gehirn::AusblendStufe::*;
    let antwort = "Titel: Blatt 5\n1. Aufgabe 1\n   - a) Teil a\n   - b) Teil b\n\
        ```loesung\n{\"sprache\": \"de\", \"abschnitte\": [\
        {\"aufgabe\": \"1\", \"teil\": \"a\", \"art\": \"gegeben\", \"zeilen\": [\
          {\"art\": \"formel\", \"formel\": \"$H = p^2$\", \"schicht\": \"ansatz\", \"skript\": {\"quelle\": \"Skript.pdf\", \"seite\": 3}}]},\
        {\"aufgabe\": \"1\", \"teil\": \"a\", \"art\": \"gesucht\", \"zeilen\": [\
          {\"art\": \"satz\", \"text\": \"Gesucht ist $E$.\", \"schicht\": \"ansatz\"}]},\
        {\"aufgabe\": \"1\", \"teil\": \"a\", \"art\": \"schritt\", \"titel\": \"Weg\", \"zeilen\": [\
          {\"art\": \"formel\", \"formel\": \"$a = 1$\", \"schicht\": \"ansatz\"},\
          {\"art\": \"formel\", \"formel\": \"$b = 2$\", \"schicht\": \"zwischen\"},\
          {\"art\": \"ergebnis\", \"formel\": \"$E = 3$\", \"stufe\": \"schluss\", \"schicht\": \"ergebnis\"}]},\
        {\"aufgabe\": \"1\", \"teil\": \"b\", \"art\": \"schritt\", \"titel\": \"Kurz\", \"zeilen\": [\
          {\"art\": \"ergebnis\", \"formel\": \"$F = 4$\", \"stufe\": \"schluss\", \"schicht\": \"ergebnis\"}]}\
        ]}\n```";
    let basis = aus(antwort).unwrap().unwrap().abschnitte;
    let schritt_verdeckt = |abs: &[Abschnitt], teil: &str| {
        abs.iter()
            .filter(|a| a.art == AbschnittArt::Schritt && a.teil.as_deref() == Some(teil))
            .flat_map(|a| &a.zeilen)
            .map(|z| z.verdeckt)
            .collect::<Vec<_>>()
    };

    let mut voll = basis.clone();
    blende_rueckwaerts_aus(&mut voll, VollBeispiel);
    assert!(voll[0].zeilen[0].verdeckt, "script-given stays untouched");
    assert!(!voll[1].zeilen[0].verdeckt, "gesucht opens when fading");
    assert_eq!(schritt_verdeckt(&voll, "a"), vec![false, false, false]);
    assert_eq!(schritt_verdeckt(&voll, "b"), vec![false]);

    let mut eins = basis.clone();
    blende_rueckwaerts_aus(&mut eins, LetzterSchrittFehlt);
    assert!(!eins[1].zeilen[0].verdeckt);
    assert_eq!(schritt_verdeckt(&eins, "a"), vec![false, false, true]);
    assert_eq!(schritt_verdeckt(&eins, "b"), vec![true]);

    let mut zwei = basis.clone();
    blende_rueckwaerts_aus(&mut zwei, LetzteZweiFehlen);
    assert!(!zwei[1].zeilen[0].verdeckt);
    assert_eq!(schritt_verdeckt(&zwei, "a"), vec![false, true, true]);
    assert_eq!(schritt_verdeckt(&zwei, "b"), vec![true]);

    let mut frei = basis;
    blende_rueckwaerts_aus(&mut frei, FreieAufgabe);
    assert!(frei[1].zeilen[0].verdeckt);
    assert_eq!(schritt_verdeckt(&frei, "a"), vec![true, true, true]);
    assert_eq!(schritt_verdeckt(&frei, "b"), vec![true]);
}
