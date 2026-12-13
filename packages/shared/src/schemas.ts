import { z } from 'zod';
import { BATCH_MAX_OPS, MAX_THUMB_BYTES, SYNC_PAGE_SIZE, THUMBS_PER_REQUEST } from './constants';

/** Every body is validated with these. `.strict()` rejects unknown fields. */

const b64u = z.string().regex(/^[A-Za-z0-9_-]*$/);
const id = z.string().uuid();
const encField = b64u.min(1).max(4096);
/** base64url length of MAX_THUMB_BYTES. */
const THUMB_B64_MAX = Math.ceil((MAX_THUMB_BYTES * 4) / 3) + 4;

export const kdfParamsSchema = z
  .object({
    m: z.number().int().min(8),
    t: z.number().int().min(1),
    p: z.number().int().min(1),
    v: z.literal(1),
  })
  .strict();

export const vaultSetupSchema = z
  .object({
    setupSecret: z.string().min(16),
    kdfSalt: b64u.min(1),
    kdfParams: kdfParamsSchema,
    mkWrappedPdk: b64u.min(1),
    mkWrappedRk: b64u.min(1),
    authHash: b64u.min(1),
    recoveryAuthHash: b64u.min(1),
    tgChannelId: z.string().optional(),
    tgAccessHash: z.string().optional(),
  })
  .strict();

export const vaultChannelSchema = z
  .object({ tgChannelId: z.string().min(1), tgAccessHash: z.string().min(1) })
  .strict();

export const vaultPasswordSchema = z
  .object({
    kdfSalt: b64u.min(1),
    kdfParams: kdfParamsSchema,
    mkWrappedPdk: b64u.min(1),
    authHash: b64u.min(1),
  })
  .strict();

export const folderCreateSchema = z
  .object({ id, parentId: id.nullable(), nameEnc: encField })
  .strict();

export const folderPatchSchema = z
  .object({
    nameEnc: encField.optional(),
    parentId: id.nullable().optional(),
    trashed: z.boolean().optional(),
  })
  .strict();

export const fileKindSchema = z.enum(['image', 'video', 'audio', 'pdf', 'text', 'other']);

export const tgPartSchema = z
  .object({
    msgId: z.number().int().positive(),
    /** Telegram file_id: opaque, and useless without the bot token. */
    fileId: z.string().min(1).max(256),
    size: z.number().int().positive(),
    firstChunk: z.number().int().min(0),
    chunkCount: z.number().int().positive(),
  })
  .strict();

export const fileCreateSchema = z
  .object({
    id,
    folderId: id.nullable(),
    nameEnc: encField,
    mimeEnc: encField,
    extraEnc: b64u.max(8192).nullable().optional(),
    kind: fileKindSchema,
    sizePlain: z.number().int().min(0),
    sizeEnc: z.number().int().positive(),
    chunkCount: z.number().int().positive(),
    fkWrapped: b64u.min(1),
    dedupMac: b64u.nullable().optional(),
    tgParts: z.array(tgPartSchema).min(1),
    hasThumb: z.boolean().default(false),
    /** Encrypted thumbnail (base64url), stored in the thumbs table with the file row. */
    thumbEnc: b64u.max(THUMB_B64_MAX).optional(),
    sortTime: z.number().int(),
  })
  .strict();

export const thumbPutSchema = z.object({ thumbEnc: b64u.min(1).max(THUMB_B64_MAX) }).strict();

export const thumbsGetSchema = z
  .object({ ids: z.array(id).min(1).max(THUMBS_PER_REQUEST) })
  .strict();

export const filePatchSchema = z
  .object({
    nameEnc: encField.optional(),
    folderId: id.nullable().optional(),
    favorite: z.boolean().optional(),
    trashed: z.boolean().optional(),
  })
  .strict();

export const batchSchema = z
  .object({
    ops: z
      .array(
        z.discriminatedUnion('op', [
          z.object({ op: z.literal('patch_file'), id, patch: filePatchSchema }).strict(),
          z.object({ op: z.literal('patch_folder'), id, patch: folderPatchSchema }).strict(),
        ]),
      )
      .min(1)
      .max(BATCH_MAX_OPS),
  })
  .strict();

export const syncQuerySchema = z.object({
  since: z.coerce.number().int().min(0).default(0),
  limit: z.coerce.number().int().min(1).max(SYNC_PAGE_SIZE).default(SYNC_PAGE_SIZE),
});

/** One sealed face row: a photo's face index, or a named person. */
const FACE_ROW_B64_MAX = Math.ceil((256 * 1024 * 4) / 3) + 4;
export const faceRowSchema = z
  .object({
    id: z
      .string()
      .min(8)
      .max(64)
      .regex(/^[A-Za-z0-9_-]+$/),
    kind: z.enum(['index', 'person']),
    dataEnc: b64u.min(1).max(FACE_ROW_B64_MAX),
    deleted: z.boolean().optional(),
  })
  .strict();
export const facesPutSchema = z.object({ rows: z.array(faceRowSchema).min(1).max(40) }).strict();
export const facesQuerySchema = z.object({
  since: z.coerce.number().int().min(0).default(0),
  limit: z.coerce.number().int().min(1).max(200).default(100),
});

export type VaultSetupBody = z.infer<typeof vaultSetupSchema>;
export type FolderCreateBody = z.infer<typeof folderCreateSchema>;
export type FileCreateBody = z.infer<typeof fileCreateSchema>;
export type BatchBody = z.infer<typeof batchSchema>;

// ---- share links -------------------------------------------------------

export const SHARE_MAX_FILES = 500;
const shareId = z.string().regex(/^[A-Za-z0-9_-]{22}$/);

export const shareCreateSchema = z
  .object({
    id: shareId,
    kind: z.enum(['file', 'folder', 'selection']),
    /** The file or folder; null for a selection. */
    targetId: id.nullable(),
    fileIds: z.array(id).min(1).max(SHARE_MAX_FILES),
    payloadEnc: b64u.min(1).max(1_000_000),
    keyEnc: b64u.min(1).max(512),
    /** Unix seconds; null = never expires. */
    expiresAt: z.number().int().positive().nullable(),
    /** Folder links only: the owner's app keeps the file list up to date. */
    live: z.boolean().default(false),
    password: z
      .object({
        salt: b64u.min(1).max(64),
        params: kdfParamsSchema,
        proofHash: b64u.min(1).max(64),
        skWrapped: b64u.min(1).max(256),
      })
      .strict()
      .nullable(),
  })
  .strict();

/** New file list and payload for a live folder link. */
export const shareContentSchema = z
  .object({
    fileIds: z.array(id).min(1).max(SHARE_MAX_FILES),
    payloadEnc: b64u.min(1).max(1_000_000),
  })
  .strict();

export const sharePatchSchema = z
  .object({ expiresAt: z.number().int().positive().nullable() })
  .strict();

export const shareIdParam = shareId;
