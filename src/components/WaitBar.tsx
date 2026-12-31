import type { BranchTone } from "../lib/ipc";
import { waitPercent, waitShare } from "../lib/policy";

/** The colour of the full part, by how near the opening is. */
const FILL: Record<BranchTone, string> = {
  neutral: "bg-primary",
  pending: "bg-pending-fill",
  imminent: "bg-imminent-fill",
  confirmed: "bg-confirmed",
};

/** How much of a wait is over, in one bar: full is behind, empty is
    ahead. While it lasts, both parts keep 6px to be seen by, so a wait
    just begun never looks empty nor one about to end complete; `progress`
    null is the wait over, the bar full. */
export function WaitBar({ progress, tone }: { progress: number | null; tone: BranchTone }) {
  const over = progress === null;
  const share = over ? "100%" : waitShare(progress);
  return (
    <div
      role="progressbar"
      aria-label="Wait"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={over ? 100 : waitPercent(progress)}
      aria-valuetext={over ? "The wait is over" : `${share.replace("<", "Less than ")} of the wait is over`}
      className="relative mt-2 h-4 overflow-hidden rounded-[5px] bg-sunken"
    >
      {/* Under the fill, which runs to the edges of the shape. */}
      <span aria-hidden className="absolute inset-0 rounded-[inherit] border border-gauge-edge" />
      <span
        aria-hidden
        data-fill={tone}
        className={`absolute inset-y-0 left-0 ${FILL[tone]}`}
        style={{
          width: over
            ? "100%"
            : progress === 0
              ? 0
              : `clamp(6px, ${progress * 100}%, calc(100% - 6px))`,
        }}
      />
    </div>
  );
}
