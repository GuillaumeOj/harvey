//! Option B: RustCrypto `aes-gcm` with a STREAM construction
//! (`aead::stream::StreamBE32`).
//!
//! Byte layout (all integers big-endian):
//!
//! ```text
//! offset len  field
//!      0   8  magic "HRVYBK\0\x01"
//!      8   2  format_version (1)
//!     10   8  key_id = SHA-256("harvey-key-id-v1" ‖ recovery key)[..8]
//!     18   7  nonce_prefix (random)
//!     25  12  wrap_nonce (random)
//!     37  48  wrapped data key = AES-256-GCM(recovery key, wrap_nonce,
//!             aad = bytes 0..37, data key) (32 bytes + 16-byte tag)
//!     85   …  segments: AES-256-GCM(data key,
//!             nonce = nonce_prefix ‖ u32 counter ‖ last-flag byte,
//!             aad = bytes 0..85, ≤ 64 KiB plaintext) ‖ 16-byte tag
//! ```
//!
//! Every segment is full (64 KiB) except the last, which may be shorter or
//! empty and is the only one sealed with the last-flag set. Truncation at a
//! segment boundary therefore fails (no last segment), as does any reordering.

use std::fmt;
use std::fs::File;
use std::io::{self, BufReader, BufWriter, Read, Write};
use std::path::Path;

use aes_gcm::aead::generic_array::GenericArray;
use aes_gcm::aead::stream::{DecryptorBE32, EncryptorBE32};
use aes_gcm::aead::{Aead, KeyInit, Payload};
use aes_gcm::{Aes256Gcm, Nonce};
use zeroize::Zeroizing;

use crate::container::{self, Manifest, SnapshotInfo};
use crate::error::{Result, SpikeError};
use crate::output::{BACKUP_PREFIX, TempOutput};
use crate::recovery::RecoveryKey;

pub const MAGIC: [u8; 8] = *b"HRVYBK\0\x01";
pub const FORMAT_VERSION: u16 = 1;
pub const HEADER_LEN: usize = 85;
pub const SEGMENT: usize = 64 * 1024;
pub const TAG: usize = 16;
const WRAP_AAD_LEN: usize = 37;
const IO_BUFFER: usize = 256 * 1024;

/// The fixed header. `Debug` shows only public fields.
pub struct Header([u8; HEADER_LEN]);

impl Header {
    fn new(recovery: &RecoveryKey, data_key: &[u8; 32]) -> Result<Self> {
        let mut bytes = [0_u8; HEADER_LEN];
        bytes[..8].copy_from_slice(&MAGIC);
        bytes[8..10].copy_from_slice(&FORMAT_VERSION.to_be_bytes());
        bytes[10..18].copy_from_slice(&recovery.key_id());
        getrandom::fill(&mut bytes[18..37])
            .map_err(|_| SpikeError::Encrypt("no system randomness"))?;
        let wrapped = aes256gcm(recovery.expose())
            .encrypt(
                Nonce::from_slice(&bytes[25..37]),
                Payload {
                    msg: data_key,
                    aad: &bytes[..WRAP_AAD_LEN],
                },
            )
            .map_err(|_| SpikeError::Encrypt("key wrap"))?;
        bytes[37..].copy_from_slice(&wrapped);
        Ok(Self(bytes))
    }

    fn read(input: &mut impl Read) -> Result<Self> {
        let mut bytes = [0_u8; HEADER_LEN];
        input.read_exact(&mut bytes).map_err(|e| match e.kind() {
            io::ErrorKind::UnexpectedEof => SpikeError::Format("file shorter than the header"),
            kind => SpikeError::Io(kind),
        })?;
        if bytes[..8] != MAGIC {
            return Err(SpikeError::Format("not a Harvey option B backup"));
        }
        let version = u16::from_be_bytes([bytes[8], bytes[9]]);
        if version != FORMAT_VERSION {
            return Err(SpikeError::UnsupportedVersion(u32::from(version)));
        }
        Ok(Self(bytes))
    }

