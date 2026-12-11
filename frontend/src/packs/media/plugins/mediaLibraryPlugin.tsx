/* eslint-disable react-refresh/only-export-components -- lazy plugin module exports a descriptor beside its private React surface */
import { BookOpen, Eye, Gamepad2, Headphones, Mic, PenLine, Theater, Tv, type LucideIcon } from 'lucide-react';
import { MediaLibraryView } from '../MediaLibraryView';
import { MEDIA_FAMILIES, mediaFamilyTypes, mediaFamilyViewId, type MediaFamily } from '../../../features/workspace/mediaLibrary';
import { usePlugins } from '../../../features/workspace/plugins/pluginsContext';
import type { PluginModule } from '../../../features/workspace/plugins/types';

function MediaLibrarySurface() {
  return <MediaLibraryView />;
}

const FAMILY_ICONS: Record<MediaFamily, LucideIcon> = {
  Written: PenLine, Seen: Eye, Watched: Tv, Listened: Headphones, Spoken: Mic, Played: Gamepad2, Live: Theater,
};

/** One tab per media family; its type chips are the family's installed per-type plugins. */
function MediaFamilySurface({ family }: { family: MediaFamily }) {
  const plugins = usePlugins();
  const types = mediaFamilyTypes(family).filter((definition) => plugins.isEnabled(definition.pluginId)).map((definition) => definition.type);
  return <MediaLibraryView formats={types} title={family} icon={FAMILY_ICONS[family]} />;
}

const plugin: PluginModule = {
  activate(ctx) {
    ctx.addView({ id: 'media-library', label: 'All media', icon: BookOpen, order: 80, mode: 'media', section: 'Library', component: MediaLibrarySurface });
    MEDIA_FAMILIES.forEach((family, index) => {
      const FamilyView = () => <MediaFamilySurface family={family} />;
      ctx.addView({
        id: mediaFamilyViewId(family), label: family, icon: FAMILY_ICONS[family], order: 140 + index,
        mode: 'media', section: 'By format', hideWithoutChildren: true, component: FamilyView,
      });
    });
  },
};

export default plugin;
