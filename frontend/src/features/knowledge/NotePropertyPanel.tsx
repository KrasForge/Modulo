import { useEffect, useId, useRef, useState } from 'react';
import {
  Calendar,
  Check,
  ChevronRight,
  Clock,
  Download,
  FileText,
  Hash,
  Link2,
  ListFilter,
  MoreHorizontal,
  Plus,
  RefreshCw,
  SlidersHorizontal,
  Tags,
  ToggleLeft,
  Trash2,
  Type,
  Upload,
} from 'lucide-react';
import {
  Badge,
  Button,
  Combobox,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Input,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Switch,
  Textarea,
  cn,
} from '@/ui';
import { authenticatedRequest } from '../../services/authenticatedRequest';
import {
  readPropertyFrontmatter,
  validateProperty,
  writePropertyFrontmatter,
  type PropertyDefinition,
  type PropertyValue,
} from './propertyFrontmatter';

interface Snapshot {
  noteId: number;
  version: number;
  values: Record<string, PropertyValue>;
}

const PROPERTY_TYPES = [
  { value: 'text', label: 'Text' },
  { value: 'number', label: 'Number' },
  { value: 'boolean', label: 'Checkbox' },
  { value: 'date', label: 'Date' },
  { value: 'datetime', label: 'Date & time' },
  { value: 'select', label: 'Select' },
  { value: 'multiSelect', label: 'Multi-select' },
  { value: 'link', label: 'URL link' },
  { value: 'noteReference', label: 'Note link' },
];

const KEY_SUGGESTIONS: Array<{ key: string; type: string; label: string }> = [
  { key: 'status', type: 'select', label: 'Status' },
  { key: 'due', type: 'date', label: 'Due date' },
  { key: 'priority', type: 'number', label: 'Priority' },
  { key: 'owner', type: 'noteReference', label: 'Owner note' },
  { key: 'reviewed', type: 'boolean', label: 'Reviewed' },
];

function PropertyTypeIcon({ type, className = 'size-3.5 shrink-0 text-muted-foreground' }: { type: string; className?: string }) {
  switch (type) {
    case 'number':
      return <Hash className={className} aria-hidden="true" />;
    case 'boolean':
      return <ToggleLeft className={className} aria-hidden="true" />;
    case 'date':
      return <Calendar className={className} aria-hidden="true" />;
    case 'datetime':
      return <Clock className={className} aria-hidden="true" />;
    case 'select':
      return <ListFilter className={className} aria-hidden="true" />;
    case 'multiSelect':
      return <Tags className={className} aria-hidden="true" />;
    case 'link':
      return <Link2 className={className} aria-hidden="true" />;
    case 'noteReference':
      return <FileText className={className} aria-hidden="true" />;
    default:
      return <Type className={className} aria-hidden="true" />;
  }
}

function defaultForType(def: PropertyDefinition, notes: { id: number; title: string }[]): PropertyValue {
  switch (def.type) {
    case 'boolean':
      return false;
    case 'number':
      return 0;
    case 'multiSelect':
      return [];
    case 'noteReference':
      return notes[0]?.id ?? 0;
    case 'select':
      return def.options[0] ?? '';
    default:
      return '';
  }
}

async function request<T>(path: string, body?: unknown, method = 'POST'): Promise<T> {
  const response = await authenticatedRequest(
    `/api/note-properties/${path}`,
    body === undefined ? undefined : { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) },
  );
  if (!response.ok) {
    throw new Error(
      response.status === 409
        ? 'This note changed elsewhere. Your input is retained. Load the current version before retrying.'
        : `Property request failed (${response.status}). Your input is retained.`,
    );
  }
  return response.json();
}

