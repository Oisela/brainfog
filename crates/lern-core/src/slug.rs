use crate::Id;

const MAX_LEN: usize = 60;

/// File-name-safe slug: only `a-z`, `0-9` and `-`, so the same name is valid on
/// Windows, Linux and Android. German umlauts are transliterated; other non-ASCII
/// letters are dropped (the ID, not the slug, identifies the object).
pub fn slug(title: &str) -> String {
    let mut out = String::new();
    let mut last_dash = true;
    for ch in title.chars().flat_map(char::to_lowercase) {
        let replacement = match ch {
            'ä' => Some("ae"),
            'ö' => Some("oe"),
            'ü' => Some("ue"),
            'ß' => Some("ss"),
            _ => None,
        };
        if let Some(rep) = replacement {
            out.push_str(rep);
            last_dash = false;
        } else if ch.is_ascii_alphanumeric() {
            out.push(ch);
            last_dash = false;
        } else if !last_dash {
            out.push('-');
            last_dash = true;
        }
    }
    // Output is pure ASCII, so byte truncation cannot split a character.
    out.truncate(MAX_LEN);
    while out.ends_with('-') {
        out.pop();
    }
    if out.is_empty() {
        out.push_str("ohne-titel");
    }
    out
}

/// `<id>-<slug>.md`, the canonical file name of an object.
pub fn file_name(id: &Id, title: &str) -> String {
    format!("{id}-{}.md", slug(title))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn transliterates_and_cleans() {
        assert_eq!(
            slug("Debye-Wärmekapazität (T ≪ Θ_D)"),
            "debye-waermekapazitaet-t-d"
        );
        assert_eq!(slug("  Größe: Fermi/Kugel?  "), "groesse-fermi-kugel");
    }

    #[test]
    fn never_empty_and_never_too_long() {
        assert_eq!(slug("∑∫∂"), "ohne-titel");
        let long = "a ".repeat(100);
        let s = slug(&long);
        assert!(s.len() <= MAX_LEN);
        assert!(!s.ends_with('-'));
    }

    #[test]
    fn only_portable_characters() {
        let s = slug(r#"CON <x>:"y"\z|?*. "#);
        assert!(s
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-'));
    }

    #[test]
    fn file_name_starts_with_id() {
        let id = Id::new();
        assert_eq!(file_name(&id, "Bloch"), format!("{id}-bloch.md"));
    }
}
