//! Tauri command exposing deterministic LaTeX formula decomposition (0.9, FL3C).

use lern_core::formel::{self, FormelTeil};

/// Decomposes a LaTeX formula into navigable pieces with FS2 German spoken text.
#[tauri::command]
pub fn formel_teilstuecke(latex: String) -> Vec<FormelTeil> {
    formel::formel_teilstuecke(&latex)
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
}
