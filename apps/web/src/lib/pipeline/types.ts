/** One Telegram message holding a slice of the encrypted file (see FilePlan in shared). */
export interface StoredPart {
  msgId: number;
  /** Telegram file_id (opaque; useless without the bot token held by the Worker). */
  fileId: string;
  size: number;
  firstChunk: number;
  chunkCount: number;
}

export interface PartRef {
  msgId: number;
  fileId: string;
}

/**
 * The only thing the pipelines know about Telegram. The real implementation talks to the Worker's
 * bot proxy (lib/telegram/storage.ts); tests use an in-memory fake.
 */
export interface TelegramStorage {
  /** Upload exactly `size` bytes (arriving as pieces of any size) as one message. */
  uploadMessage(
    name: string,
    size: number,
    pieces: AsyncIterable<Uint8Array>,
    onProgress: (bytesSent: number) => void,
    signal?: AbortSignal,
  ): Promise<PartRef>;
  /** Bytes [start, end) of a stored part. */
  readRange(part: PartRef, start: number, end: number): Promise<Uint8Array>;
  deleteMessages(msgIds: number[]): Promise<void>;
}
