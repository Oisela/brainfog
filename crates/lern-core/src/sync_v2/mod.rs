//! Pure-Rust Sync v2 core: manifests with tombstones, content-addressed chunked blobs,
//! XChaCha20-Poly1305 + Argon2id E2E encryption, 3-way text merge, and pluggable storage.
//!
//! No external tools (`git`, `rclone`) are required so the same engine runs on Linux,
//! Windows, and future mobile/web targets.

pub mod abgleich;
pub mod blob;
pub mod krypto;
pub mod manifest;
pub mod merge;
pub mod speicher;
