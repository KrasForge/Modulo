// Knowledge Graph — adds the canvas of links to Notes (notesPlugin asks whether this plugin is on). It has no tab of its
// own; its old address leads to that canvas (movedViewPath).
import type { PluginModule } from '../types';

const graphPlugin: PluginModule = { activate() { /* The canvas is a part of Notes. */ } };

export default graphPlugin;
