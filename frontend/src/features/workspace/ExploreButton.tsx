// Hands any record, note or story to an Exploration session in Information Intake ("Explore").
import { Compass } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { Button, type ButtonProps } from '@/ui';
import { useOptionalPlugins } from './plugins/pluginsContext';
import { exploreRoute } from './explore';
import type { NotePanelProps } from './plugins/types';


export function ExploreButton({ title, url, label = 'Explore', variant = 'ghost', size = 'sm', className }: {
  title: string; url?: string; label?: string; variant?: ButtonProps['variant']; size?: ButtonProps['size']; className?: string;
}) {
  const navigate = useNavigate();
  const plugins = useOptionalPlugins();
  if (plugins && !plugins.isEnabled('information-intake')) return null;
  return <Button size={size} variant={variant} className={className} title="Start an Exploration from this"
    onClick={() => navigate(`/app/${exploreRoute(title, url)}`)}><Compass />{label}</Button>;
}

/** Note panel: start an Exploration from the open note's topic. */
export function ExploreNotePanel({ note }: NotePanelProps) {
  const plugins = useOptionalPlugins();
  if (plugins && !plugins.isEnabled('information-intake')) {
    return (
      <div className="rounded-xl border border-border/70 bg-surface/40 p-3 text-xs text-muted-foreground">
        Enable Information Intake to launch explorations from notes.
      </div>
    );
  }
  return (
    <div className="space-y-2.5 rounded-xl border border-border/70 bg-surface/40 p-3 text-xs">
      <p className="leading-relaxed text-muted-foreground">
        Launch a guided Noesis exploration session seeded with <span className="font-medium text-foreground">{note.title || 'this note'}</span>.
      </p>
      <ExploreButton title={note.title || 'Untitled Note'} label="Explore this topic" variant="primary" className="h-8 w-full justify-center gap-1.5 text-xs" />
    </div>
  );
}
