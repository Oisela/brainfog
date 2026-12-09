//! Where the tiles of a lesson stand and what they are called (KW5). A lesson of one chapter is a
//! single column of a few large sections, numbered 1, 2, 3. A wish with several chapters makes
//! each chapter a step with the role `kapitel` and its sections its parts (`teile`): one column
//! per chapter side by side, numbered 2.1, 2.2, and the questions on a tile 2.1a, 2.1b. Pure
//! arithmetic on the plan, nothing is stored (docs/format/whiteboard.md).

use super::protokoll::WbPlanSchritt;

/// The role of a step that is a chapter: its parts are the sections, one tile each.
pub const KAPITEL: &str = "kapitel";

/// One tile of the way through the lesson.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WegKachel {
    /// "2" or, in a chapter, "2.1".
    pub nummer: String,
    /// Column and row on the grid of the way, both counted from 0.
    pub spalte: usize,
    pub zeile: usize,
    /// The dot it belongs to: the step and, in a chapter, the part.
    pub schritt: usize,
    pub teil: Option<usize>,
}

/// A plan has chapters when any step carries the role `kapitel`; then every step is one.
pub fn hat_kapitel(rollen: &[String]) -> bool {
    rollen.iter().any(|r| r == KAPITEL)
}

/// The tiles of the lesson in play order. `rollen` is the sketch's, one per step or empty.
pub fn weg(schritte: &[WbPlanSchritt], rollen: &[String]) -> Vec<WegKachel> {
    let teile: Vec<usize> = schritte.iter().map(|s| s.teile.len()).collect();
    weg_aus_zahlen(&teile, hat_kapitel(rollen))
}

/// [`weg`] from the number of parts of each step, which is all the way needs (`plan::stand`
/// has the steps as `PlanPunkt`, not as `WbPlanSchritt`).
pub fn weg_aus_zahlen(teile: &[usize], kapitel: bool) -> Vec<WegKachel> {
    if !kapitel {
        return (0..teile.len())
            .map(|s| WegKachel {
                nummer: (s + 1).to_string(),
                spalte: 0,
                zeile: s,
                schritt: s,
                teil: None,
            })
            .collect();
    }
    let mut weg = Vec::new();
    for (s, &n) in teile.iter().enumerate() {
        if n == 0 {
            // A chapter without sections is one tile in its column.
            weg.push(WegKachel {
                nummer: (s + 1).to_string(),
                spalte: s,
                zeile: 0,
                schritt: s,
                teil: None,
            });
            continue;
        }
        for t in 0..n {
            weg.push(WegKachel {
                nummer: format!("{}.{}", s + 1, t + 1),
                spalte: s,
                zeile: t,
                schritt: s,
                teil: Some(t),
            });
        }
    }
    weg
}

/// The number of the `n`-th question (from 0) on a tile: "2a", "2.1b"; after "z" it goes on
/// with "aa", "ab".
pub fn frage_nummer(kachel: &str, n: usize) -> String {
    let mut buchstaben = Vec::new();
    let mut rest = n + 1;
    while rest > 0 {
        rest -= 1;
        buchstaben.push((b'a' + (rest % 26) as u8) as char);
        rest /= 26;
    }
    buchstaben.reverse();
    format!("{kachel}{}", buchstaben.into_iter().collect::<String>())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn schritt(teile: &[&str]) -> WbPlanSchritt {
        WbPlanSchritt {
            titel: "S".into(),
            teile: teile.iter().map(|t| t.to_string()).collect(),
            merkmal: None,
            falle: None,
            feynman: Vec::new(),
        }
    }

    fn rollen(r: &[&str]) -> Vec<String> {
        r.iter().map(|r| r.to_string()).collect()
    }

    #[test]
    fn a_lesson_without_chapters_is_one_column_numbered_from_one() {
        // Parts of a step are parts of its explanation here, not tiles of their own.
        let s = [schritt(&["a", "b"]), schritt(&[]), schritt(&["c"])];
        for r in [rollen(&[]), rollen(&["einstieg", "kern", "probe"])] {
            let w = weg(&s, &r);
            let nummern: Vec<&str> = w.iter().map(|k| k.nummer.as_str()).collect();
            assert_eq!(nummern, ["1", "2", "3"]);
            assert!(w.iter().all(|k| k.spalte == 0 && k.teil.is_none()));
            assert_eq!(w.iter().map(|k| k.zeile).collect::<Vec<_>>(), [0, 1, 2]);
        }
    }

    #[test]
    fn chapters_stand_side_by_side_with_their_sections_below_each_other() {
        let s = [schritt(&["x", "y", "z"]), schritt(&["x", "y"])];
        let w = weg(&s, &rollen(&["kapitel", "kapitel"]));
        let ort: Vec<(&str, usize, usize)> = w
            .iter()
            .map(|k| (k.nummer.as_str(), k.spalte, k.zeile))
            .collect();
        assert_eq!(
            ort,
            [
                ("1.1", 0, 0),
                ("1.2", 0, 1),
                ("1.3", 0, 2),
                ("2.1", 1, 0),
                ("2.2", 1, 1)
            ]
        );
        assert_eq!((w[3].schritt, w[3].teil), (1, Some(0)));
    }

    #[test]
    fn a_chapter_without_sections_is_one_tile_in_its_column() {
        let s = [schritt(&["x"]), schritt(&[])];
        let w = weg(&s, &rollen(&["kapitel", "kapitel"]));
        assert_eq!(w.len(), 2);
        assert_eq!((w[1].nummer.as_str(), w[1].spalte, w[1].zeile), ("2", 1, 0));
    }

    #[test]
    fn questions_are_lettered_on_their_tile() {
        assert_eq!(frage_nummer("2", 0), "2a");
        assert_eq!(frage_nummer("2.1", 1), "2.1b");
        assert_eq!(frage_nummer("3", 25), "3z");
        assert_eq!(frage_nummer("3", 26), "3aa");
        assert_eq!(frage_nummer("3", 27), "3ab");
    }
}
