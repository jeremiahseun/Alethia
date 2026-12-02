export type StatusPillVariant =
  | "fit"
  | "review"
  | "unfit"
  | "info"
  | "neutral"
  | "urgent"
  | "elevated"
  | "routine";

export interface StatusPillProps {
  variant: StatusPillVariant;
  label?: string;
  className?: string;
}

interface PillConfig {
  defaultLabel: string;
  bg: string;
  fg: string;
  shape: "solid-circle" | "hollow-circle" | "diamond" | "square";
  shapeColor: string;
}

const PILL_CONFIG: Record<StatusPillVariant, PillConfig> = {
  fit: {
    defaultLabel: "Fit for duty",
    bg: "#E3F1EA",
    fg: "#1E6B4E",
    shape: "solid-circle",
    shapeColor: "#1E6B4E",
  },
  review: {
    defaultLabel: "Further review",
    bg: "#FBF0DC",
    fg: "#7A4F08",
    shape: "hollow-circle",
    shapeColor: "#7A4F08",
  },
  unfit: {
    defaultLabel: "Not cleared · referred",
    bg: "#F7E4DE",
    fg: "#962F1D",
    shape: "diamond",
    shapeColor: "#962F1D",
  },
  info: {
    defaultLabel: "In review",
    bg: "#E8ECF7",
    fg: "#1F3473",
    shape: "square",
    shapeColor: "#2B4596",
  },
  neutral: {
    defaultLabel: "Booked / in progress",
    bg: "#ECEAE4",
    fg: "#4D5257",
    shape: "solid-circle",
    shapeColor: "#63686D",
  },
  urgent: {
    defaultLabel: "Urgent",
    bg: "#F7E4DE",
    fg: "#962F1D",
    shape: "diamond",
    shapeColor: "#962F1D",
  },
  elevated: {
    defaultLabel: "Elevated",
    bg: "#FBF0DC",
    fg: "#7A4F08",
    shape: "hollow-circle",
    shapeColor: "#7A4F08",
  },
  routine: {
    defaultLabel: "Routine",
    bg: "#ECEAE4",
    fg: "#4D5257",
    shape: "solid-circle",
    shapeColor: "#63686D",
  },
};

function PillShape({
  shape,
  color,
}: {
  shape: PillConfig["shape"];
  color: string;
}): React.JSX.Element {
  if (shape === "hollow-circle") {
    return (
      <span
        aria-hidden="true"
        className="inline-block h-2 w-2 shrink-0 rounded-full box-border border-2"
        style={{ borderColor: color }}
      />
    );
  }
  if (shape === "diamond") {
    return (
      <span
        aria-hidden="true"
        className="inline-block h-2 w-2 shrink-0 rotate-45"
        style={{ backgroundColor: color }}
      />
    );
  }
  if (shape === "square") {
    return (
      <span
        aria-hidden="true"
        className="inline-block h-2 w-2 shrink-0 rounded-[1px]"
        style={{ backgroundColor: color }}
      />
    );
  }
  return (
    <span
      aria-hidden="true"
      className="inline-block h-2 w-2 shrink-0 rounded-full"
      style={{ backgroundColor: color }}
    />
  );
}

export function StatusPill({
  variant,
  label,
  className = "",
}: StatusPillProps): React.JSX.Element {
  const cfg = PILL_CONFIG[variant];

  return (
    <span
      className={`inline-flex items-center gap-2 rounded-[4px] px-3 py-1.5 text-[14px] font-semibold leading-none ${className}`}
      style={{ backgroundColor: cfg.bg, color: cfg.fg }}
    >
      <PillShape shape={cfg.shape} color={cfg.shapeColor} />
      <span>{label ?? cfg.defaultLabel}</span>
    </span>
  );
}