export function NotePropertyPanel({
  noteId,
  content,
  onSaved,
  notes,
  contentBusy = false,
  embedded = false,
}: {
  noteId: number;
  content: string;
  onSaved: (content: string) => void;
  notes: { id: number; title: string }[];
  contentBusy?: boolean;
  embedded?: boolean;
}) {
  const idPrefix = useId();
  const [definitions, setDefinitions] = useState<PropertyDefinition[]>([]);
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [values, setValues] = useState<Record<string, PropertyValue>>({});
  const [expanded, setExpanded] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [definingNew, setDefiningNew] = useState(false);

  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);

  const [newKey, setNewKey] = useState('');
  const [newType, setNewType] = useState('text');
  const [options, setOptions] = useState('');
  const active = useRef(true);

  useEffect(() => {
    active.current = true;
    setDirty(false);
    setError('');
    setNotice('');
    Promise.all([request<PropertyDefinition[]>('definitions'), request<Snapshot[]>('read', { noteIds: [noteId] })])
      .then(([defs, rows]) => {
        if (!active.current) return;
        const row = rows[0];
        setDefinitions(defs);
        setSnapshot(row);
        setValues(row?.values ?? {});
        if (row && Object.keys(row.values).length > 0) setExpanded(true);
      })
      .catch((e) => {
        if (active.current) setError(e instanceof Error ? e.message : 'Property request failed.');
      });
    return () => {
      active.current = false;
    };
  }, [noteId]);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (e) {
      if (active.current) setError(e instanceof Error ? e.message : 'Property request failed.');
    } finally {
      if (active.current) setBusy(false);
    }
  }

  function update(key: string, value: PropertyValue | undefined) {
    setValues((previous) => {
      const next = { ...previous };
      if (value === undefined) delete next[key];
      else next[key] = value;
      return next;
    });
    setDirty(true);
    setNotice('');
  }

  async function save() {
    if (!snapshot) return;
    await run(async () => {
      for (const def of definitions) {
        if (Object.prototype.hasOwnProperty.call(values, def.key)) validateProperty(def, values[def.key]);
      }
      const markdown = writePropertyFrontmatter(content, values, definitions);
      const result = await request<Snapshot[]>('document', {
        change: {
          noteId,
          version: snapshot.version,
          set: values,
          remove: Object.keys(snapshot.values).filter((key) => !Object.prototype.hasOwnProperty.call(values, key)),
        },
        markdown,
        expectedMarkdown: content,
      });
      setSnapshot(result[0]);
      setValues(result[0].values);
      setDirty(false);
      onSaved(markdown);
      setNotice('Properties saved.');
    });
  }

  function exportMarkdown() {
    try {
      const markdown = writePropertyFrontmatter(content, values, definitions);
      const url = URL.createObjectURL(new Blob([markdown], { type: 'text/markdown;charset=utf-8' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = `note-${noteId}.md`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  function importFrontmatter() {
    try {
      const parsed = readPropertyFrontmatter(content, definitions);
      setValues(parsed.values);
      setDirty(true);
      setExpanded(true);
      setError('');
      setNotice(
        parsed.unknown.length
          ? `Unknown property fields preserved: ${parsed.unknown.join(', ')}.`
          : 'Imported frontmatter into the property draft. Review and save.',
      );
    } catch (e) {
      setError((e as Error).message);
    }
  }

  function reloadCurrentVersion() {
    void run(async () => {
      const current = (await request<Snapshot[]>('read', { noteIds: [noteId] }))[0];
      setSnapshot(current);
      setNotice('Current version loaded. Your property input is retained; review before saving.');
    });
  }

  function defineAndAttach() {
    void run(async () => {
      const cleaned = newKey.trim().toLowerCase();
      if (!/^[a-z][a-z0-9_.-]{0,127}$/.test(cleaned)) {
        throw new Error('Use a lowercase property key beginning with a letter.');
      }
      const definition = await request<PropertyDefinition>(
        'definitions',
        {
          key: cleaned,
          title: cleaned.charAt(0).toUpperCase() + cleaned.slice(1),
          type: newType,
          options: ['select', 'multiSelect'].includes(newType)
            ? options
                .split('\n')
                .map((value) => value.trim())
                .filter(Boolean)
            : [],
          revision: 0,
        },
        'PUT',
      );
      setDefinitions((previous) => [...previous, definition]);
      update(definition.key, defaultForType(definition, notes));
      setNewKey('');
      setOptions('');
      setDefiningNew(false);
      setAddOpen(false);
      setExpanded(true);
    });
  }

  const activeDefs = definitions.filter((def) => Object.prototype.hasOwnProperty.call(values, def.key));
  const unsetDefs = definitions.filter((def) => !Object.prototype.hasOwnProperty.call(values, def.key));
  const disabled = busy || !snapshot || contentBusy;

  return (
    <section
      aria-label="Note properties"
      className={cn(
        'shrink-0',
        embedded
          ? 'rounded-xl border border-border/70 bg-surface/50'
          : 'border-b border-border bg-surface/40 px-4 py-2',
      )}
    >
      {/* Compact bar */}
      <div className={cn('flex items-center gap-2', embedded ? 'px-3 py-2' : '')}>
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          aria-expanded={expanded}
          className="flex min-w-0 items-center gap-1.5 rounded-md py-0.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
        >
          <ChevronRight
            className={cn('size-3.5 transition-transform', expanded && 'rotate-90')}
            aria-hidden="true"
          />
          <SlidersHorizontal className="size-3.5" aria-hidden="true" />
          <span>Properties</span>
          {activeDefs.length > 0 && (
            <span className="rounded-full bg-surface-2 px-1.5 py-0.2 text-xxs tabular-nums text-muted-foreground">
              {activeDefs.length}
            </span>
          )}
        </button>

        {dirty && (
          <Badge variant="warning" className="h-5 px-1.5 text-xxs font-medium">
            Unsaved
          </Badge>
        )}

        <div className="ml-auto flex items-center gap-1">
          {dirty && (
            <Button
              type="button"
              size="sm"
              variant="primary"
              disabled={disabled}
              aria-label="Save properties and Markdown"
              onClick={() => void save()}
              className="h-7 gap-1 px-2.5 text-xs"
            >
              <Check className="size-3.5" aria-hidden="true" />
              Save
            </Button>
          )}

          <Popover
            open={addOpen}
            onOpenChange={(next) => {
              setAddOpen(next);
              if (!next) setDefiningNew(false);
            }}
          >
            <PopoverTrigger asChild>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={disabled}
                className="h-7 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground"
              >
                <Plus className="size-3.5" aria-hidden="true" />
                Add
              </Button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-72 p-2.5">
              {!definingNew ? (
                <div className="space-y-2">
                  {unsetDefs.length > 0 && (
                    <div className="space-y-0.5">
                      <p className="px-2 pb-1 text-xxs font-medium uppercase tracking-wider text-muted-foreground">
                        Workspace properties
                      </p>
                      <div className="max-h-44 space-y-0.5 overflow-y-auto">
                        {unsetDefs.map((def) => (
                          <button
                            key={def.key}
                            type="button"
                            onClick={() => {
                              update(def.key, defaultForType(def, notes));
                              setExpanded(true);
                              setAddOpen(false);
                            }}
                            className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs text-foreground transition-colors hover:bg-surface-2"
                          >
                            <PropertyTypeIcon type={def.type} />
                            <span className="min-w-0 flex-1 truncate">{def.title}</span>
                            <span className="text-xxs text-muted-foreground">{def.type}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {unsetDefs.length === 0 && (
                    <p className="px-2 py-1 text-xs text-muted-foreground">
                      {definitions.length === 0
                        ? 'No properties defined yet.'
                        : 'All defined properties are already on this note.'}
                    </p>
                  )}

                  <div className="border-t border-border pt-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-8 w-full justify-start gap-1.5 text-xs"
                      onClick={() => setDefiningNew(true)}
                    >
                      <Plus className="size-3.5" aria-hidden="true" />
                      Define new property…
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <p className="text-xs font-medium text-foreground">New property</p>
                    <button
                      type="button"
                      onClick={() => setDefiningNew(false)}
                      className="text-xxs text-muted-foreground hover:text-foreground"
                    >
                      Back
                    </button>
                  </div>

                  {/* Quick presets */}
                  {KEY_SUGGESTIONS.some((s) => !definitions.some((d) => d.key === s.key)) && (
                    <div className="flex flex-wrap gap-1">
                      {KEY_SUGGESTIONS.filter((s) => !definitions.some((d) => d.key === s.key)).map((s) => (
                        <button
                          key={s.key}
                          type="button"
                          onClick={() => {
                            setNewKey(s.key);
                            setNewType(s.type);
                          }}
                          className="rounded-md border border-border bg-surface-2/60 px-1.5 py-0.5 text-xxs text-muted-foreground hover:border-border-strong hover:text-foreground"
                        >
                          {s.label}
                        </button>
                      ))}
                    </div>
                  )}

                  <div className="space-y-1">
                    <label htmlFor={`${idPrefix}-new-key`} className="text-xxs font-medium text-muted-foreground">
                      Property key
                    </label>
                    <Input
                      id={`${idPrefix}-new-key`}
                      value={newKey}
                      onChange={(e) => {
                        setNewKey(e.target.value);
                        const match = KEY_SUGGESTIONS.find((s) => s.key === e.target.value);
                        if (match) setNewType(match.type);
                      }}
                      placeholder="e.g. status, due, priority"
                      className="h-8 text-xs"
                    />
                  </div>

                  <div className="space-y-1">
                    <label htmlFor={`${idPrefix}-new-type`} className="text-xxs font-medium text-muted-foreground">
                      Property type
                    </label>
                    <Combobox
                      id={`${idPrefix}-new-type`}
                      className="h-8 text-xs"
                      value={newType}
                      onValueChange={setNewType}
                      options={PROPERTY_TYPES}
                    />
                  </div>

                  {['select', 'multiSelect'].includes(newType) && (
                    <div className="space-y-1">
                      <label htmlFor={`${idPrefix}-new-opts`} className="text-xxs font-medium text-muted-foreground">
                        Choices (one per line)
                      </label>
                      <Textarea
                        id={`${idPrefix}-new-opts`}
                        rows={3}
                        value={options}
                        onChange={(e) => setOptions(e.target.value)}
                        placeholder={'Draft\nIn Review\nPublished'}
                        className="text-xs"
                      />
                    </div>
                  )}

                  <Button
                    type="button"
                    size="sm"
                    variant="primary"
                    className="h-8 w-full text-xs"
                    disabled={busy || !newKey.trim()}
                    onClick={defineAndAttach}
                  >
                    Create & add property
                  </Button>
                </div>
              )}
            </PopoverContent>
          </Popover>

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                className="h-7 w-7 text-muted-foreground hover:text-foreground"
                aria-label="Property actions"
              >
                <MoreHorizontal className="size-3.5" aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-52">
              <DropdownMenuItem disabled={disabled} onSelect={() => void save()}>
                <Check className="size-3.5" aria-hidden="true" />
                Save properties & Markdown
              </DropdownMenuItem>
              <DropdownMenuItem disabled={disabled} onSelect={importFrontmatter}>
                <Upload className="size-3.5" aria-hidden="true" />
                Import from frontmatter
              </DropdownMenuItem>
              <DropdownMenuItem disabled={disabled} onSelect={exportMarkdown}>
                <Download className="size-3.5" aria-hidden="true" />
                Export Markdown with properties
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem disabled={disabled} onSelect={reloadCurrentVersion}>
                <RefreshCw className="size-3.5" aria-hidden="true" />
                Reload server version (keep input)
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      {/* Inline status / error alerts */}
      {error && (
        <p role="alert" className="mx-3 mb-2 rounded-md border border-destructive/30 bg-destructive/10 px-2.5 py-1.5 text-xs text-destructive">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="mx-3 mb-2 rounded-md border border-border bg-surface-2/60 px-2.5 py-1 text-xxs text-muted-foreground">
          {notice}
        </p>
      )}

      {/* Notion / Obsidian-style 2-column property table */}
      {expanded && (
        <fieldset
          disabled={disabled}
          className={cn(
            'max-h-52 overflow-y-auto border-t border-border/60',
            embedded ? 'px-3 py-2' : 'pt-2',
          )}
        >
          <legend className="sr-only">Typed note properties</legend>
          {activeDefs.length === 0 ? (
            <p className="py-1.5 text-xs text-muted-foreground">
              No properties set on this note. Click <span className="font-medium text-foreground">+ Add</span> to attach one.
            </p>
          ) : (
            <div className="divide-y divide-border/40">
              {activeDefs.map((def) => {
                const value = values[def.key];
                const inputId = `${idPrefix}-prop-${def.key}`;
                return (
                  <div
                    key={def.key}
                    className="group/prop flex flex-wrap items-center gap-2 py-1.5 sm:flex-nowrap"
                  >
                    <label
                      htmlFor={inputId}
                      className="flex w-36 shrink-0 items-center gap-1.5 truncate text-xs font-medium text-muted-foreground"
                      title={def.key}
                    >
                      <PropertyTypeIcon type={def.type} />
                      <span className="truncate">{def.title}</span>
                    </label>

                    <div className="min-w-0 flex-1">
                      {value === null ? (
                        <button
                          type="button"
                          onClick={() => update(def.key, defaultForType(def, notes))}
                          className="inline-flex h-7 items-center rounded-md border border-dashed border-border px-2 text-xs text-muted-foreground hover:border-border-strong hover:text-foreground"
                        >
                          Null — click to set value
                        </button>
                      ) : (
                        <PropertyInput
                          id={inputId}
                          hideLabel
                          definition={def}
                          value={value}
                          notes={notes}
                          onChange={(next) => update(def.key, next)}
                        />
                      )}
                    </div>

                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <button
                          type="button"
                          aria-label={`${def.title} options`}
                          className="flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground opacity-0 transition-opacity hover:bg-surface-2 hover:text-foreground focus-visible:opacity-100 group-hover/prop:opacity-100 coarse:opacity-100"
                        >
                          <MoreHorizontal className="size-3.5" aria-hidden="true" />
                        </button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="min-w-36">
                        {value !== null ? (
                          <DropdownMenuItem onSelect={() => update(def.key, null)}>
                            Set to null
                          </DropdownMenuItem>
                        ) : (
                          <DropdownMenuItem onSelect={() => update(def.key, defaultForType(def, notes))}>
                            Set value
                          </DropdownMenuItem>
                        )}
                        <DropdownMenuItem
                          onSelect={() => update(def.key, undefined)}
                          className="text-destructive focus:text-destructive"
                        >
                          <Trash2 className="size-3.5" aria-hidden="true" />
                          Remove from note
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                );
              })}
            </div>
          )}
        </fieldset>
      )}
    </section>
  );
}

export function PropertyInput({
  id,
  hideLabel = false,
  definition: def,
  value,
  onChange,
  notes,
}: {
  id?: string;
  hideLabel?: boolean;
  definition: PropertyDefinition;
  value: PropertyValue;
  onChange: (value: PropertyValue) => void;
  notes: { id: number; title: string }[];
}) {
  const autoId = useId();
  const inputId = id ?? autoId;

  if (def.type === 'multiSelect') {
    const selected = Array.isArray(value) ? value : [];
    return (
      <fieldset className="flex flex-wrap items-center gap-1.5">
        <legend className={hideLabel ? 'sr-only' : 'mb-1 text-xs font-medium text-muted-foreground'}>{def.title}</legend>
        {def.options.map((option) => {
          const active = selected.includes(option);
          return (
            <label
              key={option}
              className={cn(
                'inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2 py-0.5 text-xs transition-colors',
                active
                  ? 'border-primary/40 bg-primary/10 text-foreground'
                  : 'border-border bg-background text-muted-foreground hover:bg-surface-2',
              )}
            >
              <input
                type="checkbox"
                className="sr-only"
                checked={active}
                onChange={(event) =>
                  onChange(event.target.checked ? [...selected, option] : selected.filter((item) => item !== option))
                }
              />
              {option}
            </label>
          );
        })}
      </fieldset>
    );
  }

  if (def.type === 'boolean') {
    return (
      <div className="flex items-center gap-2 py-0.5">
        <Switch
          id={inputId}
          checked={value === true}
          onCheckedChange={(checked) => onChange(Boolean(checked))}
          aria-label={def.title}
        />
        {!hideLabel && (
          <label htmlFor={inputId} className="text-xs text-foreground">
            {def.title}
          </label>
        )}
      </div>
    );
  }

  if (def.type === 'select' || def.type === 'noteReference') {
    return (
      <div className="flex min-w-0 max-w-full flex-col gap-1">
        {!hideLabel && (
          <label htmlFor={inputId} className="text-xs font-medium text-muted-foreground">
            {def.title}
          </label>
        )}
        <Combobox
          id={inputId}
          className="h-7 min-w-[10rem] border-transparent bg-transparent px-2 text-xs shadow-none hover:border-border hover:bg-background focus:border-border focus:bg-background phone:min-h-10"
          value={String(value ?? '')}
          onValueChange={(next) => onChange(def.type === 'noteReference' ? Number(next) : next)}
          options={[
            { value: '', label: 'Empty' },
            ...(def.type === 'select'
              ? def.options.map((option) => ({ value: option, label: option }))
              : notes.map((note) => ({ value: String(note.id), label: `${note.title || 'Untitled'} (#${note.id})` }))),
          ]}
        />
      </div>
    );
  }

  return (
    <div className="flex min-w-0 max-w-full flex-col gap-1">
      {!hideLabel && (
        <label htmlFor={inputId} className="text-xs font-medium text-muted-foreground">
          {def.title}
          {def.type === 'datetime' ? ' (UTC, ISO 8601)' : ''}
        </label>
      )}
      <Input
        id={inputId}
        type={def.type === 'date' ? 'date' : def.type === 'number' ? 'number' : def.type === 'link' ? 'url' : 'text'}
        value={String(value ?? '')}
        step={def.type === 'number' ? 'any' : undefined}
        placeholder={def.type === 'datetime' ? 'YYYY-MM-DDTHH:mm:ssZ' : def.type === 'link' ? 'https://…' : 'Empty'}
        onChange={(event) =>
          onChange(def.type === 'number' && event.target.value !== '' ? Number(event.target.value) : event.target.value)
        }
        className="h-7 border-transparent bg-transparent px-2 text-xs shadow-none hover:border-border hover:bg-background focus-visible:border-border focus-visible:bg-background phone:min-h-10"
      />
    </div>
  );
}
