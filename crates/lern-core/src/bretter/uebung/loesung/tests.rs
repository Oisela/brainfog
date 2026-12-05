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
    assert!(aus(kaputt).unwrap_err().contains("kein gültiges JSON"));
    // A formula without `$…$` breaks the rules of the sheet.
    let ohne_dollar = "```loesung\n{\"sprache\": \"de\", \"abschnitte\": [{\"aufgabe\": \"1\", \
        \"art\": \"schritt\", \"titel\": \"x\", \"zeilen\": [{\"art\": \"ergebnis\", \
        \"formel\": \"E = 0\", \"stufe\": \"schluss\", \"schicht\": \"ergebnis\"}]}]}\n```";
    assert!(aus(ohne_dollar).is_err());
    // Every part ends in exactly one final value.
    let ohne_schluss = "```loesung\n{\"sprache\": \"de\", \"abschnitte\": [{\"aufgabe\": \"1\", \
        \"art\": \"schritt\", \"titel\": \"x\", \"zeilen\": [{\"art\": \"formel\", \
        \"formel\": \"$E = 0$\", \"schicht\": \"ansatz\"}]}]}\n```";
    assert!(aus(ohne_schluss).unwrap_err().contains("0 Schlusswerte"));
}

#[test]
fn the_next_stage_is_the_run_of_covered_lines_of_one_layer() {
    let v = aus(ANTWORT).unwrap().unwrap();
    let mut zeilen: Vec<Zeile> = v.abschnitte[..2]
        .iter()
        .flat_map(|a| a.zeilen.clone())
        .collect();
    let refs = |z: &Vec<Zeile>| -> Vec<Id> { naechste_stufe(&z.iter().collect::<Vec<_>>()) };
    // Given and the first line of the step: both `ansatz`, across the sections.
    assert_eq!(refs(&zeilen), vec![zeilen[0].id, zeilen[1].id]);
    zeilen[0].verdeckt = false;
    zeilen[1].verdeckt = false;
    assert_eq!(refs(&zeilen), vec![zeilen[2].id, zeilen[3].id]);
    for z in &mut zeilen {
        z.verdeckt = false;
    }
    assert!(refs(&zeilen).is_empty());
}

#[test]
fn his_formula_matches_a_covered_line_written_a_little_differently() {
    let v = aus(ANTWORT).unwrap().unwrap();
    let a: Vec<&Zeile> = v.abschnitte[..2].iter().flat_map(|a| &a.zeilen).collect();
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
    let bis = treffer(&a, "$c = d$");
    assert_eq!(bis, a[..4].iter().map(|z| z.id).collect::<Vec<_>>());
    assert!(treffer(&a, "$q = r$").is_empty());
}
