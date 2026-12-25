//! The model files. They are not part of the app: the learner fetches them with a click, and the
//! app verifies each against a fixed hash, so a wrong or half-written file never gets loaded.

use std::fs::{self, File};
use std::io::{self, Read};
use std::path::{Path, PathBuf};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::Fehler;

/// The folder names of the models below the app's speech data directory.
pub const NAME_BASE: &str = "whisper-base";
pub const NAME_TURBO: &str = "whisper-large-v3-turbo";
pub const NAME_VOXTRAL: &str = "voxtral-mini-3b-2507";
pub const NAME_PARAKEET: &str = "parakeet-tdt-0.6b-v3";
pub const NAME_ENDPUNKT: &str = "endpunkt";

const BASIS_BASE: &str =
    "https://huggingface.co/openai/whisper-base/resolve/e37978b90ca9030d5170a5c07aadb050351a65bb";
const BASIS_TURBO: &str =
    "https://huggingface.co/openai/whisper-large-v3-turbo/resolve/41f01f3fe87f28c78e2fbf8b568835947dd65ed9";
const BASIS_VOXTRAL: &str =
    "https://huggingface.co/mistralai/Voxtral-Mini-3B-2507/resolve/3060fe34b35ba5d44202ce9ff3c097642914f8f3";
// NVIDIA's weights (CC-BY-4.0) as ONNX, int8, in the layout of onnx-asr.
const BASIS_PARAKEET: &str =
    "https://huggingface.co/istupakov/parakeet-tdt-0.6b-v3-onnx/resolve/8f23f0c03c8761650bdb5b40aaf3e40d2c15f1ce";
// Silero VAD v6.3 (MIT) and Pipecat Smart Turn v3.2 CPU int8 (BSD-2-Clause) as ONNX.
const BASIS_SILERO_VAD: &str =
    "https://raw.githubusercontent.com/snakers4/silero-vad/63d4a2a7bfce8cd9bb39ed8fa0afcb5236d73e01/src/silero_vad/data";
const BASIS_SMART_TURN: &str =
    "https://huggingface.co/pipecat-ai/smart-turn-v3/resolve/f766f81d3cfdf7737ac64aad813d91bbfd56bf93";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ModellDatei {
    pub name: &'static str,
    pub groesse: u64,
    pub sha256: &'static str,
    pub basis: &'static str,
}

impl ModellDatei {
    pub fn url(&self) -> String {
        format!("{}/{}", self.basis, self.name)
    }
}

pub const KONFIG: &str = "config.json";
pub const GENERIERUNG: &str = "generation_config.json";
pub const WOERTER: &str = "tokenizer.json";
pub const VORVERARBEITUNG: &str = "preprocessor_config.json";
pub const GEWICHTE: &str = "model.safetensors";

pub const DATEIEN_BASE: [ModellDatei; 4] = [
    ModellDatei {
        name: KONFIG,
        groesse: 1_983,
        sha256: "a153c53883a6799b6f056b4a8d1a515c9926d03994682ba88a7616618d7da0c1",
        basis: BASIS_BASE,
    },
    ModellDatei {
        name: WOERTER,
        groesse: 2_480_466,
        sha256: "27fc476bfe7f17299480be2273fc0608e4d5a99aba2ab5dec5374b4482d1a566",
        basis: BASIS_BASE,
    },
    ModellDatei {
        name: VORVERARBEITUNG,
        groesse: 184_990,
        sha256: "9b5cd03a36fbb8a627c64d98a5b5b126ead95a77720723944487311f0110b666",
        basis: BASIS_BASE,
    },
    ModellDatei {
        name: GEWICHTE,
        groesse: 290_403_936,
        sha256: "07cadb9f25677c8d50df603e66a98fbd842cce45047139baeb16e6219a1e807b",
        basis: BASIS_BASE,
    },
];

