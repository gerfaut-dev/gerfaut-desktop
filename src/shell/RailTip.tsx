import { type ReactElement, useRef, useState } from "react";
import { isPointedAt, nameIsCut } from "../components/FullNameTooltip";
import { Tooltip, TooltipContent, TooltipTrigger } from "../components/ui/tooltip";

/** The words of a control the rail draws as an icon alone, beside it,
    under the pointer or the keyboard focus. Focus that a click or the
    code put there (a menu that closes) opens nothing, and neither does
    a control whose menu is open: the menu says more.

    It is for the eyes: each control carries the same words in its name
    or its description, so the tooltip adds none of its own. */
export function RailTip({
  tip,
  shortcut,
  side = "right",
  cut = false,
  children,
}: {
  /** Nothing to say: null. */
  tip: string | null;
  /** The keys that do the same, after the words. */
  shortcut?: string;
  side?: "top" | "right";
  /** Only when the text the control marks with `data-full-name` does
      not fit in its row. */
  cut?: boolean;
  children: ReactElement;
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <Tooltip
      open={open && tip !== null}
      onOpenChange={(next) => setOpen(next && wanted(trigger.current, cut))}
    >
      <TooltipTrigger asChild ref={trigger}>
        {children}
      </TooltipTrigger>
      {/* With no id, the open tooltip does not join the description of
          the control: a screen reader would hear the words twice. */}
      <TooltipContent side={side} id="">
        {tip}
        {shortcut && <kbd className="ml-2 font-ui text-[11px] text-muted">{shortcut}</kbd>}
      </TooltipContent>
    </Tooltip>
  );
}

function wanted(trigger: HTMLElement | null, cut: boolean): boolean {
  if (!trigger || trigger.matches("[aria-haspopup][aria-expanded='true']")) return false;
  return (!cut || nameIsCut(trigger)) && isPointedAt(trigger);
}