    fn unwrap_data_key(&self, recovery: &RecoveryKey) -> Result<Zeroizing<[u8; 32]>> {
        if self.0[10..18] != recovery.key_id() {
            return Err(SpikeError::WrongKey);
        }
        let plain = Zeroizing::new(
            aes256gcm(recovery.expose())
                .decrypt(
                    Nonce::from_slice(&self.0[25..37]),
                    Payload {
                        msg: &self.0[37..],
                        aad: &self.0[..WRAP_AAD_LEN],
                    },
                )
                .map_err(|_| SpikeError::Authentication)?,
        );
        let mut key = Zeroizing::new([0_u8; 32]);
        key.copy_from_slice(&plain);
        Ok(key)
    }

    fn nonce_prefix(&self) -> &[u8] {
        &self.0[18..25]
    }
}

impl fmt::Debug for Header {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Header")
            .field(
                "format_version",
                &u16::from_be_bytes([self.0[8], self.0[9]]),
            )
            .field("key_id", &crate::recovery::hex(&self.0[10..18]))
            .finish_non_exhaustive()
    }
}

fn aes256gcm(key: &[u8; 32]) -> Aes256Gcm {
    Aes256Gcm::new(GenericArray::from_slice(key))
}

fn invalid_data() -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, "segment authentication failed")
}

/// Encrypting writer: buffers one segment, seals it as non-last only once
/// more data arrives, and seals the remainder as last in [`finish`].
///
/// [`finish`]: SegmentWriter::finish
pub struct SegmentWriter<W: Write> {
    stream: EncryptorBE32<Aes256Gcm>,
    header: Header,
    /// Plaintext of the open segment (zeroized on drop).
    buffer: Zeroizing<Vec<u8>>,
    out: W,
}

impl<W: Write> SegmentWriter<W> {
    pub fn new(mut out: W, recovery: &RecoveryKey) -> Result<Self> {
        let mut data_key = Zeroizing::new([0_u8; 32]);
        getrandom::fill(data_key.as_mut())
            .map_err(|_| SpikeError::Encrypt("no system randomness"))?;
        let header = Header::new(recovery, &data_key)?;
        out.write_all(&header.0)?;
        let stream = EncryptorBE32::from_aead(
            aes256gcm(&data_key),
            GenericArray::from_slice(header.nonce_prefix()),
        );
        Ok(Self {
            stream,
            header,
            buffer: Zeroizing::new(Vec::with_capacity(SEGMENT + TAG)),
            out,
        })
    }

    fn seal_full_segment(&mut self) -> io::Result<()> {
        self.stream
            .encrypt_next_in_place(&self.header.0, &mut *self.buffer)
            .map_err(|_| io::Error::other("segment counter exhausted"))?;
        self.out.write_all(&self.buffer)?;
        self.buffer.clear();
        Ok(())
    }

    /// Seals the last segment and returns the inner writer.
    pub fn finish(self) -> io::Result<W> {
        let Self {
            stream,
            header,
            mut buffer,
            mut out,
        } = self;
        stream
            .encrypt_last_in_place(&header.0, &mut *buffer)
            .map_err(|_| io::Error::other("last segment"))?;
        out.write_all(&buffer)?;
        out.flush()?;
        Ok(out)
    }
}

impl<W: Write> Write for SegmentWriter<W> {
    fn write(&mut self, data: &[u8]) -> io::Result<usize> {
        if data.is_empty() {
            return Ok(0);
        }
        if self.buffer.len() == SEGMENT {
            // More data follows a full segment: it is not the last one.
            self.seal_full_segment()?;
        }
        let n = data.len().min(SEGMENT - self.buffer.len());
        self.buffer.extend_from_slice(&data[..n]);
        Ok(n)
    }

    fn flush(&mut self) -> io::Result<()> {
        // Segments are sealed whole; only the inner writer can be flushed.
        self.out.flush()
    }
}

/// Decrypting reader. Reads one segment plus one byte ahead: if that byte
/// exists, the segment is not the last one.
pub struct SegmentReader<R: Read> {
    stream: Option<DecryptorBE32<Aes256Gcm>>,
    header: Header,
    input: R,
    /// Ciphertext, then (after opening) plaintext of the current segment
    /// (zeroized on drop).
    buffer: Zeroizing<Vec<u8>>,
    pos: usize,
    carry: Option<u8>,
    /// Set by the first error: every later read fails too, so a caller that
    /// reads again never gets the unauthenticated bytes left in `buffer`.
    failed: bool,
}

