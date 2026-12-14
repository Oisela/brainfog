//! End-to-end encryption for Sync v2 using XChaCha20-Poly1305 and Argon2id.
//!
//! Binary packet layout:
//! `[MAGIC: 4 bytes ("BFSC")] [VERSION: 1 byte (1)] [NONCE: 24 bytes] [CIPHERTEXT + 16-byte TAG]`
//! The 5-byte header (`MAGIC || VERSION`) is bound as AEAD associated data so header tampering fails.

use std::fmt;

use argon2::Argon2;
use chacha20poly1305::aead::rand_core::RngCore;
use chacha20poly1305::aead::{Aead, KeyInit, OsRng, Payload};
use chacha20poly1305::{Key, XChaCha20Poly1305, XNonce};
use sha2::{Digest, Sha256};
use zeroize::{Zeroize, ZeroizeOnDrop};

use crate::error::{Error, Result};

/// Binary format header magic ("Brainfog Sync Crypto").
pub const FORMAT_MAGIC: [u8; 4] = *b"BFSC";
/// Current binary encryption format version.
pub const FORMAT_VERSION: u8 = 1;
/// XChaCha20-Poly1305 nonce size in bytes (192-bit random nonces avoid nonce-reuse risk).
pub const NONCE_LAENGE: usize = 24;
/// Symmetric key size in bytes (256-bit).
pub const SCHLUESSEL_LAENGE: usize = 32;
/// Recommended Argon2id salt size in bytes.
pub const SALT_LAENGE: usize = 16;
/// Poly1305 authentication tag length in bytes.
const TAG_LAENGE: usize = 16;
const HEADER_LAENGE: usize = FORMAT_MAGIC.len() + 1;
const MIN_PAKET_LAENGE: usize = HEADER_LAENGE + NONCE_LAENGE + TAG_LAENGE;

/// 256-bit E2E sync key. Zeroized on drop and masked in `Debug` output.
#[derive(Clone, PartialEq, Eq, Zeroize, ZeroizeOnDrop)]
pub struct SyncSchluessel([u8; SCHLUESSEL_LAENGE]);

impl fmt::Debug for SyncSchluessel {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("SyncSchluessel(<verborgen>)")
    }
}

impl SyncSchluessel {
    /// Generates a cryptographically random 256-bit key using the OS CSPRNG.
    pub fn neu_zufaellig() -> Self {
        let mut bytes = [0u8; SCHLUESSEL_LAENGE];
        OsRng.fill_bytes(&mut bytes);
        Self(bytes)
    }

    pub fn aus_bytes(bytes: [u8; SCHLUESSEL_LAENGE]) -> Self {
        Self(bytes)
    }

    /// Derives a domain-separated keyed SHA-256 digest (`key || plaintext_sha256`) so remote blob
    /// keys never expose plaintext content hashes to the storage provider.
    pub fn blob_id(&self, klartext_sha256: &str) -> String {
        let mut h = Sha256::new();
        h.update(b"brainfog-sync-v2-blob-key-v1:");
        h.update(self.0);
        h.update(b":");
        h.update(klartext_sha256.as_bytes());
        let digest = h.finalize();
        let mut out = String::with_capacity(64);
        for b in digest {
            use std::fmt::Write as _;
            let _ = write!(&mut out, "{b:02x}");
        }
        out
    }

    /// Exports the key as a human-readable recovery key (`XXXX-XXXX-...`, 16 groups of 4 hex chars).
    pub fn als_wiederherstellungs_schluessel(&self) -> String {
        use std::fmt::Write as _;
        let mut out = String::with_capacity(79);
        for (i, b) in self.0.iter().enumerate() {
            if i > 0 && i % 2 == 0 {
                out.push('-');
            }
            let _ = write!(&mut out, "{b:02X}");
        }
        out
    }

    /// Parses a recovery key (case-insensitive, ignoring hyphens and ASCII whitespace).
    pub fn aus_wiederherstellungs_schluessel(text: &str) -> Result<Self> {
        let bereinigt: String = text
            .chars()
            .filter(|c| *c != '-' && !c.is_ascii_whitespace())
            .collect();
        if bereinigt.len() != SCHLUESSEL_LAENGE * 2 {
            return Err(Error::Rejected(
                "invalid recovery key length (expected 64 hex characters)".into(),
            ));
        }
        if !bereinigt.bytes().all(|b| b.is_ascii_hexdigit()) {
            return Err(Error::Rejected(
                "invalid hex character in recovery key".into(),
            ));
        }
        let mut bytes = [0u8; SCHLUESSEL_LAENGE];
        for (i, paar) in bereinigt.as_bytes().as_chunks::<2>().0.iter().enumerate() {
            let s = std::str::from_utf8(paar)
                .map_err(|_| Error::Rejected("invalid recovery key encoding".into()))?;
            bytes[i] = u8::from_str_radix(s, 16)
                .map_err(|_| Error::Rejected("invalid hex character in recovery key".into()))?;
        }
        Ok(Self(bytes))
    }
}

