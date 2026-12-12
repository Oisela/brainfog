//! Content-addressed blob chunking (`blobs/<sha256>`) with strict SHA-256 integrity checks.

use sha2::{Digest, Sha256};

use crate::error::{Error, Result};

/// Default chunk size (4 MiB) for resumable transfers and deduplication.
pub const STANDARD_CHUNK_GROESSE: usize = 4 * 1024 * 1024;

/// A single content-addressed chunk.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BlobChunk {
    pub sha256: String,
    pub daten: Vec<u8>,
}

/// Result of splitting a file into deterministic chunks.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ZerlegterBlob {
    pub gesamt_sha256: String,
    pub groesse: u64,
    pub chunks: Vec<BlobChunk>,
}

/// Computes lowercase hex SHA-256 of `daten`.
pub fn sha256_hex(daten: &[u8]) -> String {
    let digest = Sha256::digest(daten);
    let mut out = String::with_capacity(64);
    for b in digest {
        use std::fmt::Write as _;
        let _ = write!(&mut out, "{b:02x}");
    }
    out
}

/// Validates a 64-char lowercase hex SHA-256 and returns its storage key `blobs/<sha256>`.
pub fn blob_schluessel(sha256: &str) -> Result<String> {
    if sha256.len() != 64
        || !sha256
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
    {
        return Err(Error::Rejected(format!("invalid sha256 hash: {sha256:?}")));
    }
    Ok(format!("blobs/{sha256}"))
}

/// Deterministically splits `daten` into chunks of at most `chunk_groesse` bytes.
///
/// Empty inputs produce a single empty chunk so empty files round-trip uniformly.
pub fn zerlegen(daten: &[u8], chunk_groesse: usize) -> Result<ZerlegterBlob> {
    if chunk_groesse == 0 {
        return Err(Error::Rejected(
            "chunk_groesse must be greater than 0".into(),
        ));
    }
    let gesamt_sha256 = sha256_hex(daten);
    let chunks = if daten.is_empty() {
        vec![BlobChunk {
            sha256: gesamt_sha256.clone(),
            daten: Vec::new(),
        }]
    } else {
        daten
            .chunks(chunk_groesse)
            .map(|teil| BlobChunk {
                sha256: sha256_hex(teil),
                daten: teil.to_vec(),
            })
            .collect()
    };
    Ok(ZerlegterBlob {
        gesamt_sha256,
        groesse: daten.len() as u64,
        chunks,
    })
}

/// Reassembles chunks and enforces SHA-256 integrity on every chunk and on the full payload.
pub fn zusammensetzen(
    erwartete_gesamt_sha256: &str,
    erwartete_chunk_hashes: &[String],
    chunk_daten: &[Vec<u8>],
) -> Result<Vec<u8>> {
    if erwartete_chunk_hashes.len() != chunk_daten.len() {
        return Err(Error::Rejected(format!(
            "chunk count mismatch: expected {}, got {}",
            erwartete_chunk_hashes.len(),
            chunk_daten.len()
        )));
    }
    let gesamt_groesse: usize = chunk_daten.iter().map(Vec::len).sum();
    let mut gesamt = Vec::with_capacity(gesamt_groesse);
    for (idx, (erwartet, daten)) in erwartete_chunk_hashes
        .iter()
        .zip(chunk_daten.iter())
        .enumerate()
    {
        let aktuell = sha256_hex(daten);
        if aktuell != *erwartet {
            return Err(Error::Rejected(format!(
                "corrupted chunk {idx}: expected {erwartet}, got {aktuell}"
            )));
        }
        gesamt.extend_from_slice(daten);
    }
    let gesamt_hash = sha256_hex(&gesamt);
    if gesamt_hash != erwartete_gesamt_sha256 {
        return Err(Error::Rejected(format!(
            "corrupted blob total hash: expected {erwartete_gesamt_sha256}, got {gesamt_hash}"
        )));
    }
    Ok(gesamt)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn chunking_roundtrip_and_determinism() {
        let daten: Vec<u8> = (0u8..=255).cycle().take(10_000).collect();
        let a = zerlegen(&daten, 1024).unwrap();
        let b = zerlegen(&daten, 1024).unwrap();
        assert_eq!(a, b);
        assert_eq!(a.chunks.len(), 10);
        assert_eq!(a.groesse, 10_000);

        let hashes: Vec<String> = a.chunks.iter().map(|c| c.sha256.clone()).collect();
        let teile: Vec<Vec<u8>> = a.chunks.iter().map(|c| c.daten.clone()).collect();
        let wieder = zusammensetzen(&a.gesamt_sha256, &hashes, &teile).unwrap();
        assert_eq!(wieder, daten);
        assert_eq!(
            blob_schluessel(&a.gesamt_sha256).unwrap(),
            format!("blobs/{}", a.gesamt_sha256)
        );
    }

    #[test]
    fn empty_file_roundtrips_cleanly() {
        let z = zerlegen(&[], 64).unwrap();
        assert_eq!(z.chunks.len(), 1);
        let hashes: Vec<String> = z.chunks.iter().map(|c| c.sha256.clone()).collect();
        let teile: Vec<Vec<u8>> = z.chunks.iter().map(|c| c.daten.clone()).collect();
        assert_eq!(
            zusammensetzen(&z.gesamt_sha256, &hashes, &teile).unwrap(),
            b""
        );
    }

    #[test]
    fn detects_corrupted_chunk_and_total_mismatch() {
        let daten = b"hello world from sync v2".to_vec();
        let z = zerlegen(&daten, 8).unwrap();
        let hashes: Vec<String> = z.chunks.iter().map(|c| c.sha256.clone()).collect();
        let mut teile: Vec<Vec<u8>> = z.chunks.iter().map(|c| c.daten.clone()).collect();

        // Flip one bit in chunk 1.
        teile[1][0] ^= 0x01;
        assert!(zusammensetzen(&z.gesamt_sha256, &hashes, &teile).is_err());

        // Fix chunk 1, but pass wrong total hash.
        teile[1][0] ^= 0x01;
        let falscher_gesamt = sha256_hex(b"other");
        assert!(zusammensetzen(&falscher_gesamt, &hashes, &teile).is_err());

        // Reject invalid blob key.
        assert!(blob_schluessel("../etc/passwd").is_err());
        assert!(zerlegen(&daten, 0).is_err());
    }
}
