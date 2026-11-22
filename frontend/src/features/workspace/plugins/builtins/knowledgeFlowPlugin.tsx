import type { PluginModule } from '../types';

// Owns the knowledge-flow state namespace (handoffs between stages). Its views arrive with the flow overview.
const knowledgeFlowPlugin: PluginModule = { activate() {} };
export default knowledgeFlowPlugin;
