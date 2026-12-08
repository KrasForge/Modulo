import { useMemo, useState } from "react";
import { Check, ChevronDown, ChevronRight, X } from "lucide-react";
import { Button, ScrollArea, cn } from "@/ui";
import { SearchInput } from "../../features/workspace/viewkit";
import { classifyTag, groupTagFacets, type ClassifiedTag, type FacetGroup } from "../../features/workspace/mediaTagFacets";

/** Values shown per section before "Show more". */
const SECTION_LIMIT: Record<string, number> = { Topics: 25 };
const DEFAULT_LIMIT = 8;
/** Sections open on first render; the rest start collapsed. */
const OPEN_BY_DEFAULT = new Set(["Lists", "Tier", "Priority", "Prefixed", "Language", "Topics"]);

const collectionLabel = (slug: string) => {
  const words = slug.replace(/-/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
};

function displayLabel(entry: Pick<ClassifiedTag, "facet" | "label" | "tag">): string {
  return entry.facet === "Collection" ? collectionLabel(entry.tag) : entry.label;
}

/**
 * Right-hand tag facets for media views, grouped into sections (lists,
 * collection, tier, priority, language, place, topics…). Tags from different
 * sections narrow the result together; two values from a section such as
 * Priority or Language show items with either.
 */
export function MediaTagSidebar({
  facets,
  selected,
  onToggle,
  onClear,
  className,
}: {
  facets: Array<{ tag: string; count: number }>;
  selected: string[];
  onToggle: (tag: string) => void;
  onClear: () => void;
  className?: string;
}) {
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const selectedKeys = useMemo(
    () => new Set(selected.map((tag) => tag.toLowerCase())),
    [selected],
  );
  const groups = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return groupTagFacets(
      facets.filter((facet) => !selectedKeys.has(facet.tag.toLowerCase())),
    )
      .map((group) => ({
        ...group,
        tags: needle
          ? group.tags.filter(
              (entry) =>
                entry.tag.toLowerCase().includes(needle) ||
                group.group.toLowerCase().includes(needle),
            )
          : group.tags,
      }))
      .filter((group) => group.tags.length > 0);
  }, [facets, query, selectedKeys]);
  const countFor = (tag: string) =>
    facets.find((facet) => facet.tag.toLowerCase() === tag.toLowerCase())
      ?.count ?? 0;
  const keyOf = (group: FacetGroup) => `${group.facet}:${group.group}`;
  const isOpen = (group: FacetGroup) =>
    Boolean(query) ||
    (OPEN_BY_DEFAULT.has(group.facet)
      ? !collapsed.has(keyOf(group))
      : collapsed.has(keyOf(group)));
  const toggleOpen = (group: FacetGroup) =>
    setCollapsed((current) => {
      const next = new Set(current);
      if (next.has(keyOf(group))) next.delete(keyOf(group));
      else next.add(keyOf(group));
      return next;
    });

  return (
    <aside
      id="media-tag-sidebar"
      aria-label="Filter by tags"
      className={cn(
        "flex w-64 shrink-0 flex-col border-l border-border bg-background",
        className,
      )}
    >
      <div className="flex h-10 shrink-0 items-center gap-2 border-b border-border px-3">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          Tags
        </h3>
        <span className="text-xs tabular-nums text-muted-foreground">
          {facets.length}
        </span>
        {selected.length > 0 && (
          <Button
            size="sm"
            variant="ghost"
            className="ml-auto h-7 px-2 text-xs"
            onClick={onClear}
          >
            Clear
          </Button>
        )}
      </div>
      <div className="shrink-0 border-b border-border p-2">
        <SearchInput
          value={query}
          onChange={setQuery}
          label="Search tags"
          placeholder="Search tags"
          className="sm:max-w-none"
        />
      </div>
      {selected.length > 0 && (
        <ul
          className="shrink-0 space-y-0.5 border-b border-border p-2"
          aria-label="Selected tags"
        >
          {selected.map((tag) => {
            const entry = classifyTag(tag);
            return (
              <li key={tag}>
                <button
                  type="button"
                  aria-label={`Remove tag ${tag}`}
                  onClick={() => onToggle(tag)}
                  className="flex w-full items-center gap-2 rounded-md bg-primary/10 px-2 py-1 text-left text-xs font-medium text-foreground hover:bg-primary/15"
                >
                  <Check
                    className="size-3.5 shrink-0 text-primary"
                    aria-hidden="true"
                  />
                  <span className="min-w-0 flex-1 truncate">
                    {entry.facet !== "Topics" && (
                      <span className="text-muted-foreground">{entry.group}: </span>
                    )}
                    {displayLabel(entry)}
                  </span>
                  <span className="tabular-nums text-muted-foreground">
                    {countFor(tag)}
                  </span>
                  <X
                    className="size-3.5 shrink-0 text-muted-foreground"
                    aria-hidden="true"
                  />
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {/* Radix wraps content in display:table, which lets long tags widen the panel. */}
      <ScrollArea className="min-h-0 flex-1 [&_[data-radix-scroll-area-viewport]>div]:!block">
        {groups.length === 0 ? (
          <p className="p-3 text-xs text-muted-foreground">
            {query ? "No matching tags." : "No other tags in these results."}
          </p>
        ) : (
          <div className="py-1">
            {groups.map((group) => {
              const key = keyOf(group);
              const open = isOpen(group);
              const limit = SECTION_LIMIT[group.facet] ?? DEFAULT_LIMIT;
              const showAll = expanded.has(key) || Boolean(query);
              const shown = showAll ? group.tags : group.tags.slice(0, limit);
              const Chevron = open ? ChevronDown : ChevronRight;
              return (
                <section key={key} aria-label={group.group} className="px-2 py-1">
                  <button
                    type="button"
                    aria-expanded={open}
                    onClick={() => toggleOpen(group)}
                    className="flex w-full items-center gap-1.5 rounded-md px-1 py-1 text-left text-xxs font-semibold uppercase tracking-wide text-muted-foreground hover:text-foreground"
                  >
                    <Chevron className="size-3 shrink-0" aria-hidden="true" />
                    <span className="flex-1 truncate">{group.group}</span>
                    <span className="tabular-nums font-normal">{group.tags.length}</span>
                  </button>
                  {open && (
                    <ul className="space-y-0.5 pt-0.5">
                      {shown.map((entry) => (
                        <li key={entry.tag}>
                          <button
                            type="button"
                            aria-label={`Filter by tag ${entry.tag} (${entry.count})`}
                            onClick={() => onToggle(entry.tag)}
                            className="flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
                          >
                            <span className="min-w-0 flex-1 truncate" title={entry.tag}>
                              {displayLabel(entry)}
                            </span>
                            <span className="tabular-nums">{entry.count}</span>
                          </button>
                        </li>
                      ))}
                      {!showAll && group.tags.length > limit && (
                        <li>
                          <button
                            type="button"
                            onClick={() =>
                              setExpanded((current) => new Set(current).add(key))
                            }
                            className="w-full rounded-md px-2 py-1 text-left text-xs text-primary hover:bg-muted"
                          >
                            Show {group.tags.length - limit} more
                          </button>
                        </li>
                      )}
                    </ul>
                  )}
                </section>
              );
            })}
          </div>
        )}
      </ScrollArea>
    </aside>
  );
}
