//! Tauri commands exposing deterministic LaTeX formula decomposition and spoken text (0.9, FL3C).

use lern_core::formel::{self, FormelTeil};

/// Decomposes a LaTeX formula into navigable pieces with FS2 German spoken text.
#[tauri::command]
pub fn formel_teilstuecke(latex: String) -> Vec<FormelTeil> {
    formel::formel_teilstuecke(&latex)
}

/// Returns the FS2 German spoken text for a LaTeX formula, or `None` if unsayable.
#[tauri::command]
pub fn formel_sprechtext(latex: String) -> Option<String> {
    formel::formel_sprechtext(&latex)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn formel_teilstuecke_forwards_to_core() {
        assert!(formel_teilstuecke(String::new()).is_empty());
        let latex = "a + b = c".to_string();
        assert_eq!(
            formel_teilstuecke(latex.clone()),
            formel::formel_teilstuecke(&latex)
        );
    }

    #[test]
    fn formel_sprechtext_forwards_to_core() {
        assert_eq!(formel_sprechtext(String::new()), None);
        let latex = r"\frac{a}{b}".to_string();
        assert_eq!(
            formel_sprechtext(latex.clone()),
            formel::formel_sprechtext(&latex)
        );
    }
}
