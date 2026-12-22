//! The bridge between the reading side (async) and the target (blocking): a bounded channel of chunks.

use std::io;

use tokio::sync::mpsc;
use tokio::task::JoinHandle;

use super::target::map_error;
use super::{ExportError, ExportFile, ExportTarget};
use crate::CoreError;

/// A chunk is sent once the buffer holds this much.
const CHUNK: usize = 64 * 1024;
/// Chunks waiting for the target. When they are all taken, the reading waits: memory stays bounded.
const WAITING: usize = 4;

/// Room for a chunk and the row that crosses its limit.
fn new_buffer() -> Vec<u8> {
    Vec::with_capacity(2 * CHUNK)
}

enum Message {
    Create(ExportFile),
    Chunk(Vec<u8>),
    Finish,
}

/// Starts the writer task. It ends when the [`Sink`] is finished or dropped, or on the first error of `target`.
pub(super) fn start<T: ExportTarget>(target: T) -> (Sink, Writer) {
    let (sender, receiver) = mpsc::channel(WAITING);
    let task = tokio::task::spawn_blocking(move || write_all(target, receiver));
    let sink = Sink {
        sender,
        buffer: new_buffer(),
    };
    (sink, Writer(task))
}

/// The reading side. Dropping it without [`finish`](Self::finish) aborts the target.
pub(super) struct Sink {
    sender: mpsc::Sender<Message>,
    buffer: Vec<u8>,
}

impl Sink {
    /// The end of the current file. Call [`flush_if_full`](Self::flush_if_full) after appending rows.
    pub(super) fn buffer(&mut self) -> &mut Vec<u8> {
        &mut self.buffer
    }

    pub(super) async fn create(&mut self, file: ExportFile) -> Result<(), ExportError> {
        self.flush().await?;
        self.send(Message::Create(file)).await
    }

    pub(super) async fn flush_if_full(&mut self) -> Result<(), ExportError> {
        if self.buffer.len() >= CHUNK {
            self.flush().await?;
        }
        Ok(())
    }

    /// Sends what is left and asks for the commit.
    pub(super) async fn finish(mut self) -> Result<(), ExportError> {
        self.flush().await?;
        self.send(Message::Finish).await
    }

    async fn flush(&mut self) -> Result<(), ExportError> {
        if self.buffer.is_empty() {
            return Ok(());
        }
        let chunk = std::mem::replace(&mut self.buffer, new_buffer());
        self.send(Message::Chunk(chunk)).await
    }

    async fn send(&self, message: Message) -> Result<(), ExportError> {
        self.sender
            .send(message)
            .await
            .map_err(|_| ExportError::TargetStopped)
    }
}

/// The writer task.
pub(super) struct Writer(JoinHandle<io::Result<()>>);

impl Writer {
    /// Waits for the target to be committed or aborted. `Ok` also when the sink was dropped: the reading side has the
    /// error then.
    pub(super) async fn join(self) -> Result<(), CoreError> {
        match self.0.await {
            Ok(Ok(())) => Ok(()),
            Ok(Err(e)) => Err(map_error(&e)),
            Err(_) => {
                tracing::error!(kind = "target_panicked", "export refused");
                Err(CoreError::Internal)
            }
        }
    }
}

/// Aborts the target when dropped, a panic included, unless it was committed.
struct AbortOnDrop<T: ExportTarget> {
    target: T,
    committed: bool,
}

impl<T: ExportTarget> Drop for AbortOnDrop<T> {
    fn drop(&mut self) {
        if !self.committed {
            self.target.abort();
        }
    }
}

fn write_all<T: ExportTarget>(target: T, mut receiver: mpsc::Receiver<Message>) -> io::Result<()> {
    let mut guard = AbortOnDrop {
        target,
        committed: false,
    };
    while let Some(message) = receiver.blocking_recv() {
        match message {
            Message::Create(file) => guard.target.create(&file)?,
            Message::Chunk(chunk) => guard.target.write(&chunk)?,
            Message::Finish => {
                guard.target.commit()?;
                guard.committed = true;
                break;
            }
        }
    }
    Ok(())
}