pub const DATEIEN_TURBO: [ModellDatei; 5] = [
    ModellDatei {
        name: KONFIG,
        groesse: 1_256,
        sha256: "c5b526b3e3cd64cd8940dabb45e8ba726629e22d8ed389c29b552f9140daf04a",
        basis: BASIS_TURBO,
    },
    ModellDatei {
        name: GENERIERUNG,
        groesse: 3_772,
        sha256: "cce11bfe3aaa6ae9e072ea2637caaec8795e68d9b67e655a5af16ee509681a4c",
        basis: BASIS_TURBO,
    },
    ModellDatei {
        name: WOERTER,
        groesse: 2_710_337,
        sha256: "297b13372ac43916285644fb9687add3cc62ee2a1adb60da3dc25cc94c1871fd",
        basis: BASIS_TURBO,
    },
    ModellDatei {
        name: VORVERARBEITUNG,
        groesse: 340,
        sha256: "7ccc62c6f2765af1f3b46c00c9b5894426835a05021c8b9c01eecb6dfb542711",
        basis: BASIS_TURBO,
    },
    ModellDatei {
        name: GEWICHTE,
        groesse: 1_617_824_864,
        sha256: "542566a422ae4f3fd23f1ba11add198fca01bbf82e66e6a2857b3f608b1eb9d1",
        basis: BASIS_TURBO,
    },
];

pub const TEKKEN: &str = "tekken.json";
pub const VOXTRAL_TEIL_1: &str = "model-00001-of-00002.safetensors";
pub const VOXTRAL_TEIL_2: &str = "model-00002-of-00002.safetensors";

pub const DATEIEN_VOXTRAL: [ModellDatei; 3] = [
    ModellDatei {
        name: TEKKEN,
        groesse: 14_894_206,
        sha256: "4aaf3836c2a5332f029ce85a7a62255c966f47b6797ef81dedd0ade9c862e4a8",
        basis: BASIS_VOXTRAL,
    },
    ModellDatei {
        name: VOXTRAL_TEIL_1,
        groesse: 4_977_385_976,
        sha256: "1facdc4c5a0e84f2881a59c4756441b7030a1f1036b2124c117540408d0e5fe9",
        basis: BASIS_VOXTRAL,
    },
    ModellDatei {
        name: VOXTRAL_TEIL_2,
        groesse: 4_379_088_336,
        sha256: "0a103ba715bc0d656e94bf79d637d4f8f0f4fe6d76fb1d4db7ee46c6b940f631",
        basis: BASIS_VOXTRAL,
    },
];

pub const PARAKEET_VOR: &str = "nemo128.onnx";
pub const PARAKEET_KODIERER: &str = "encoder-model.int8.onnx";
pub const PARAKEET_DEKODIERER: &str = "decoder_joint-model.int8.onnx";
pub const PARAKEET_WOERTER: &str = "vocab.txt";

pub const DATEIEN_PARAKEET: [ModellDatei; 4] = [
    ModellDatei {
        name: PARAKEET_WOERTER,
        groesse: 93_939,
        sha256: "d58544679ea4bc6ac563d1f545eb7d474bd6cfa467f0a6e2c1dc1c7d37e3c35d",
        basis: BASIS_PARAKEET,
    },
    ModellDatei {
        name: PARAKEET_VOR,
        groesse: 139_764,
        sha256: "a9fde1486ebfcc08f328d75ad4610c67835fea58c73ba57e3209a6f6cf019e9f",
        basis: BASIS_PARAKEET,
    },
    ModellDatei {
        name: PARAKEET_DEKODIERER,
        groesse: 18_202_004,
        sha256: "eea7483ee3d1a30375daedc8ed83e3960c91b098812127a0d99d1c8977667a70",
        basis: BASIS_PARAKEET,
    },
    ModellDatei {
        name: PARAKEET_KODIERER,
        groesse: 652_183_999,
        sha256: "6139d2fa7e1b086097b277c7149725edbab89cc7c7ae64b23c741be4055aff09",
        basis: BASIS_PARAKEET,
    },
];

pub const SILERO_VAD_DATEI: &str = "silero_vad.onnx";
pub const SMART_TURN_DATEI: &str = "smart-turn-v3.2-cpu.onnx";

/// Two-stage endpointing models (Silero VAD + Pipecat Smart Turn v3.2, ~10.9 MB total).
pub const DATEIEN_ENDPUNKT: [ModellDatei; 2] = [
    ModellDatei {
        name: SILERO_VAD_DATEI,
        groesse: 2_204_103,
        sha256: "f6f4407b41e05e277e7f5cfd9b9ae957b1dfe763c6076a934734c0b448e09b31",
        basis: BASIS_SILERO_VAD,
    },
    ModellDatei {
        name: SMART_TURN_DATEI,
        groesse: 8_679_182,
        sha256: "2bb026316b14a660486a75b1733cd3fbab8c2fd0314dc9af7be49f8cca967e4f",
        basis: BASIS_SMART_TURN,
    },
];