impl<R: Read> SegmentReader<R> {
    pub fn new(mut input: R, recovery: &RecoveryKey) -> Result<Self> {
        let header = Header::read(&mut input)?;
        let data_key = header.unwrap_data_key(recovery)?;
        let stream = DecryptorBE32::from_aead(
            aes256gcm(&data_key),
            GenericArray::from_slice(header.nonce_prefix()),
        );
        Ok(Self {
            stream: Some(stream),
            header,
            input,
            buffer: Zeroizing::new(Vec::with_capacity(SEGMENT + TAG + 1)),
            pos: 0,
            carry: None,
            failed: false,
        })
    }

    /// Opens the next segment into `buffer`. Returns false at the end.
    fn next_segment(&mut self) -> io::Result<bool> {
        if self.stream.is_none() {
            return Ok(false);
        }
        // The previous plaintext is overwritten by the next read; the whole
        // capacity is wiped on drop (`Zeroizing`).
        self.buffer.clear();
        self.pos = 0;
        self.buffer.extend(self.carry.take());
        let want = SEGMENT + TAG + 1;
        // Capacity is exactly `want`: reading up to the limit never reallocates
        // (no unwiped copy of the buffer is left behind).
        let limit = (want - self.buffer.len()) as u64;
        (&mut self.input)
            .take(limit)
            .read_to_end(&mut self.buffer)?;
        if self.buffer.len() == want {
            self.carry = self.buffer.pop();
            let stream = self.stream.as_mut().ok_or_else(invalid_data)?;
            stream
                .decrypt_next_in_place(&self.header.0, &mut *self.buffer)
                .map_err(|_| invalid_data())?;
        } else {
            if self.buffer.len() < TAG {
                return Err(io::Error::new(
                    io::ErrorKind::UnexpectedEof,
                    "truncated segment",
                ));
            }
            let stream = self.stream.take().ok_or_else(invalid_data)?;
            stream
                .decrypt_last_in_place(&self.header.0, &mut *self.buffer)
                .map_err(|_| invalid_data())?;
        }
        Ok(true)
    }
}

impl<R: Read> Read for SegmentReader<R> {
    fn read(&mut self, out: &mut [u8]) -> io::Result<usize> {
        if self.failed {
            return Err(invalid_data());
        }
        while self.pos == self.buffer.len() {
            match self.next_segment() {
                Ok(true) => {}
                Ok(false) => return Ok(0),
                Err(error) => {
                    // A failed open leaves the ciphertext in `buffer`: drop it
                    // and refuse every later read.
                    self.failed = true;
                    self.stream = None;
                    self.buffer.clear();
                    self.pos = 0;
                    return Err(error);
                }
            }
        }
        let n = out.len().min(self.buffer.len() - self.pos);
        out[..n].copy_from_slice(&self.buffer[self.pos..self.pos + n]);
        self.pos += n;
        Ok(n)
    }
}

pub fn encrypt(
    db: &Path,
    out: &Path,
    recovery: &RecoveryKey,
    info: &SnapshotInfo,
) -> Result<Manifest> {
    let tmp = TempOutput::next_to(out, BACKUP_PREFIX)?;
    let writer = SegmentWriter::new(BufWriter::with_capacity(IO_BUFFER, tmp.file()), recovery)?;
    let (writer, manifest) = container::write_archive(writer, db, info)?;
    writer.finish()?.flush()?;
    tmp.persist(out)?;
    Ok(manifest)
}

pub fn decrypt(
    input: &Path,
    out: &Path,
    tmp_dir: &Path,
    recovery: &RecoveryKey,
) -> Result<Manifest> {
    let file = BufReader::with_capacity(IO_BUFFER, File::open(input)?);
    let reader = SegmentReader::new(file, recovery)?;
    container::restore(reader, tmp_dir, out)
}
