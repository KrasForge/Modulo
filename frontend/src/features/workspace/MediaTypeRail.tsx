import type { LucideIcon } from "lucide-react";
import { Layers } from "lucide-react";
import { ScrollArea, cn } from "@/ui";
import type { MediaType } from "./mediaLibrary";
import { MEDIA_TYPE_ICONS } from "../../packs/media/mediaVisuals";

export interface MediaTypeRailGroup {
  /** Family heading; omitted when the rail lists a single family. */
  label?: string;
  types: Array<{ type: MediaType; label: string; count: number }>;
}

/** Left-hand media type navigation for the library and family views. */
export function MediaTypeRail({
  groups,
  total,
  value,
  onChange,
  allIcon: AllIcon = Layers,
  className,
}: {
  groups: MediaTypeRailGroup[];
  total: number;
  value: MediaType | "All";
  onChange: (value: MediaType | "All") => void;
  allIcon?: LucideIcon;
  className?: string;
}) {
  return (
    <nav
      aria-label="Filter by media type"
      className={cn(
        "flex w-52 shrink-0 flex-col border-r border-border bg-background",
        className,
      )}
    >
      <ScrollArea className="min-h-0 flex-1">
        <div className="flex flex-col gap-0.5 p-2">
          <RailItem
            icon={AllIcon}
            label="All"
            count={total}
            active={value === "All"}
            onClick={() => onChange("All")}
          />
          {groups.map((group, index) => (
            <div key={group.label ?? index} className="flex flex-col gap-0.5">
              {group.label && (
                <h3 className="px-2 pb-1 pt-3 text-xxs font-semibold uppercase tracking-wide text-muted-foreground">
                  {group.label}
                </h3>
              )}
              {group.types.map((entry) => (
                <RailItem
                  key={entry.type}
                  icon={MEDIA_TYPE_ICONS[entry.type]}
                  label={entry.label}
                  count={entry.count}
                  active={value === entry.type}
                  onClick={() => onChange(entry.type)}
                />
              ))}
            </div>
          ))}
        </div>
      </ScrollArea>
    </nav>
  );
}

function RailItem({
  icon: Icon,
  label,
  count,
  active,
  onClick,
}: {
  icon: LucideIcon;
  label: string;
  count: number;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-current={active ? "page" : undefined}
      onClick={onClick}
      className={cn(
        "flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-xs transition-colors",
        active
          ? "bg-secondary font-medium text-foreground"
          : "text-muted-foreground hover:bg-muted hover:text-foreground",
        count === 0 && !active && "opacity-60",
      )}
    >
      <Icon className="size-3.5 shrink-0" aria-hidden="true" />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      <span className="tabular-nums text-xxs text-muted-foreground">{count}</span>
    </button>
  );
}