/// Whether both Silero VAD and Smart Turn v3 are present under `sprache_basis_ordner`.
pub fn endpunkt_vorhanden(sprache_basis_ordner: &Path) -> bool {
    vorhanden_fuer(&sprache_basis_ordner.join(NAME_ENDPUNKT), &DATEIEN_ENDPUNKT)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum ModellVariante {
    Turbo,
    Base,
    Voxtral,
    Parakeet,
}

impl ModellVariante {
    /// In this order a model that is there becomes the active one when none was chosen.
    pub const ALL: [Self; 4] = [Self::Turbo, Self::Base, Self::Voxtral, Self::Parakeet];

    pub const fn id(&self) -> &'static str {
        match self {
            Self::Turbo => "turbo",
            Self::Base => "base",
            Self::Voxtral => "voxtral",
            Self::Parakeet => "parakeet",
        }
    }

    pub const fn name(&self) -> &'static str {
        match self {
            Self::Turbo => NAME_TURBO,
            Self::Base => NAME_BASE,
            Self::Voxtral => NAME_VOXTRAL,
            Self::Parakeet => NAME_PARAKEET,
        }
    }

    pub const fn titel(&self) -> &'static str {
        match self {
            Self::Turbo => "Whisper Large v3 Turbo",
            Self::Base => "Whisper Base",
            Self::Voxtral => "Voxtral Mini",
            Self::Parakeet => "Parakeet v3",
        }
    }

    pub const fn beschreibung(&self) -> &'static str {
        match self {
            Self::Turbo => "genau",
            Self::Base => "klein / schnell",
            Self::Voxtral => "Mistral, sehr genau / groß",
            // CC-BY-4.0 asks to name where the weights come from.
            Self::Parakeet => "NVIDIA (CC-BY-4.0), schnell",
        }
    }

    pub const fn dateien(&self) -> &'static [ModellDatei] {
        match self {
            Self::Turbo => &DATEIEN_TURBO,
            Self::Base => &DATEIEN_BASE,
            Self::Voxtral => &DATEIEN_VOXTRAL,
            Self::Parakeet => &DATEIEN_PARAKEET,
        }
    }

    pub fn gesamt(&self) -> u64 {
        self.dateien().iter().map(|d| d.groesse).sum()
    }

    pub fn vorhanden(&self, ordner: &Path) -> bool {
        vorhanden_fuer(ordner, self.dateien())
    }

    pub fn aus_id(id: &str) -> Option<Self> {
        let id = id.trim().to_lowercase();
        Self::ALL.into_iter().find(|v| v.id() == id)
    }
}

pub const EINSTELLUNG_DATEI: &str = "einstellung.json";

/// Which model is active in `sprache_basis_ordner`: the saved choice, else the first of
/// [`ModellVariante::ALL`] that is there, else Turbo for a new download.
pub fn aktive_variante(sprache_basis_ordner: &Path) -> ModellVariante {
    gewaehlte_variante(sprache_basis_ordner)
        .or_else(|| geladene_variante(sprache_basis_ordner))
        .unwrap_or(ModellVariante::Turbo)
}

pub fn gewaehlte_variante(sprache_basis_ordner: &Path) -> Option<ModellVariante> {
    let datei = sprache_basis_ordner.join(EINSTELLUNG_DATEI);
    let inhalt = fs::read_to_string(datei).ok()?;
    serde_json::from_str(&inhalt).ok()
}

/// A model on this device that can hear right now, for when ElevenLabs and Gemini Live are out
/// (0.6.5): the chosen one if it is there, else any that is.
pub fn geladene_variante(sprache_basis_ordner: &Path) -> Option<ModellVariante> {
    gewaehlte_variante(sprache_basis_ordner)
        .into_iter()
        .chain(ModellVariante::ALL)
        .find(|v| v.vorhanden(&sprache_basis_ordner.join(v.name())))
}

/// How often to retry a rename, as in `lern_core::atomic` (this crate stays apart from the core).
const RENAME_RETRIES: u32 = 5;