/// Generates a random 16-byte salt for Argon2id password derivation.
pub fn zufaelliger_salt() -> [u8; SALT_LAENGE] {
    let mut salt = [0u8; SALT_LAENGE];
    OsRng.fill_bytes(&mut salt);
    salt
}

/// Derives a 256-bit `SyncSchluessel` from a user password and salt using Argon2id.
pub fn schluessel_aus_passwort(passwort: &str, salt: &[u8]) -> Result<SyncSchluessel> {
    if passwort.is_empty() {
        return Err(Error::Rejected("sync password must not be empty".into()));
    }
    if salt.len() < 8 {
        return Err(Error::Rejected(
            "salt for key derivation must be at least 8 bytes".into(),
        ));
    }
    let mut bytes = [0u8; SCHLUESSEL_LAENGE];
    Argon2::default()
        .hash_password_into(passwort.as_bytes(), salt, &mut bytes)
        .map_err(|e| Error::Rejected(format!("key derivation failed: {e}")))?;
    Ok(SyncSchluessel(bytes))
}

fn aead_aad(header: &[u8], kontext: &[u8]) -> Vec<u8> {
    let mut aad = Vec::with_capacity(header.len() + kontext.len());
    aad.extend_from_slice(header);
    aad.extend_from_slice(kontext);
    aad
}

/// Encrypts `klartext` into the versioned XChaCha20-Poly1305 binary packet format,
/// binding `kontext` as additional authenticated data alongside the packet header.
pub fn verschluesseln_mit_aad(
    schluessel: &SyncSchluessel,
    klartext: &[u8],
    kontext: &[u8],
) -> Result<Vec<u8>> {
    let cipher = XChaCha20Poly1305::new(Key::from_slice(&schluessel.0));
    let mut nonce_bytes = [0u8; NONCE_LAENGE];
    OsRng.fill_bytes(&mut nonce_bytes);
    let nonce = XNonce::from_slice(&nonce_bytes);

    let mut header = [0u8; HEADER_LAENGE];
    header[..4].copy_from_slice(&FORMAT_MAGIC);
    header[4] = FORMAT_VERSION;
    let aad = aead_aad(&header, kontext);

    let ciphertext = cipher
        .encrypt(
            nonce,
            Payload {
                msg: klartext,
                aad: &aad,
            },
        )
        .map_err(|_| Error::Rejected("E2E encryption failed".into()))?;

    let mut paket = Vec::with_capacity(HEADER_LAENGE + NONCE_LAENGE + ciphertext.len());
    paket.extend_from_slice(&header);
    paket.extend_from_slice(&nonce_bytes);
    paket.extend_from_slice(&ciphertext);
    Ok(paket)
}

/// Decrypts and authenticates a versioned XChaCha20-Poly1305 packet with `kontext` as AAD.
pub fn entschluesseln_mit_aad(
    schluessel: &SyncSchluessel,
    paket: &[u8],
    kontext: &[u8],
) -> Result<Vec<u8>> {
    if paket.len() < MIN_PAKET_LAENGE {
        return Err(Error::Rejected("encrypted sync packet is too short".into()));
    }
    let header = &paket[..HEADER_LAENGE];
    if header[..4] != FORMAT_MAGIC {
        return Err(Error::Rejected(
            "invalid encrypted sync packet magic".into(),
        ));
    }
    if header[4] != FORMAT_VERSION {
        return Err(Error::Rejected(format!(
            "unsupported encrypted sync packet version: {}",
            header[4]
        )));
    }
    let nonce = XNonce::from_slice(&paket[HEADER_LAENGE..HEADER_LAENGE + NONCE_LAENGE]);
    let ciphertext = &paket[HEADER_LAENGE + NONCE_LAENGE..];
    let aad = aead_aad(header, kontext);

    let cipher = XChaCha20Poly1305::new(Key::from_slice(&schluessel.0));
    cipher
        .decrypt(
            nonce,
            Payload {
                msg: ciphertext,
                aad: &aad,
            },
        )
        .map_err(|_| {
            Error::Rejected("E2E decryption failed (wrong key or corrupted/tampered data)".into())
        })
}

/// Encrypts `klartext` into the versioned XChaCha20-Poly1305 binary packet format.
pub fn verschluesseln(schluessel: &SyncSchluessel, klartext: &[u8]) -> Result<Vec<u8>> {
    verschluesseln_mit_aad(schluessel, klartext, &[])
}

