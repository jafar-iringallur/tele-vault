import { Icon, Logo } from '../../components/icons';
import { useIsMobile } from '../../lib/useIsMobile';

const POINTS = [
  'End-to-end encrypted on your device',
  'Stored in your own private Telegram channel',
  'No subscription, runs on free tiers',
];

/** Stacked photo cards with a lock: original artwork for the brand panel. */
function Art({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 320 240" className={className} aria-hidden="true">
      <g transform="translate(160 130)">
        <rect
          x="-96"
          y="-84"
          width="150"
          height="112"
          rx="16"
          fill="#fff"
          opacity="0.28"
          transform="rotate(-12 -20 -28)"
        />
        <rect
          x="-62"
          y="-70"
          width="150"
          height="112"
          rx="16"
          fill="#fff"
          opacity="0.5"
          transform="rotate(7 10 -14)"
        />
        <rect x="-76" y="-52" width="152" height="114" rx="16" fill="#fff" />
        <circle cx="-34" cy="-18" r="13" fill="var(--accent-light)" />
        <path d="M-76 62l48-52 34 34 26-22 70 40z" fill="var(--accent)" opacity="0.85" />
      </g>
      <g transform="translate(222 172)">
        <circle r="30" fill="#111" opacity="0.9" />
        <rect x="-12" y="-4" width="24" height="18" rx="4" fill="#fff" />
        <path d="M-7 -4v-6a7 7 0 0 1 14 0v6" fill="none" stroke="#fff" strokeWidth="3.5" />
      </g>
    </svg>
  );
}

/** Two-pane brand + form layout on desktop; a header band over a sheet on phones. */
export function AuthLayout({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
}) {
  const mobile = useIsMobile();

  if (mobile) {
    return (
      <main className="flex min-h-full flex-col bg-gradient-to-br from-[var(--brand-from)] to-[var(--brand-to)]">
        <div className="safe-top flex flex-col px-6 pt-8 pb-6 text-white">
          <div className="flex items-center gap-2 text-xl font-bold">
            <Logo size={28} inverted />
            TeleVault
          </div>
          <Art className="mx-auto my-2 h-36" />
          <h2 className="mt-1 text-[32px] leading-[1.05] font-extrabold tracking-tight">
            Private by design.
            <br />
            <span className="opacity-80">Yours alone.</span>
          </h2>
        </div>
        <div className="safe-bottom -mt-2 flex flex-1 flex-col rounded-t-[36px] bg-bg px-6 pt-7 pb-8">
          <h1 className="text-[30px] leading-9 font-extrabold tracking-tight">{title}</h1>
          {subtitle && <p className="mt-1 mb-5 text-sm text-sub">{subtitle}</p>}
          <div className={subtitle ? '' : 'mt-5'}>{children}</div>
        </div>
      </main>
    );
  }

  return (
    <main className="flex min-h-full items-center justify-center p-6">
      <div className="grid min-h-[620px] w-full max-w-[1080px] grid-cols-[1fr_1fr] overflow-hidden rounded-[36px] bg-paper shadow-[var(--shadow-menu)]">
        <section className="relative flex flex-col overflow-hidden bg-gradient-to-br from-[var(--brand-from)] to-[var(--brand-to)] p-12 text-white">
          <div className="flex items-center gap-2 text-2xl font-bold tracking-tight">
            <Logo size={34} inverted /> TeleVault
          </div>
          <Art className="mx-auto my-4 min-h-0 w-full max-w-[340px] flex-1" />
          <div>
            <h2 className="text-[40px] leading-[1.1] font-bold tracking-tight">
              A private vault
              <br />
              for your files
            </h2>
            <ul className="mt-8 flex flex-col gap-3">
              {POINTS.map((p) => (
                <li key={p} className="flex items-center gap-3 text-[15px]">
                  <span className="flex h-6 w-6 flex-none items-center justify-center rounded-full bg-white/25">
                    <Icon name="check" size={16} />
                  </span>
                  {p}
                </li>
              ))}
            </ul>
          </div>
        </section>
        <section className="flex flex-col justify-center px-14 py-12">
          <h1 className="text-[34px] leading-10 font-extrabold tracking-tight">{title}</h1>
          {subtitle && <p className="mt-1 mb-6 text-sm text-sub">{subtitle}</p>}
          <div className={subtitle ? '' : 'mt-6'}>{children}</div>
        </section>
      </div>
    </main>
  );
}
