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
