-- Folder links can follow the folder: the owner's app re-seals the payload when files are added.
ALTER TABLE shares ADD COLUMN live INTEGER NOT NULL DEFAULT 0;
