import { useMemo } from 'react';
import { useDrive } from './drive/store';

/** Total size and count of live files, for the sidebar and settings. */
export function useUsage() {
  const files = useDrive((s) => s.files);
  return useMemo(() => {
    let bytes = 0;
    let count = 0;
    for (const f of Object.values(files)) {
      if (f.trashedAt === null) {
        bytes += f.sizePlain;
        count++;
      }
    }
    return { bytes, count };
  }, [files]);
}
