//! Settings › Bau: the build state from `$HOME/.cache/plattform/`
//! (`docs/format/plattform-stand.md`). Only reads; the rules live in `lern_core::baustand`.

use std::path::{Path, PathBuf};

use lern_core::baustand::{self, Baustand};

/// The folder is fixed here, not in the core; without `HOME` (other devices) nothing is there.
fn ordner(home: Option<&Path>) -> Option<PathBuf> {
    home.map(|h| h.join(".cache").join("plattform"))
}

// async: reads two small files.
#[tauri::command]
pub async fn baustand_laden() -> Baustand {
    let home = std::env::var_os("HOME").map(PathBuf::from);
    ordner(home.as_deref())
        .map(|o| baustand::lies(&o, chrono::Local::now().fixed_offset()))
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn folder_is_under_home_cache() {
        assert_eq!(
            ordner(Some(Path::new("/home/a"))),
            Some(PathBuf::from("/home/a/.cache/plattform"))
        );
        assert_eq!(ordner(None), None);
    }
}
