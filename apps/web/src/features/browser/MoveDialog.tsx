import { useMemo } from 'react';
import { Icon } from '../../components/icons';
import { Modal } from '../../components/dialogs';
import { Sheet, SheetItem } from '../../components/Sheet';
import { wouldCycle } from '../../lib/drive/actions';
import { useDrive, type DFolder } from '../../lib/drive/store';

export function useFolderOptions(excludeIds: string[]) {
  const folders = useDrive((s) => s.folders);
  const options = useMemo(() => {
    const path = (f: DFolder): string => {
      const parts: string[] = [];
      const seen = new Set<string>();
      for (
        let cur: DFolder | undefined = f;
        cur && !seen.has(cur.id);
        cur = cur.parentId ? folders[cur.parentId] : undefined
      ) {
        seen.add(cur.id);
        parts.unshift(cur.name);
      }
      return parts.join(' / ');
    };
    return Object.values(folders)
      .filter((f) => f.trashedAt === null && !excludeIds.some((id) => wouldCycle(id, f.id)))
      .map((f) => ({ id: f.id, label: path(f) }))
      .sort((a, b) => a.label.localeCompare(b.label));
  }, [folders, excludeIds]);
  return options;
}

interface PickerProps {
  excludeIds: string[];
  onPick: (folderId: string | null) => void;
  onClose: () => void;
}

/** Phone version: a bottom sheet. */
export function MoveSheet({ excludeIds, onPick, onClose }: PickerProps) {
  const options = useFolderOptions(excludeIds);
  return (
    <Sheet title="Move to" onClose={onClose}>
      <SheetItem icon="drive" label="All files" onClick={() => onPick(null)} />
      {options.map((o) => (
        <SheetItem key={o.id} icon="folder" label={o.label} onClick={() => onPick(o.id)} />
      ))}
    </Sheet>
  );
}

/** Folder picker: every folder with its path, top level first. */
export function MoveDialog({ excludeIds, onPick, onClose }: PickerProps) {
  const options = useFolderOptions(excludeIds);
  const row =
    'flex h-12 w-full items-center gap-4 rounded-lg px-3 text-left text-sm hover:bg-hover';
  return (
    <Modal title="Move to" onClose={onClose} wide>
      <div className="-mx-2 min-h-0 flex-1 overflow-auto px-2">
        <button className={row} onClick={() => onPick(null)}>
          <Icon name="drive" size={20} className="text-sub" /> All files
        </button>
        {options.map((o) => (
          <button key={o.id} className={row} onClick={() => onPick(o.id)}>
            <Icon name="folder" size={20} className="text-sub flex-none" />
            <span className="truncate">{o.label}</span>
          </button>
        ))}
      </div>
      <div className="mt-4 flex justify-end">
        <button className="btn btn-text" onClick={onClose}>
          Cancel
        </button>
      </div>
    </Modal>
  );
}