/// Decrypts and authenticates a versioned XChaCha20-Poly1305 packet.
pub fn entschluesseln(schluessel: &SyncSchluessel, paket: &[u8]) -> Result<Vec<u8>> {
    entschluesseln_mit_aad(schluessel, paket, &[])
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encrypt_decrypt_roundtrip_and_unique_nonces() {
        let key = SyncSchluessel::neu_zufaellig();
        let klartext = b"Quantenmechanik: H|psi> = E|psi>";

        let p1 = verschluesseln(&key, klartext).unwrap();
        let p2 = verschluesseln(&key, klartext).unwrap();
        assert_ne!(p1, p2, "random nonces must yield distinct ciphertexts");
        assert_eq!(&p1[..4], &FORMAT_MAGIC);
        assert_eq!(p1[4], FORMAT_VERSION);

        assert_eq!(entschluesseln(&key, &p1).unwrap(), klartext);
        assert_eq!(entschluesseln(&key, &p2).unwrap(), klartext);
    }

    #[test]
    fn wrong_key_and_tampering_are_rejected() {
        let key1 = SyncSchluessel::neu_zufaellig();
        let key2 = SyncSchluessel::neu_zufaellig();
        let paket = verschluesseln(&key1, b"geheim").unwrap();

        assert!(entschluesseln(&key2, &paket).is_err());

        // Tamper ciphertext byte.
        let mut manipuliert = paket.clone();
        let last = manipuliert.len() - 1;
        manipuliert[last] ^= 0x80;
        assert!(entschluesseln(&key1, &manipuliert).is_err());

        // Tamper header version byte.
        let mut falsche_version = paket.clone();
        falsche_version[4] = 99;
        assert!(entschluesseln(&key1, &falsche_version).is_err());

        // Truncated packet.
        assert!(entschluesseln(&key1, &paket[..10]).is_err());
    }

    #[test]
    fn recovery_key_roundtrip_and_debug_never_leaks() {
        let key = SyncSchluessel::aus_bytes([0xAB; 32]);
        let debug = format!("{key:?}");
        assert_eq!(debug, "SyncSchluessel(<verborgen>)");
        assert!(!debug.contains("AB") && !debug.contains("ab") && !debug.contains("171"));

        let export = key.als_wiederherstellungs_schluessel();
        assert_eq!(export.len(), 79);
        assert_eq!(
            SyncSchluessel::aus_wiederherstellungs_schluessel(&export).unwrap(),
            key
        );
        // Case-insensitive and whitespace-tolerant.
        let locker = format!("  {} \n", export.to_ascii_lowercase());
        assert_eq!(
            SyncSchluessel::aus_wiederherstellungs_schluessel(&locker).unwrap(),
            key
        );
        assert!(SyncSchluessel::aus_wiederherstellungs_schluessel("ZZZ").is_err());
        let mit_plus = format!("+A{}", "00".repeat(31));
        assert!(SyncSchluessel::aus_wiederherstellungs_schluessel(&mit_plus).is_err());
    }

    #[test]
    fn argon2id_password_derivation_is_deterministic_per_salt() {
        let salt1 = zufaelliger_salt();
        let salt2 = zufaelliger_salt();
        let k1a = schluessel_aus_passwort("sicheres-passwort", &salt1).unwrap();
        let k1b = schluessel_aus_passwort("sicheres-passwort", &salt1).unwrap();
        let k2 = schluessel_aus_passwort("sicheres-passwort", &salt2).unwrap();
        assert_eq!(k1a, k1b);
        assert_ne!(k1a, k2);

        assert!(schluessel_aus_passwort("", &salt1).is_err());
        assert!(schluessel_aus_passwort("abc", &[1, 2, 3]).is_err());
    }

    #[test]
    fn blob_id_is_keyed_deterministic_and_hides_plaintext_hash() {
        let k1 = SyncSchluessel::neu_zufaellig();
        let k2 = SyncSchluessel::neu_zufaellig();
        let plain = "a".repeat(64);
        let id1 = k1.blob_id(&plain);
        assert_eq!(id1, k1.blob_id(&plain));
        assert_eq!(id1.len(), 64);
        assert!(id1
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)));
        assert_ne!(id1, plain);
        assert_ne!(id1, k2.blob_id(&plain));
    }

    #[test]
    fn aad_context_prevents_cross_domain_ciphertext_substitution() {
        let key = SyncSchluessel::neu_zufaellig();
        let paket = verschluesseln_mit_aad(&key, b"payload", b"manifest").unwrap();
        assert_eq!(
            entschluesseln_mit_aad(&key, &paket, b"manifest").unwrap(),
            b"payload"
        );
        assert!(entschluesseln_mit_aad(&key, &paket, b"papierkorb").is_err());
        assert!(entschluesseln(&key, &paket).is_err());
    }
}
