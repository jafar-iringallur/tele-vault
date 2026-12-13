import { useNavigate } from 'react-router-dom';
import { useFaces } from '../../lib/faces/store';
import { FaceCrop } from './FaceCrop';

/** Top of the gallery: the people in your photos, biggest groups first, with a link to all. */
export function PeopleStrip({ compact = false }: { compact?: boolean }) {
  const { enabled, people } = useFaces();
  const navigate = useNavigate();
  const shown = people
    .filter((p) => !p.hidden)
    .sort((a, b) => Number(!!b.name) - Number(!!a.name) || b.fileIds.length - a.fileIds.length)
    .slice(0, 12);
  if (!enabled || shown.length === 0) return null;
  return (
    <section className={compact ? 'pb-4' : 'px-4 pt-1 pb-4'} aria-label="People">
      <div className="mb-2.5 flex items-baseline justify-between px-0.5">
        <h2 className="text-[17px] font-bold tracking-tight">People</h2>
        <button className="text-[13px] font-medium text-accent" onClick={() => navigate('/people')}>
          See all
        </button>
      </div>
      <div className="no-scrollbar flex gap-3.5 overflow-x-auto pb-1">
        {shown.map((p) => (
          <button
            key={p.key}
            onClick={() => navigate(`/people/${p.key}`)}
            className="flex w-[62px] flex-none flex-col items-center gap-1.5"
          >
            <FaceCrop fileId={p.cover.fileId} faceID={p.cover.faceID} className="w-full" />
            <span className="w-full truncate text-center text-xs text-sub">
              {p.name || 'Unnamed'}
            </span>
          </button>
        ))}
      </div>
    </section>
  );
}
