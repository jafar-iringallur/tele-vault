import type { StoredPart } from '../pipeline/types';

export interface FolderDto {
  id: string;
  parentId: string | null;
  nameEnc: string;
  createdAt: number;
  updatedAt: number;
  trashedAt: number | null;
  deleted: boolean;
  rev: number;
}

export interface FileDto {
  id: string;
  folderId: string | null;
  nameEnc: string;
  mimeEnc: string;
  extraEnc: string | null;
  kind: string;
  sizePlain: number;
  sizeEnc: number;
  chunkSize: number;
  chunkCount: number;
  fkWrapped: string;
  dedupMac: string | null;
  tgParts: StoredPart[];
  hasThumb: boolean;
  favorite: boolean;
  sortTime: number;
  createdAt: number;
  updatedAt: number;
  trashedAt: number | null;
  deleted: boolean;
  rev: number;
}

export interface SyncPage {
  folders: FolderDto[];
  files: FileDto[];
  nextSince: number;
  hasMore: boolean;
  rev: number;
}

export interface KdfParamsDto {
  m: number;
  t: number;
  p: number;
  v: 1;
}

export type VaultParams =
  { initialized: false } | { initialized: true; kdfSalt: string; kdfParams: KdfParamsDto };

export type FilePatchDto = Partial<{
  nameEnc: string;
  folderId: string | null;
  favorite: boolean;
  trashed: boolean;
}>;
export type FolderPatchDto = Partial<{
  nameEnc: string;
  parentId: string | null;
  trashed: boolean;
}>;
export type BatchOp =
  | { op: 'patch_file'; id: string; patch: FilePatchDto }
  | { op: 'patch_folder'; id: string; patch: FolderPatchDto };

export interface ShareDto {
  id: string;
  kind: 'file' | 'folder' | 'selection';
  targetId: string | null;
  createdAt: number;
  /** Unix seconds; null = never expires. */
  expiresAt: number | null;
  hasPassword: boolean;
  /** Folder link that follows the folder (the owner's app keeps it current). */
  live: boolean;
  fileIds: string[];
  /** Share key sealed by the owner's metadata key. */
  keyEnc: string;
}

/** What the public link endpoint returns. */
export type PublicShare =
  | {
      locked: true;
      expiresAt: number | null;
      salt: string;
      params: import('@televault/shared').KdfParams;
    }
  | {
      locked: false;
      kind: 'file' | 'folder' | 'selection';
      expiresAt: number | null;
      payloadEnc: string;
      skWrapped: string | null;
      files: Array<{
        id: string;
        chunkCount: number;
        sizePlain: number;
        parts: Array<{ msgId: number; size: number; firstChunk: number; chunkCount: number }>;
      }>;
    };
