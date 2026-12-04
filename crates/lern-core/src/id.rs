use std::fmt;
use std::str::FromStr;

use serde::{Deserialize, Serialize};

/// Stable object ID (ULID). Sortable by creation time and never reused,
/// so links survive renames and merges from several devices.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(transparent)]
// The inner `Ulid` has no TS impl; on the wire an ID is just its 26-character string.
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "Id.ts", type = "string"))]
pub struct Id(ulid::Ulid);

impl Id {
    pub fn new() -> Self {
        Id(ulid::Ulid::new())
    }

    /// ID from a time (ms since the epoch, 48 bits) and a random part (80 bits). For IDs that
    /// must come out the same on every run and device, e.g. nodes derived from an import.
    pub fn from_parts(ms: u64, zufall: u128) -> Self {
        Id(ulid::Ulid::from_parts(ms, zufall))
    }

    /// The time part of the ID, ms since the epoch. Says when the object was made, unless the
    /// ID came from [`Id::from_parts`] with a made-up time: imports use 0.
    pub fn ms(&self) -> u64 {
        self.0.timestamp_ms()
    }
}

impl Default for Id {
    fn default() -> Self {
        Self::new()
    }
}

impl fmt::Display for Id {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        self.0.fmt(f)
    }
}

impl FromStr for Id {
    type Err = ulid::DecodeError;

    fn from_str(s: &str) -> Result<Self, Self::Err> {
        ulid::Ulid::from_string(s).map(Id)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ids_are_unique_and_roundtrip() {
        let a = Id::new();
        let b = Id::new();
        assert_ne!(a, b);
        let text = a.to_string();
        assert_eq!(text.len(), 26);
        assert_eq!(text.parse::<Id>().unwrap(), a);
    }

    #[test]
    fn serializes_as_plain_string() {
        let id = Id::new();
        let json = serde_json::to_string(&id).unwrap();
        assert_eq!(json, format!("\"{id}\""));
    }

    #[test]
    fn rejects_garbage() {
        assert!("not-an-id".parse::<Id>().is_err());
    }
}
