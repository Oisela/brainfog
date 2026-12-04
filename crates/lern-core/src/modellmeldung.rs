//! Which model really answered (0.8.14, MA1). The learner picks a model; the connection reports the
//! one that answered. The answer shows the second, and a note when it is not the first. The compare
//! lives here, so the UI only prints.

use serde::Serialize;

/// What an answer shows about its model.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Modellmeldung {
    /// What the connection reported; `None` when it reported nothing ("unbekannt").
    pub gemeldet: Option<String>,
    /// What was chosen.
    pub gewaehlt: String,
    /// Effort of the call. APIs do not report it back, so this is the one that was sent.
    pub aufwand: String,
    /// Reported and not the chosen one.
    pub weicht_ab: bool,
}

/// A report matches the choice when it is the same ID or the choice with a snapshot suffix
/// (`gpt-6.1-sol-2026-11-01`), or when the choice is an alias without dashes (`opus`) the
/// report contains.
fn passt(gewaehlt: &str, gemeldet: &str) -> bool {
    let (g, m) = (gewaehlt.to_lowercase(), gemeldet.to_lowercase());
    m == g || m.strip_prefix(&g).is_some_and(datum) || (!g.contains('-') && m.contains(&g))
}

/// `-2026-11-01` or `-20261101`: a date, so `claude-opus-5` is not `claude-opus-5-5`.
fn datum(rest: &str) -> bool {
    let Some(r) = rest.strip_prefix('-') else {
        return false;
    };
    r.chars().all(|c| c.is_ascii_digit() || c == '-')
        && r.chars().filter(char::is_ascii_digit).count() == 8
}

/// `gemeldet` empty or blank counts as no report.
pub fn melde(gewaehlt: &str, aufwand: &str, gemeldet: Option<&str>) -> Modellmeldung {
    let gemeldet = gemeldet.map(str::trim).filter(|m| !m.is_empty());
    Modellmeldung {
        gemeldet: gemeldet.map(str::to_string),
        gewaehlt: gewaehlt.to_string(),
        aufwand: aufwand.to_string(),
        weicht_ab: gemeldet.is_some_and(|m| !passt(gewaehlt, m)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_same_model_reported_is_no_difference() {
        let m = melde("claude-opus-5-5", "medium", Some("claude-opus-5-5"));
        assert_eq!(m.gemeldet.as_deref(), Some("claude-opus-5-5"));
        assert!(!m.weicht_ab);
        // A snapshot suffix and an alias are still the chosen model.
        assert!(!melde("gpt-6.1-sol", "low", Some("gpt-6.1-sol-2026-11-01")).weicht_ab);
        assert!(!melde("opus", "low", Some("claude-opus-5-5")).weicht_ab);
    }

    #[test]
    fn another_model_reported_is_a_difference() {
        let m = melde("claude-opus-5-5", "high", Some("claude-sonnet-5-5"));
        assert!(m.weicht_ab);
        assert_eq!(m.gemeldet.as_deref(), Some("claude-sonnet-5-5"));
        assert_eq!(m.gewaehlt, "claude-opus-5-5");
        // A longer name that only starts alike is another model.
        assert!(melde("claude-opus-5", "low", Some("claude-opus-5-5")).weicht_ab);
    }

    #[test]
    fn without_a_report_the_model_is_unknown_and_no_difference() {
        for leer in [None, Some(""), Some("  ")] {
            let m = melde("claude-opus-5-5", "medium", leer);
            assert_eq!(m.gemeldet, None);
            assert!(!m.weicht_ab);
        }
    }
}
