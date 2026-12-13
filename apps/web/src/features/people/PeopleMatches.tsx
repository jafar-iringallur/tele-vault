import { useNavigate } from 'react-router-dom';
import { useFaces } from '../../lib/faces/store';
import { FaceCrop } from './FaceCrop';

/** In file search: the named people whose name contains the search text (archived ones too). */
export function PeopleMatches({ query }: { query: string }) {
  const { enabled, people } = useFaces();
  const navigate = useNavigate();
  const q = query.trim().toLowerCase();
  if (!enabled || !q) return null;
  const found = people.filter((p) => p.name && p.name.toLowerCase().includes(q)).slice(0, 12);
  if (found.length === 0) return null;
  return (
    <section className="px-4 pt-2 pb-4 md:px-0">
      <h2 className="mb-2 text-sm font-semibold text-sub">People</h2>
      <div className="flex gap-4 overflow-x-auto pb-1">
        {found.map((p) => (
          <button
            key={p.key}
            onClick={() => navigate(`/people/${p.key}`)}
            className="flex w-20 flex-none flex-col items-center gap-1 text-center"
          >
            <FaceCrop fileId={p.cover.fileId} faceID={p.cover.faceID} className="w-full" />
            <span className="w-full truncate text-xs font-medium">{p.name}</span>
          </button>
        ))}
      </div>
    </section>
  );
}
