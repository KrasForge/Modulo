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
  return <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground"><span>Curious where this leads?</span><ExploreButton title={note.title} label="Explore this topic" variant="outline" /></div>;
}