/// Whether a failed rename is worth another try: on Windows a virus scanner or indexer briefly
/// holds a fresh file, which reads as "access denied" or "sharing violation" (os error 32, left
/// uncategorized by std).
fn voruebergehend(e: &io::Error) -> bool {
    const ERROR_SHARING_VIOLATION: i32 = 32;
    e.kind() == io::ErrorKind::PermissionDenied
        || (cfg!(windows) && e.raw_os_error() == Some(ERROR_SHARING_VIOLATION))
}

/// Runs `f` (a rename or removal) again while it fails for a passing reason, waiting a little
/// longer each time.
fn mit_wiederholung<T>(mut f: impl FnMut() -> io::Result<T>) -> io::Result<T> {
    for versuch in 1..=RENAME_RETRIES {
        match f() {
            Err(e) if voruebergehend(&e) => {
                std::thread::sleep(Duration::from_millis(50 * u64::from(versuch)));
            }
            ergebnis => return ergebnis,
        }
    }
    f()
}

/// `fs::rename` with retries. It replaces an existing target in one step on every platform, so a
/// failure leaves the old target as it was.
fn rename(von: &Path, nach: &Path) -> io::Result<()> {
    mit_wiederholung(|| fs::rename(von, nach))
}

/// Writes the setting file. An atomic rename without fsync: sufficient for tests;
/// the Tauri desktop shell writes via `lern_core::atomic::write_atomic`.
pub fn variante_speichern(sprache_basis_ordner: &Path, variante: ModellVariante) -> io::Result<()> {
    use std::io::Write;
    use std::sync::atomic::{AtomicU64, Ordering};

    static TMP_NR: AtomicU64 = AtomicU64::new(0);

    fs::create_dir_all(sprache_basis_ordner)?;
    let datei = sprache_basis_ordner.join(EINSTELLUNG_DATEI);
    let json = serde_json::to_string_pretty(&variante).map_err(io::Error::other)?;
    let n = TMP_NR.fetch_add(1, Ordering::Relaxed);
    let tmp = sprache_basis_ordner.join(format!(
        "{EINSTELLUNG_DATEI}.{}.{n}.tmp",
        std::process::id()
    ));
    let ergebnis = (|| -> io::Result<()> {
        let mut f = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&tmp)?;
        f.write_all(json.as_bytes())?;
        f.sync_all()?;
        drop(f);
        rename(&tmp, &datei)
    })();
    if ergebnis.is_err() {
        let _ = mit_wiederholung(|| fs::remove_file(&tmp));
    }
    ergebnis
}

/// Frees the space of one model. The saved choice stays: the settings then offer to load it again.
pub fn loeschen(sprache_basis_ordner: &Path, variante: ModellVariante) -> io::Result<()> {
    let ordner = sprache_basis_ordner.join(variante.name());
    match mit_wiederholung(|| fs::remove_dir_all(&ordner)) {
        Err(e) if e.kind() != io::ErrorKind::NotFound => Err(e),
        _ => Ok(()),
    }
}

pub fn vorhanden_fuer(ordner: &Path, dateien: &[ModellDatei]) -> bool {
    dateien
        .iter()
        .all(|d| fs::metadata(ordner.join(d.name)).is_ok_and(|m| m.len() == d.groesse))
}

/// Where a file lies while it arrives. Nothing reads this name.
pub fn teil_pfad(ordner: &Path, datei: &ModellDatei) -> PathBuf {
    ordner.join(format!("{}.teil", datei.name))
}

fn sha256_von(pfad: &Path) -> io::Result<String> {
    let mut datei = File::open(pfad)?;
    let mut hash = Sha256::new();
    let mut puffer = vec![0u8; 1 << 20];
    loop {
        let n = datei.read(&mut puffer)?;
        if n == 0 {
            break;
        }
        hash.update(&puffer[..n]);
    }
    Ok(hash.finalize().iter().map(|b| format!("{b:02x}")).collect())
}

