import { Link } from "react-router";

export interface BrandLockupProps {
  size?: "sm" | "md" | "lg";
  subtitle?: string;
  to?: string;
}

const SIZE_MAP = {
  sm: { img: 24, font: "text-[19px]" },
  md: { img: 28, font: "text-[21px]" },
  lg: { img: 34, font: "text-[24px]" },
} as const;

export function BrandLockup({
  size = "md",
  subtitle,
  to,
}: BrandLockupProps): React.JSX.Element {
  const dims = SIZE_MAP[size];

  const inner = (
    <span className="inline-flex items-center gap-2.5 text-[var(--ink)]">
      <img
        src="/ALETHIA.png"
        alt=""
        width={dims.img}
        height={dims.img}
        className="block shrink-0 object-contain"
      />
      <span className="flex flex-col leading-none">
        <span
          className={`font-serif-display font-semibold tracking-[0.04em] ${dims.font}`}
        >
          ALETHIA
        </span>
        {subtitle ? (
          <span className="mt-0.5 text-[11px] font-medium text-[var(--ink-2)]">
            {subtitle}
          </span>
        ) : null}
      </span>
    </span>
  );

  if (to) {
    return (
      <Link to={to} className="inline-flex items-center no-underline hover:text-[var(--ink)]">
        {inner}
      </Link>
    );
  }

  return inner;
}