/// Puts a finished download in its place, but only if it is the expected file. A wrong one is
/// removed: it could only ever fail again.
pub fn einsetzen(ordner: &Path, datei: &ModellDatei) -> Result<(), Fehler> {
    let teil = teil_pfad(ordner, datei);
    if sha256_von(&teil)? != datei.sha256 {
        let _ = mit_wiederholung(|| fs::remove_file(&teil));
        return Err(Fehler::Modell(format!("{} passt nicht", datei.name)));
    }
    rename(&teil, &ordner.join(datei.name))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    const COMMIT_BASE: &str = "e37978b90ca9030d5170a5c07aadb050351a65bb";
    const COMMIT_TURBO: &str = "41f01f3fe87f28c78e2fbf8b568835947dd65ed9";

    const ABC: ModellDatei = ModellDatei {
        name: "abc.bin",
        groesse: 3,
        sha256: "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
        basis: "https://example.com",
    };

    #[test]
    fn an_empty_folder_has_no_model() {
        let dir = tempfile::tempdir().unwrap();
        assert!(!ModellVariante::Base.vorhanden(dir.path()));
        assert!(!ModellVariante::Turbo.vorhanden(dir.path()));
    }

    #[test]
    fn the_right_file_lands_in_place() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(teil_pfad(dir.path(), &ABC), "abc").unwrap();
        einsetzen(dir.path(), &ABC).unwrap();
        assert_eq!(fs::read(dir.path().join("abc.bin")).unwrap(), b"abc");
        assert!(!teil_pfad(dir.path(), &ABC).exists());
    }

    #[test]
    fn rename_retries_only_passing_errors_and_gives_up() {
        use std::io::ErrorKind;
        let mut calls = 0;
        let r = mit_wiederholung(|| {
            calls += 1;
            if calls < 3 {
                Err(io::Error::from(ErrorKind::PermissionDenied))
            } else {
                Ok(calls)
            }
        });
        assert_eq!(r.unwrap(), 3);

        for (kind, expected) in [
            (ErrorKind::PermissionDenied, RENAME_RETRIES + 1),
            (ErrorKind::NotFound, 1),
        ] {
            let mut calls = 0;
            let r: io::Result<()> = mit_wiederholung(|| {
                calls += 1;
                Err(io::Error::from(kind))
            });
            assert_eq!(r.unwrap_err().kind(), kind);
            assert_eq!(calls, expected);
        }
    }

    /// Error 32 means "sharing violation" only on Windows; elsewhere it is something else.
    #[test]
    fn a_sharing_violation_is_passing_only_on_windows() {
        assert_eq!(
            voruebergehend(&io::Error::from_raw_os_error(32)),
            cfg!(windows)
        );
    }

    #[test]
    fn a_new_download_replaces_the_old_file() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("abc.bin"), "older and longer").unwrap();
        fs::write(teil_pfad(dir.path(), &ABC), "abc").unwrap();
        einsetzen(dir.path(), &ABC).unwrap();
        assert_eq!(fs::read(dir.path().join("abc.bin")).unwrap(), b"abc");
        assert!(!teil_pfad(dir.path(), &ABC).exists());
    }

    #[test]
    fn a_failed_rename_leaves_target_and_download_whole() {
        let dir = tempfile::tempdir().unwrap();
        // A folder in the way makes the rename fail on every platform, also as root.
        let ziel = dir.path().join("abc.bin");
        fs::create_dir(&ziel).unwrap();
        fs::write(ziel.join("alt"), "alt").unwrap();
        fs::write(teil_pfad(dir.path(), &ABC), "abc").unwrap();
        assert!(matches!(einsetzen(dir.path(), &ABC), Err(Fehler::Datei(_))));
        assert_eq!(fs::read(ziel.join("alt")).unwrap(), b"alt");
        assert_eq!(fs::read(teil_pfad(dir.path(), &ABC)).unwrap(), b"abc");
    }

    /// A scanner that lets others read but not rename: the retries wait until it lets go.
    #[cfg(windows)]
    #[test]
    fn a_briefly_scanned_download_still_lands_in_place() {
        use std::os::windows::fs::OpenOptionsExt;
        const FILE_SHARE_READ: u32 = 1;
        let dir = tempfile::tempdir().unwrap();
        let teil = teil_pfad(dir.path(), &ABC);
        fs::write(&teil, "abc").unwrap();
        let scanner = fs::OpenOptions::new()
            .read(true)
            .share_mode(FILE_SHARE_READ)
            .open(&teil)
            .unwrap();
        assert!(voruebergehend(
            &fs::rename(&teil, dir.path().join("abc.bin")).unwrap_err()
        ));
        let frei = std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(80));
            drop(scanner);
        });
        einsetzen(dir.path(), &ABC).unwrap();
        frei.join().unwrap();
        assert_eq!(fs::read(dir.path().join("abc.bin")).unwrap(), b"abc");
    }

    #[test]
    fn a_wrong_file_never_gets_the_real_name() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(teil_pfad(dir.path(), &ABC), "abd").unwrap();
        assert!(einsetzen(dir.path(), &ABC).is_err());
        assert!(!dir.path().join("abc.bin").exists());
        assert!(!teil_pfad(dir.path(), &ABC).exists());
    }

    #[test]
    fn a_file_of_the_wrong_size_does_not_count() {
        let dir = tempfile::tempdir().unwrap();
        for d in &DATEIEN_BASE {
            let f = File::create(dir.path().join(d.name)).unwrap();
            f.set_len(d.groesse).unwrap();
        }
        assert!(ModellVariante::Base.vorhanden(dir.path()));
        File::create(dir.path().join(GEWICHTE))
            .unwrap()
            .set_len(1)
            .unwrap();
        assert!(!ModellVariante::Base.vorhanden(dir.path()));
    }

    #[test]
    fn every_base_url_points_at_the_pinned_commit() {
        for d in &DATEIEN_BASE {
            assert!(d
                .url()
                .starts_with("https://huggingface.co/openai/whisper-base/resolve/"));
            assert!(d.url().contains(COMMIT_BASE));
            assert_eq!(d.sha256.len(), 64);
        }
        let bytes = ModellVariante::Base.gesamt();
        assert!(bytes > 290_000_000 && bytes < 300_000_000);
    }

    #[test]
    fn every_turbo_url_points_at_the_pinned_commit() {
        assert_eq!(DATEIEN_TURBO.len(), 5);
        for d in &DATEIEN_TURBO {
            assert!(d
                .url()
                .starts_with("https://huggingface.co/openai/whisper-large-v3-turbo/resolve/"));
            assert!(d.url().contains(COMMIT_TURBO));
            assert_eq!(d.sha256.len(), 64);
        }
        let bytes = ModellVariante::Turbo.gesamt();
        assert!(bytes > 1_600_000_000 && bytes < 1_650_000_000);
    }

    fn lege_an(basis: &Path, v: ModellVariante) {
        let ordner = basis.join(v.name());
        fs::create_dir_all(&ordner).unwrap();
        for d in v.dateien() {
            File::create(ordner.join(d.name))
                .unwrap()
                .set_len(d.groesse)
                .unwrap();
        }
    }

    #[test]
    fn voxtral_and_parakeet_are_pinned_and_parakeet_names_nvidia() {
        for (v, quelle) in [
            (ModellVariante::Voxtral, "mistralai/Voxtral-Mini-3B-2507"),
            (
                ModellVariante::Parakeet,
                "istupakov/parakeet-tdt-0.6b-v3-onnx",
            ),
        ] {
            assert_eq!(ModellVariante::aus_id(v.id()), Some(v));
            for d in v.dateien() {
                let url = d.url();
                assert!(url.contains(quelle), "{url}");
                assert_eq!(url.split('/').nth(6).unwrap().len(), 40, "{url}");
                assert_eq!(d.sha256.len(), 64);
            }
        }
        assert!(ModellVariante::Parakeet.beschreibung().contains("NVIDIA"));
        assert!(ModellVariante::Voxtral.gesamt() > 9_000_000_000);
    }

    #[test]
    fn deleting_frees_one_model_and_leaves_the_others() {
        let dir = tempfile::tempdir().unwrap();
        lege_an(dir.path(), ModellVariante::Parakeet);
        lege_an(dir.path(), ModellVariante::Base);
        variante_speichern(dir.path(), ModellVariante::Parakeet).unwrap();

        loeschen(dir.path(), ModellVariante::Parakeet).unwrap();
        assert!(!dir.path().join(NAME_PARAKEET).exists());
        assert!(ModellVariante::Base.vorhanden(&dir.path().join(NAME_BASE)));
        // The choice stays, the fallback takes the model that is still there.
        assert_eq!(aktive_variante(dir.path()), ModellVariante::Parakeet);
        assert_eq!(geladene_variante(dir.path()), Some(ModellVariante::Base));
        // Deleting what is not there is no error.
        loeschen(dir.path(), ModellVariante::Parakeet).unwrap();
        // Deleting under a base folder that does not exist yet is also no error.
        loeschen(&dir.path().join("nicht-da"), ModellVariante::Base).unwrap();
    }

    /// A scanner holding a model file open briefly: `loeschen` retries until the lock clears.
    #[cfg(windows)]
    #[test]
    fn a_briefly_scanned_model_can_still_be_deleted() {
        use std::os::windows::fs::OpenOptionsExt;
        const FILE_SHARE_READ: u32 = 1;
        let dir = tempfile::tempdir().unwrap();
        let ordner = dir.path().join(NAME_BASE);
        fs::create_dir_all(&ordner).unwrap();
        let datei = ordner.join(KONFIG);
        fs::write(&datei, "{}").unwrap();
        let scanner = fs::OpenOptions::new()
            .read(true)
            .share_mode(FILE_SHARE_READ)
            .open(&datei)
            .unwrap();
        assert!(voruebergehend(&fs::remove_dir_all(&ordner).unwrap_err()));
        let frei = std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(80));
            drop(scanner);
        });
        loeschen(dir.path(), ModellVariante::Base).unwrap();
        frei.join().unwrap();
        assert!(!ordner.exists());
    }

    #[test]
    fn a_lone_parakeet_becomes_active_without_a_choice() {
        let dir = tempfile::tempdir().unwrap();
        lege_an(dir.path(), ModellVariante::Parakeet);
        assert_eq!(aktive_variante(dir.path()), ModellVariante::Parakeet);
    }

    #[test]
    fn active_variant_defaults_to_turbo_for_new_downloads() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(aktive_variante(dir.path()), ModellVariante::Turbo);
    }

    #[test]
    fn active_variant_falls_back_to_existing_base() {
        let dir = tempfile::tempdir().unwrap();
        let base_ordner = dir.path().join(NAME_BASE);
        fs::create_dir_all(&base_ordner).unwrap();
        for d in &DATEIEN_BASE {
            let f = File::create(base_ordner.join(d.name)).unwrap();
            f.set_len(d.groesse).unwrap();
        }
        assert_eq!(aktive_variante(dir.path()), ModellVariante::Base);
    }

    #[test]
    fn saved_setting_overrides_detection() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(aktive_variante(dir.path()), ModellVariante::Turbo);
        variante_speichern(dir.path(), ModellVariante::Base).unwrap();
        assert_eq!(aktive_variante(dir.path()), ModellVariante::Base);
        assert_eq!(gewaehlte_variante(dir.path()), Some(ModellVariante::Base));
    }

    #[test]
    fn the_fallback_takes_only_a_model_that_is_there() {
        let dir = tempfile::tempdir().unwrap();
        // Chosen but never fetched is no fallback.
        variante_speichern(dir.path(), ModellVariante::Turbo).unwrap();
        assert_eq!(geladene_variante(dir.path()), None);
        let base_ordner = dir.path().join(NAME_BASE);
        fs::create_dir_all(&base_ordner).unwrap();
        for d in &DATEIEN_BASE {
            File::create(base_ordner.join(d.name))
                .unwrap()
                .set_len(d.groesse)
                .unwrap();
        }
        assert_eq!(geladene_variante(dir.path()), Some(ModellVariante::Base));
    }

    #[test]
    fn endpoint_models_are_pinned_and_detected_when_present() {
        for d in &DATEIEN_ENDPUNKT {
            assert_eq!(d.sha256.len(), 64);
            assert!(d.groesse > 1_000_000);
        }
        assert!(DATEIEN_ENDPUNKT[0]
            .url()
            .contains("63d4a2a7bfce8cd9bb39ed8fa0afcb5236d73e01"));
        assert!(DATEIEN_ENDPUNKT[1]
            .url()
            .contains("f766f81d3cfdf7737ac64aad813d91bbfd56bf93"));

        let dir = tempfile::tempdir().unwrap();
        assert!(!endpunkt_vorhanden(dir.path()));
        let ordner = dir.path().join(NAME_ENDPUNKT);
        fs::create_dir_all(&ordner).unwrap();
        for d in &DATEIEN_ENDPUNKT {
            File::create(ordner.join(d.name))
                .unwrap()
                .set_len(d.groesse)
                .unwrap();
        }
        assert!(endpunkt_vorhanden(dir.path()));
    }
}
