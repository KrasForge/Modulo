import { HOBBY_KITS } from '../hobbyKits';
import { AWARENESS_PLUGINS } from '../awareness/plugins';
// The plugin catalog: marketplace metadata (from plugins.ts) enriched with
// dependencies and lazy loaders. Every marketplace entry is runnable; keeping
// the metadata and code maps separate preserves lazy-loading and install state.

import {
  AUDIT_CORE_BROWSER_PLUGIN_ID,
  PRAXIS_TASKS_PLUGIN_ID,
  AUDIT_CORE_FINDINGS_PLUGIN_ID,
  AUDIT_CORE_OVERVIEW_PLUGIN_ID,
  AUDIT_CORE_REMEDIATION_PLUGIN_ID,
  AUDIT_CORE_REPORT_PLUGIN_ID,
  AUDIT_CORE_SCOPE_PLUGIN_ID,
  AUDIT_CORE_TESTS_PLUGIN_ID,
  AUDIT_CORE_THREATS_PLUGIN_ID,
  CAREER_DASHBOARD_PLUGIN_ID,
  CAREER_PROJECTS_PLUGIN_ID,
  CAREER_PROFILES_PLUGIN_ID,
  CAREER_OPPORTUNITIES_PLUGIN_ID,
  CAREER_PORTFOLIO_PLUGIN_ID,
  BUSINESS_CONTRACTS_PLUGIN_ID,
  BUSINESS_DASHBOARD_PLUGIN_ID,
  BUSINESS_DIRECTORY_PLUGIN_ID,
  BUSINESS_OBLIGATIONS_PLUGIN_ID,
  BUSINESS_OPERATIONS_PLUGIN_ID,
  BUSINESS_RECONCILIATION_PLUGIN_ID,
  CALENDAR_PLUGIN_ID,
  CANVAS_PLUGIN_ID,
  CHORA_PLUGIN_ID,
  CTI_ACTORS_PLUGIN_ID,
  CTI_DASHBOARD_PLUGIN_ID,
  CTI_DISCLOSURES_PLUGIN_ID,
  CTI_IDENTITIES_PLUGIN_ID,
  CTI_PLUGIN_IDS,
  CHECKLISTS_PLUGIN_ID,
  DATABASE_PLUGIN_ID,
  EDUCATION_ASSIGNMENTS_PLUGIN_ID,
  EDUCATION_CORE_PLUGIN_ID,
  EDUCATION_CURRICULUM_PLUGIN_ID,
  EDUCATION_DASHBOARD_PLUGIN_ID,
  EDUCATION_STUDY_PLUGIN_ID,
  EVIDENCE_CLAIMS_PLUGIN_ID,
  EVIDENCE_DASHBOARD_PLUGIN_ID,
  EVIDENCE_LIBRARY_PLUGIN_ID,
  EVIDENCE_REPRO_PLUGIN_ID,
  ELECTRONICS_DASHBOARD_PLUGIN_ID,
  ELECTRONICS_LAB_PLUGIN_ID,
  ELECTRONICS_PARTS_PLUGIN_ID,
  ELECTRONICS_PROJECTS_PLUGIN_ID,
  EUER_PLUGIN_ID,
  FINDINGS_PLUGIN_ID,
  GOBD_PLUGIN_ID,
  PAPERLESS_PLUGIN_ID,
  PAPERLESS_ACTIONS_PLUGIN_ID,
  GRAPH_PLUGIN_ID,
  HEALTH_TRACKER_PLUGIN_ID,
  HOBBY_STUDIO_PLUGIN_ID,
  HOBBY_STACK_PLUGIN_ID,
  HOBBY_PRACTICE_PLUGIN_ID,
  HOBBY_FUN_PLUGIN_ID,
  HOBBY_DASHBOARD_PLUGIN_ID,
  HOME_INVENTORY_PLUGIN_ID,
  HOME_MAINTENANCE_PLUGIN_ID,
  HOMELAB_ASSETS_PLUGIN_ID,
  HOMELAB_OPERATIONS_PLUGIN_ID,
  HOMELAB_DASHBOARD_PLUGIN_ID,
  INFORMATION_INTAKE_PLUGIN_ID,
  KNOWLEDGE_FLOW_PLUGIN_ID,
  AI_SUMMARY_PLUGIN_ID,
  AUTO_LINKER_PLUGIN_ID,
  FOCUS_PLUGIN_ID,
  GITHUB_SYNC_PLUGIN_ID,
  GRAPH_STATS_PLUGIN_ID,
  IPFS_ATTACH_PLUGIN_ID,
  LATEX_PLUGIN_ID,
  MERMAID_PLUGIN_ID,
  PDF_EXPORT_PLUGIN_ID,
  SEMANTIC_SEARCH_PLUGIN_ID,
  TIMESTAMP_PROOFS_PLUGIN_ID,
  WEB3_ID_PLUGIN_ID,
  JOURNAL_REFLECTION_PLUGIN_ID,
  LIFE_OS_DASHBOARD_PLUGIN_ID,
  LIFE_OS_EXPLORER_PLUGIN_ID,
  LIFE_OS_PORTABILITY_PLUGIN_ID,
  LIFE_OS_RELATIONS_PLUGIN_ID,
  LIFE_OS_REVIEW_PLUGIN_ID,
  MEAL_PLANNER_PLUGIN_ID,
  MEDIA_LIBRARY_PLUGIN_ID,
  MUSIC_DASHBOARD_PLUGIN_ID,
  MUSIC_LIBRARY_PLUGIN_ID,
  MUSIC_PRACTICE_PLUGIN_ID,
  MUSIC_PROJECTS_PLUGIN_ID,
  NOTES_PLUGIN_ID,
  OUTLINE_PLUGIN_ID,
  PARA_CAPTURE_PLUGIN_ID,
  PARA_CORE_PLUGIN_ID,
  PARA_DASHBOARD_PLUGIN_ID,
  PARA_GOALS_PLUGIN_ID,
  PARA_MIGRATION_PLUGIN_ID,
  PLANNER_PLUGIN_ID,
  PARA_REVIEW_PLUGIN_ID,
  PARA_TASKS_PLUGIN_ID,
  PERSONAL_CRM_PLUGIN_ID,
  PLACES_LIBRARY_PLUGIN_ID,
  PLUGINS,
  RECHNUNG_PLUGIN_ID,
  REPORTS_PLUGIN_ID,
  ROUTINES_PLUGIN_ID,
  PERSONAL_SOPS_PLUGIN_ID,
  SECURITY_DASHBOARD_PLUGIN_ID,
  SECURITY_INCIDENTS_PLUGIN_ID,
  SECURITY_INVENTORY_PLUGIN_ID,
  SECURITY_RESILIENCE_PLUGIN_ID,
  STYLE_STUDIO_PLUGIN_ID,
  SAVED_SEARCHES_PLUGIN_ID,
  TAGS_PLUGIN_ID,
  TIMELINE_PLUGIN_ID,
  TODO_PLUGIN_ID,
  TRAVEL_MOBILITY_PLUGIN_ID,
  VULN_KB_PLUGIN_ID,
  WORKOUT_PLANNER_PLUGIN_ID,
  WEALTH_BALANCE_PLUGIN_ID,
  WEALTH_CASHFLOW_PLUGIN_ID,
  WEALTH_DASHBOARD_PLUGIN_ID,
  WEALTH_INVESTMENTS_PLUGIN_ID,
  WARDROBE_CLOSET_PLUGIN_ID,
  WARDROBE_DASHBOARD_PLUGIN_ID,
  TTRPG_CAMPAIGNS_PLUGIN_ID,
  TTRPG_WORLD_PLUGIN_ID,
  TTRPG_SESSIONS_PLUGIN_ID,
  TTRPG_DASHBOARD_PLUGIN_ID,
  WISHLIST_PURCHASES_PLUGIN_ID,
  ZEITERFASSUNG_PLUGIN_ID,
  FINANCE_SUBSCRIPTIONS_PLUGIN_ID,
  WRITING_DASHBOARD_PLUGIN_ID,
  WRITING_EDITORIAL_PLUGIN_ID,
  WRITING_MANUSCRIPTS_PLUGIN_ID,
  WRITING_PUBLISHING_PLUGIN_ID,
} from '../plugins';
import { MEDIA_TYPE_PLUGIN_DEFINITIONS } from '../mediaLibrary';
import {
  DECISION_JOURNAL_PLUGIN_ID,
  SKILL_TREE_PLUGIN_ID,
  FLASHCARDS_PLUGIN_ID,
  FOUNDATION_TOOL_DEFINITIONS,
  LISTS_RANKINGS_PLUGIN_ID,
  MEDIA_DIARY_PLUGIN_ID,
  METADATA_RESOLVER_PLUGIN_ID,
  READING_ANNOTATIONS_PLUGIN_ID,
  READ_LATER_PLUGIN_ID,
  REMINDERS_PLUGIN_ID,
  UNIVERSAL_ATTACHMENTS_PLUGIN_ID,
} from '../foundationTools';
import {
  CALDAV_SYNC_PLUGIN_ID,
  FEEDS_READING_PLUGIN_ID,
  MANAGED_FILES_PLUGIN_ID,
  NOTIFICATION_GATEWAY_PLUGIN_ID,
  PDF_TOOLKIT_PLUGIN_ID,
  SELF_HOSTED_TOOL_DEFINITIONS,
} from '../selfHostedTools';
import type { PluginManifest, PluginModule } from './types';
import { PLUGIN_CAPABILITIES } from './pluginCapabilities';
import { CLOSED_WORLD_200_DEFINITIONS } from '../closedWorld200Plugins';
import { WORKSPACE_TOOLS } from '../workspaceTools/definitions';

interface Runnable {
  builtin?: boolean;
  dependencies?: string[];
  load: () => Promise<{ default: PluginModule }>;
}

const collection = (id: string, mode: string, order: number): Runnable => ({
  load: () => import('../../../packs/domain-collections/plugins/domainPackPlugins').then((module) => ({ default: module.collectionPlugin(id, mode, order) })),
});
const dashboard = (id: string, dependencies: string[]): Runnable => ({
  dependencies,
  load: () => import('../../../packs/domain-collections/plugins/domainPackPlugins').then((module) => ({ default: module.dashboardPlugin(id) })),
});
const ctiObject = (kind: import('../../cti/ctiApi').CtiKind, dependencies: string[] = []): Runnable => ({
  dependencies,
  load: () => import('./builtins/ctiObjectPlugins').then((module) => ({ default: module.ctiObjectPlugin(kind) })),
});
const advanced = (name: keyof typeof import('./builtins/advancedPlugins'), dependencies: string[] = []): Runnable => ({
  dependencies,
  load: () => import('./builtins/advancedPlugins').then((module) => ({ default: module[name] })),
});
const FOUNDATION_DEPENDENCIES: Record<string, string[]> = {
  [METADATA_RESOLVER_PLUGIN_ID]: [MEDIA_LIBRARY_PLUGIN_ID],
  [MEDIA_DIARY_PLUGIN_ID]: [MEDIA_LIBRARY_PLUGIN_ID],
  [LISTS_RANKINGS_PLUGIN_ID]: [MEDIA_LIBRARY_PLUGIN_ID],
  [UNIVERSAL_ATTACHMENTS_PLUGIN_ID]: [],
  [REMINDERS_PLUGIN_ID]: [PLANNER_PLUGIN_ID],
  [READING_ANNOTATIONS_PLUGIN_ID]: [MEDIA_LIBRARY_PLUGIN_ID],
  [FLASHCARDS_PLUGIN_ID]: [EDUCATION_CORE_PLUGIN_ID],
  [READ_LATER_PLUGIN_ID]: [],
};
const SELF_HOSTED_DEPENDENCIES: Record<string, string[]> = {
  [FEEDS_READING_PLUGIN_ID]: [READ_LATER_PLUGIN_ID],
  [PDF_TOOLKIT_PLUGIN_ID]: [UNIVERSAL_ATTACHMENTS_PLUGIN_ID],
  [MANAGED_FILES_PLUGIN_ID]: [UNIVERSAL_ATTACHMENTS_PLUGIN_ID],
  [CALDAV_SYNC_PLUGIN_ID]: [PLANNER_PLUGIN_ID, CALENDAR_PLUGIN_ID],
  [NOTIFICATION_GATEWAY_PLUGIN_ID]: [REMINDERS_PLUGIN_ID],
};

// Notes + Graph ship pre-installed. Other tools are installed on demand with
// explicit dependencies so their host surfaces always exist.
const RUNNABLE: Record<string, Runnable> = {
  ...Object.fromEntries(AWARENESS_PLUGINS.map(plugin => [plugin.id, {
    dependencies: plugin.id === 'daily-briefing' ? ['topic-watchlists', KNOWLEDGE_FLOW_PLUGIN_ID] : plugin.id === 'topic-watchlists' ? ['newsletter-inbox', FEEDS_READING_PLUGIN_ID, READ_LATER_PLUGIN_ID, PARA_CORE_PLUGIN_ID] : [NOTES_PLUGIN_ID],
    load: () => import('../awareness/plugins').then(async module => ({ default: await module.awarenessPlugin(plugin.id) })),
  } satisfies Runnable])),
  ...Object.fromEntries(WORKSPACE_TOOLS.map(tool => [tool.id, {
    dependencies: tool.id === 'project-workspaces' ? [NOTES_PLUGIN_ID, 'decision-journal', 'executable-runbooks', 'workspace-capsules'] : [NOTES_PLUGIN_ID],
    load: () => import('../workspaceTools/plugin').then(async module => ({ default: await module.workspaceToolPlugin(tool.id) })),
  } satisfies Runnable])),
  [LATEX_PLUGIN_ID]: advanced('latexPlugin', [NOTES_PLUGIN_ID]),
  [AI_SUMMARY_PLUGIN_ID]: advanced('aiSummaryPlugin', [NOTES_PLUGIN_ID]),
  [GITHUB_SYNC_PLUGIN_ID]: advanced('githubSyncPlugin', [NOTES_PLUGIN_ID]),
  [MERMAID_PLUGIN_ID]: advanced('mermaidPlugin', [NOTES_PLUGIN_ID]),
  [PDF_EXPORT_PLUGIN_ID]: advanced('pdfExportPlugin', [NOTES_PLUGIN_ID]),
  [GRAPH_STATS_PLUGIN_ID]: advanced('graphStatsPlugin', [GRAPH_PLUGIN_ID]),
  [WEB3_ID_PLUGIN_ID]: advanced('web3IdentityPlugin'),
  [FOCUS_PLUGIN_ID]: advanced('focusPlugin'),
  [IPFS_ATTACH_PLUGIN_ID]: advanced('ipfsAttachPlugin', [NOTES_PLUGIN_ID]),
  [TIMESTAMP_PROOFS_PLUGIN_ID]: advanced('timestampProofsPlugin', [NOTES_PLUGIN_ID]),
  [SEMANTIC_SEARCH_PLUGIN_ID]: advanced('semanticSearchPlugin', [NOTES_PLUGIN_ID]),
  [AUTO_LINKER_PLUGIN_ID]: advanced('autoLinkerPlugin', [NOTES_PLUGIN_ID]),
  [CHORA_PLUGIN_ID]: { load: () => import('./builtins/choraPlugin') },
  [PRAXIS_TASKS_PLUGIN_ID]: { load: () => import('./builtins/praxisTasksPlugin') },
  [AUDIT_CORE_BROWSER_PLUGIN_ID]: { load: () => import('../../../packs/audit-core/plugins/auditCoreBrowserPlugin') },
  [AUDIT_CORE_OVERVIEW_PLUGIN_ID]: { dependencies: [AUDIT_CORE_BROWSER_PLUGIN_ID], load: () => import('../../../packs/audit-core/plugins/auditCoreOverviewPlugin') },
  [AUDIT_CORE_SCOPE_PLUGIN_ID]: { dependencies: [AUDIT_CORE_BROWSER_PLUGIN_ID], load: () => import('../../../packs/audit-core/plugins/auditCoreScopePlugin') },
  [AUDIT_CORE_THREATS_PLUGIN_ID]: { dependencies: [AUDIT_CORE_BROWSER_PLUGIN_ID], load: () => import('../../../packs/audit-core/plugins/auditCoreThreatsPlugin') },
  [AUDIT_CORE_FINDINGS_PLUGIN_ID]: { dependencies: [AUDIT_CORE_BROWSER_PLUGIN_ID], load: () => import('../../../packs/audit-core/plugins/auditCoreFindingsPlugin') },
  [AUDIT_CORE_TESTS_PLUGIN_ID]: { dependencies: [AUDIT_CORE_BROWSER_PLUGIN_ID], load: () => import('../../../packs/audit-core/plugins/auditCoreTestsPlugin') },
  [AUDIT_CORE_REPORT_PLUGIN_ID]: { dependencies: [AUDIT_CORE_BROWSER_PLUGIN_ID], load: () => import('../../../packs/audit-core/plugins/auditCoreReportPlugin') },
  [AUDIT_CORE_REMEDIATION_PLUGIN_ID]: { dependencies: [AUDIT_CORE_BROWSER_PLUGIN_ID], load: () => import('../../../packs/audit-core/plugins/auditCoreRemediationPlugin') },
  'cti-actors': ctiObject('actor'),
  [CTI_IDENTITIES_PLUGIN_ID]: ctiObject('identity', [CTI_ACTORS_PLUGIN_ID]),
  'cti-infrastructure': ctiObject('infrastructure'),
  'cti-malware': ctiObject('malware', [EVIDENCE_LIBRARY_PLUGIN_ID]),
  'cti-indicators': ctiObject('indicator'),
  'cti-campaigns': ctiObject('campaign', [CTI_ACTORS_PLUGIN_ID]),
  'cti-victims': ctiObject('victim'),
  'cti-leads': ctiObject('lead'),
  'cti-watches': ctiObject('watch'),
  'cti-enrichment': ctiObject('enrichment'),
  'cti-transactions': ctiObject('transaction', [CTI_IDENTITIES_PLUGIN_ID]),
  'cti-tasks': ctiObject('task'),
  'cti-findings': ctiObject('finding'),
  [CTI_DISCLOSURES_PLUGIN_ID]: { load: () => import('./builtins/ctiDisclosuresPlugin') },
  [CTI_DASHBOARD_PLUGIN_ID]: {
    dependencies: CTI_PLUGIN_IDS.filter((id) => id !== CTI_DASHBOARD_PLUGIN_ID),
    load: () => import('./builtins/ctiDashboardPlugin'),
  },
  [SECURITY_INVENTORY_PLUGIN_ID]: collection(SECURITY_INVENTORY_PLUGIN_ID, 'security', 20),
  [SECURITY_RESILIENCE_PLUGIN_ID]: collection(SECURITY_RESILIENCE_PLUGIN_ID, 'security', 30),
  [SECURITY_INCIDENTS_PLUGIN_ID]: collection(SECURITY_INCIDENTS_PLUGIN_ID, 'security', 40),
  [SECURITY_DASHBOARD_PLUGIN_ID]: dashboard('security', [SECURITY_INVENTORY_PLUGIN_ID, SECURITY_RESILIENCE_PLUGIN_ID, SECURITY_INCIDENTS_PLUGIN_ID]),
  // Personal finance (2026-11-23): one structured store behind the Money tabs.
  [WEALTH_BALANCE_PLUGIN_ID]: { load: () => import('./builtins/financePlugins').then((module) => ({ default: module.netWorthPlugin })) },
  [WEALTH_CASHFLOW_PLUGIN_ID]: { load: () => import('./builtins/financePlugins').then((module) => ({ default: module.cashflowPlugin })) },
  [WEALTH_INVESTMENTS_PLUGIN_ID]: { load: () => import('./builtins/financePlugins').then((module) => ({ default: module.investmentsPlugin })) },
  [WEALTH_DASHBOARD_PLUGIN_ID]: dashboard('wealth', [WEALTH_BALANCE_PLUGIN_ID, WEALTH_CASHFLOW_PLUGIN_ID, WEALTH_INVESTMENTS_PLUGIN_ID]),
  [EVIDENCE_LIBRARY_PLUGIN_ID]: collection(EVIDENCE_LIBRARY_PLUGIN_ID, 'evidence', 20),
  [EVIDENCE_CLAIMS_PLUGIN_ID]: collection(EVIDENCE_CLAIMS_PLUGIN_ID, 'evidence', 30),
  [EVIDENCE_REPRO_PLUGIN_ID]: collection(EVIDENCE_REPRO_PLUGIN_ID, 'evidence', 40),
  [EVIDENCE_DASHBOARD_PLUGIN_ID]: dashboard('evidence', [EVIDENCE_LIBRARY_PLUGIN_ID, EVIDENCE_CLAIMS_PLUGIN_ID, EVIDENCE_REPRO_PLUGIN_ID]),
  [CAREER_PORTFOLIO_PLUGIN_ID]: { load: () => import('./builtins/careerCvPlugin') },
  [CAREER_PROJECTS_PLUGIN_ID]: collection(CAREER_PROJECTS_PLUGIN_ID, 'career', 22),
  [CAREER_PROFILES_PLUGIN_ID]: collection(CAREER_PROFILES_PLUGIN_ID, 'career', 24),
  [CAREER_OPPORTUNITIES_PLUGIN_ID]: { load: () => import('./builtins/careerApplicationsPlugin') },
  [CAREER_DASHBOARD_PLUGIN_ID]: dashboard('career', [CAREER_PORTFOLIO_PLUGIN_ID, CAREER_PROJECTS_PLUGIN_ID, CAREER_PROFILES_PLUGIN_ID, CAREER_OPPORTUNITIES_PLUGIN_ID]),
  [WRITING_MANUSCRIPTS_PLUGIN_ID]: collection(WRITING_MANUSCRIPTS_PLUGIN_ID, 'writing', 20),
  [WRITING_EDITORIAL_PLUGIN_ID]: collection(WRITING_EDITORIAL_PLUGIN_ID, 'writing', 30),
  [WRITING_PUBLISHING_PLUGIN_ID]: collection(WRITING_PUBLISHING_PLUGIN_ID, 'writing', 40),
  [WRITING_DASHBOARD_PLUGIN_ID]: dashboard('writing', [WRITING_MANUSCRIPTS_PLUGIN_ID, WRITING_EDITORIAL_PLUGIN_ID, WRITING_PUBLISHING_PLUGIN_ID]),
  [NOTES_PLUGIN_ID]: {
    builtin: true,
    load: () => import('./builtins/notesPlugin'),
  },
  [GRAPH_PLUGIN_ID]: {
    builtin: true,
    load: () => import('./builtins/graphPlugin'),
  },
  [OUTLINE_PLUGIN_ID]: {
    dependencies: [NOTES_PLUGIN_ID],
    load: () => import('./builtins/outlinePlugin'),
  },
  [DATABASE_PLUGIN_ID]: {
    dependencies: [NOTES_PLUGIN_ID],
    load: () => import('./builtins/databasePlugin'),
  },
  [CANVAS_PLUGIN_ID]: {
    load: () => import('./builtins/canvasPlugin'),
  },
  [CALENDAR_PLUGIN_ID]: {
    dependencies: [PLANNER_PLUGIN_ID],
    load: () => import('./builtins/calendarPlugin'),
  },
  [TIMELINE_PLUGIN_ID]: {
    load: () => import('./builtins/timelinePlugin'),
  },
  [TAGS_PLUGIN_ID]: {
    load: () => import('./builtins/tagExplorerPlugin'),
  },
  [SAVED_SEARCHES_PLUGIN_ID]: {
    load: () => import('./builtins/savedSearchesPlugin'),
  },
  [FINDINGS_PLUGIN_ID]: {
    dependencies: [NOTES_PLUGIN_ID],
    load: () => import('./builtins/findingsPlugin'),
  },
  kanban: {
    load: () => import('./builtins/kanbanPlugin'),
  },
  [CHECKLISTS_PLUGIN_ID]: {
    dependencies: [NOTES_PLUGIN_ID],
    load: () => import('./builtins/checklistsPlugin'),
  },
  [VULN_KB_PLUGIN_ID]: {
    dependencies: [FINDINGS_PLUGIN_ID],
    load: () => import('./builtins/vulnKbPlugin'),
  },
  [REPORTS_PLUGIN_ID]: {
    dependencies: [FINDINGS_PLUGIN_ID],
    load: () => import('./builtins/reportsPlugin'),
  },
  [RECHNUNG_PLUGIN_ID]: {
    dependencies: [NOTES_PLUGIN_ID],
    load: () => import('../../../packs/freelancer/plugins/rechnungPlugin'),
  },
  [ZEITERFASSUNG_PLUGIN_ID]: {
    load: () => import('../../../packs/freelancer/plugins/zeiterfassungPlugin'),
  },
  [EUER_PLUGIN_ID]: {
    dependencies: [RECHNUNG_PLUGIN_ID],
    load: () => import('../../../packs/freelancer/plugins/euerPlugin'),
  },
  [GOBD_PLUGIN_ID]: {
    load: () => import('../../../packs/freelancer/plugins/gobdPlugin'),
  },
  [PAPERLESS_PLUGIN_ID]: {
    dependencies: [PAPERLESS_ACTIONS_PLUGIN_ID, PARA_CORE_PLUGIN_ID, PARA_TASKS_PLUGIN_ID],
    load: () => import('../../../packs/paperless/plugins/paperlessPlugin'),
  },
  [PAPERLESS_ACTIONS_PLUGIN_ID]: {
    load: () => import('../../../packs/paperless/plugins/paperlessActionsPlugin'),
  },
  [BUSINESS_DIRECTORY_PLUGIN_ID]: { load: () => import('../../../packs/business-admin/plugins/businessDirectoryPlugin') },
  [BUSINESS_CONTRACTS_PLUGIN_ID]: { dependencies: [BUSINESS_DIRECTORY_PLUGIN_ID], load: () => import('../../../packs/business-admin/plugins/businessContractsPlugin') },
  [BUSINESS_RECONCILIATION_PLUGIN_ID]: { dependencies: [RECHNUNG_PLUGIN_ID, EUER_PLUGIN_ID], load: () => import('../../../packs/business-admin/plugins/businessReconciliationPlugin') },
  [BUSINESS_OBLIGATIONS_PLUGIN_ID]: { dependencies: [PLANNER_PLUGIN_ID], load: () => import('../../../packs/business-admin/plugins/businessObligationsPlugin') },
  [BUSINESS_OPERATIONS_PLUGIN_ID]: { dependencies: [BUSINESS_DIRECTORY_PLUGIN_ID, PLANNER_PLUGIN_ID], load: () => import('../../../packs/business-admin/plugins/businessOperationsPlugin') },
  [BUSINESS_DASHBOARD_PLUGIN_ID]: { dependencies: [BUSINESS_DIRECTORY_PLUGIN_ID, BUSINESS_CONTRACTS_PLUGIN_ID, BUSINESS_RECONCILIATION_PLUGIN_ID, BUSINESS_OBLIGATIONS_PLUGIN_ID, BUSINESS_OPERATIONS_PLUGIN_ID, RECHNUNG_PLUGIN_ID, ZEITERFASSUNG_PLUGIN_ID, EUER_PLUGIN_ID, GOBD_PLUGIN_ID], load: () => import('../../../packs/business-admin/plugins/businessDashboardPlugin') },
  [PLANNER_PLUGIN_ID]: {
    dependencies: [NOTES_PLUGIN_ID],
    load: () => import('./builtins/plannerPlugin'),
  },
  [PERSONAL_SOPS_PLUGIN_ID]: { dependencies: [NOTES_PLUGIN_ID], load: () => import('../../../packs/personal-sops/plugins/personalSopsPlugin') },
  [ROUTINES_PLUGIN_ID]: {
    dependencies: [PLANNER_PLUGIN_ID],
    load: () => import('../../../packs/routines/plugins/routinesHabitsPlugin'),
  },
  [HOME_MAINTENANCE_PLUGIN_ID]: { load: () => import('../../../packs/personal-life/plugins/homeMaintenancePlugin') },
  [PERSONAL_CRM_PLUGIN_ID]: { load: () => import('../../../packs/personal-life/plugins/personalCrmPlugin') },
  [FINANCE_SUBSCRIPTIONS_PLUGIN_ID]: { load: () => import('../../../packs/personal-life/plugins/financeSubscriptionsPlugin') },
  [TRAVEL_MOBILITY_PLUGIN_ID]: { load: () => import('./builtins/travelMobilityPlugin') },
  [HEALTH_TRACKER_PLUGIN_ID]: { load: () => import('../../../packs/personal-life/plugins/healthTrackerPlugin') },
  [HOBBY_STUDIO_PLUGIN_ID]: { load: () => import('../../../packs/personal-life/plugins/hobbyStudioPlugin') },
  [HOBBY_STACK_PLUGIN_ID]: { load: () => import('../../../packs/hobbies/plugins/hobbyStackPlugin') },
  [HOBBY_PRACTICE_PLUGIN_ID]: { dependencies: [HOBBY_STACK_PLUGIN_ID, PLANNER_PLUGIN_ID], load: () => import('../../../packs/hobbies/plugins/hobbyPracticePlugin') },
  [HOBBY_FUN_PLUGIN_ID]: { dependencies: [HOBBY_STACK_PLUGIN_ID], load: () => import('../../../packs/hobbies/plugins/hobbyFunPlugin') },
  [HOBBY_DASHBOARD_PLUGIN_ID]: { dependencies: [HOBBY_STACK_PLUGIN_ID, HOBBY_PRACTICE_PLUGIN_ID, HOBBY_FUN_PLUGIN_ID], load: () => import('../../../packs/hobbies/plugins/hobbyDashboardPlugin') },
  [MUSIC_PROJECTS_PLUGIN_ID]: { dependencies: [HOBBY_STACK_PLUGIN_ID], load: () => import('../../../packs/music/plugins/musicProjectsPlugin') },
  [MUSIC_PRACTICE_PLUGIN_ID]: { dependencies: [MUSIC_PROJECTS_PLUGIN_ID, PLANNER_PLUGIN_ID], load: () => import('../../../packs/music/plugins/musicPracticePlugin') },
  [MUSIC_LIBRARY_PLUGIN_ID]: { dependencies: [MUSIC_PROJECTS_PLUGIN_ID], load: () => import('../../../packs/music/plugins/musicAssetsPlugin') },
  [MUSIC_DASHBOARD_PLUGIN_ID]: { dependencies: [MUSIC_PROJECTS_PLUGIN_ID, MUSIC_PRACTICE_PLUGIN_ID, MUSIC_LIBRARY_PLUGIN_ID], load: () => import('../../../packs/music/plugins/musicDashboardPlugin') },
  [ELECTRONICS_PROJECTS_PLUGIN_ID]: { dependencies: [HOBBY_STACK_PLUGIN_ID], load: () => import('../../../packs/electronics/plugins/electronicsProjectsPlugin') },
  [ELECTRONICS_PARTS_PLUGIN_ID]: { dependencies: [ELECTRONICS_PROJECTS_PLUGIN_ID], load: () => import('../../../packs/electronics/plugins/electronicsPartsPlugin') },
  [ELECTRONICS_LAB_PLUGIN_ID]: { dependencies: [ELECTRONICS_PROJECTS_PLUGIN_ID, PLANNER_PLUGIN_ID], load: () => import('../../../packs/electronics/plugins/electronicsLabPlugin') },
  [ELECTRONICS_DASHBOARD_PLUGIN_ID]: { dependencies: [ELECTRONICS_PROJECTS_PLUGIN_ID, ELECTRONICS_PARTS_PLUGIN_ID, ELECTRONICS_LAB_PLUGIN_ID], load: () => import('../../../packs/electronics/plugins/electronicsDashboardPlugin') },
  [HOMELAB_ASSETS_PLUGIN_ID]: { dependencies: [HOBBY_STACK_PLUGIN_ID], load: () => import('../../../packs/homelab/plugins/homelabAssetsPlugin') },
  [HOMELAB_OPERATIONS_PLUGIN_ID]: { dependencies: [HOMELAB_ASSETS_PLUGIN_ID, PLANNER_PLUGIN_ID], load: () => import('../../../packs/homelab/plugins/homelabOperationsPlugin') },
  [HOMELAB_DASHBOARD_PLUGIN_ID]: { dependencies: [HOMELAB_ASSETS_PLUGIN_ID, HOMELAB_OPERATIONS_PLUGIN_ID], load: () => import('../../../packs/homelab/plugins/homelabDashboardPlugin') },
  [WARDROBE_CLOSET_PLUGIN_ID]: { dependencies: [HOBBY_STACK_PLUGIN_ID], load: () => import('../../../packs/wardrobe/plugins/wardrobeClosetPlugin') },
  [STYLE_STUDIO_PLUGIN_ID]: { dependencies: [WARDROBE_CLOSET_PLUGIN_ID, PLANNER_PLUGIN_ID], load: () => import('../../../packs/wardrobe/plugins/styleStudioPlugin') },
  [WARDROBE_DASHBOARD_PLUGIN_ID]: { dependencies: [WARDROBE_CLOSET_PLUGIN_ID, STYLE_STUDIO_PLUGIN_ID], load: () => import('../../../packs/wardrobe/plugins/wardrobeDashboardPlugin') },
  [TTRPG_CAMPAIGNS_PLUGIN_ID]: { dependencies: [HOBBY_STACK_PLUGIN_ID], load: () => import('../../../packs/ttrpg/plugins/ttrpgCampaignsPlugin') },
  [TTRPG_WORLD_PLUGIN_ID]: { dependencies: [TTRPG_CAMPAIGNS_PLUGIN_ID], load: () => import('../../../packs/ttrpg/plugins/ttrpgWorldPlugin') },
  [TTRPG_SESSIONS_PLUGIN_ID]: { dependencies: [TTRPG_CAMPAIGNS_PLUGIN_ID, PLANNER_PLUGIN_ID], load: () => import('../../../packs/ttrpg/plugins/ttrpgSessionsPlugin') },
  [TTRPG_DASHBOARD_PLUGIN_ID]: { dependencies: [TTRPG_CAMPAIGNS_PLUGIN_ID, TTRPG_WORLD_PLUGIN_ID, TTRPG_SESSIONS_PLUGIN_ID], load: () => import('../../../packs/ttrpg/plugins/ttrpgDashboardPlugin') },
  [LIFE_OS_EXPLORER_PLUGIN_ID]: { load: () => import('../../../packs/life-os/plugins/lifeOsExplorerPlugin') },
  [LIFE_OS_RELATIONS_PLUGIN_ID]: { dependencies: [LIFE_OS_EXPLORER_PLUGIN_ID], load: () => import('../../../packs/life-os/plugins/lifeOsRelationsPlugin') },
  [LIFE_OS_REVIEW_PLUGIN_ID]: { dependencies: [LIFE_OS_EXPLORER_PLUGIN_ID], load: () => import('../../../packs/life-os/plugins/lifeOsReviewPlugin') },
  [LIFE_OS_PORTABILITY_PLUGIN_ID]: { dependencies: [LIFE_OS_EXPLORER_PLUGIN_ID], load: () => import('../../../packs/life-os/plugins/lifeOsPortabilityPlugin') },
  [LIFE_OS_DASHBOARD_PLUGIN_ID]: { dependencies: [LIFE_OS_EXPLORER_PLUGIN_ID, LIFE_OS_RELATIONS_PLUGIN_ID, LIFE_OS_REVIEW_PLUGIN_ID, LIFE_OS_PORTABILITY_PLUGIN_ID], load: () => import('../../../packs/life-os/plugins/lifeOsDashboardPlugin') },
  [WISHLIST_PURCHASES_PLUGIN_ID]: { load: () => import('../../../packs/personal-life/plugins/wishlistPurchasesPlugin') },
  [PLACES_LIBRARY_PLUGIN_ID]: { load: () => import('../../../packs/personal-life/plugins/placesLibraryPlugin') },
  [JOURNAL_REFLECTION_PLUGIN_ID]: { load: () => import('../../../packs/personal-life/plugins/journalReflectionPlugin') },
  [HOME_INVENTORY_PLUGIN_ID]: { load: () => import('../../../packs/personal-life/plugins/homeInventoryPlugin') },
  [TODO_PLUGIN_ID]: {
    load: () => import('./builtins/todoPlugin'),
  },
  'webhook-trigger': {
    load: () => import('./builtins/webhookTriggerPlugin'),
  },
  'tax-automation': {
    load: () => import('./builtins/taxAutomationPlugin'),
  },
  'scheduled-digest': {
    load: () => import('./builtins/scheduledDigestPlugin'),
  },
  'noesis-brief': {
    load: () => import('./builtins/noesisBriefPlugin'),
  },
  [PARA_CORE_PLUGIN_ID]: {
    load: () => import('../../../packs/para/plugins/paraCorePlugin'),
  },
  [PARA_CAPTURE_PLUGIN_ID]: {
    dependencies: [PARA_CORE_PLUGIN_ID, PARA_TASKS_PLUGIN_ID],
    load: () => import('../../../packs/para/plugins/paraCapturePlugin'),
  },
  [PARA_TASKS_PLUGIN_ID]: {
    dependencies: [PARA_CORE_PLUGIN_ID],
    load: () => import('../../../packs/para/plugins/paraTasksPlugin'),
  },
  [PARA_GOALS_PLUGIN_ID]: {
    dependencies: [PARA_CORE_PLUGIN_ID],
    load: () => import('../../../packs/para/plugins/paraGoalsPlugin'),
  },
  [PARA_REVIEW_PLUGIN_ID]: {
    dependencies: [PARA_CORE_PLUGIN_ID, PARA_TASKS_PLUGIN_ID, PARA_GOALS_PLUGIN_ID],
    load: () => import('../../../packs/para/plugins/paraReviewPlugin'),
  },
  [PARA_DASHBOARD_PLUGIN_ID]: {
    dependencies: [PARA_CORE_PLUGIN_ID, PARA_TASKS_PLUGIN_ID, PARA_GOALS_PLUGIN_ID, PARA_REVIEW_PLUGIN_ID],
    load: () => import('../../../packs/para/plugins/paraDashboardPlugin'),
  },
  [PARA_MIGRATION_PLUGIN_ID]: {
    dependencies: [PARA_CORE_PLUGIN_ID, PARA_TASKS_PLUGIN_ID, PARA_GOALS_PLUGIN_ID, NOTES_PLUGIN_ID],
    load: () => import('../../../packs/para/plugins/paraMigrationPlugin'),
  },
  [MEAL_PLANNER_PLUGIN_ID]: {
    load: () => import('../../../packs/health-training/plugins/mealPlannerPlugin'),
  },
  [WORKOUT_PLANNER_PLUGIN_ID]: {
    load: () => import('../../../packs/health-training/plugins/workoutPlannerPlugin'),
  },
  [MEDIA_LIBRARY_PLUGIN_ID]: {
    load: () => import('../../../packs/media/plugins/mediaLibraryPlugin'),
  },
  ...Object.fromEntries(FOUNDATION_TOOL_DEFINITIONS.map((definition) => [definition.pluginId, {
    dependencies: FOUNDATION_DEPENDENCIES[definition.pluginId],
    load: () => import('./builtins/foundationToolPlugins').then((module) => ({ default: module.foundationToolPlugin(definition.pluginId) })),
  } satisfies Runnable])),
  ...Object.fromEntries([DECISION_JOURNAL_PLUGIN_ID, SKILL_TREE_PLUGIN_ID].map((id) => [id, {
    dependencies: [NOTES_PLUGIN_ID],
    load: () => import('./builtins/learningPlugins').then((module) => ({ default: module.learningPlugin(id) })),
  } satisfies Runnable])),
  ...Object.fromEntries(SELF_HOSTED_TOOL_DEFINITIONS.map((definition) => [definition.pluginId, {
    dependencies: SELF_HOSTED_DEPENDENCIES[definition.pluginId],
    load: () => import('./builtins/selfHostedToolPlugins').then((module) => ({ default: module.selfHostedToolPlugin(definition.pluginId) })),
  } satisfies Runnable])),
  ...Object.fromEntries(MEDIA_TYPE_PLUGIN_DEFINITIONS.map((definition, index) => [definition.pluginId, {
    dependencies: [MEDIA_LIBRARY_PLUGIN_ID],
    load: () => import('../../../packs/media/plugins/mediaTypePlugins').then((module) => ({ default: module.mediaTypePlugin(definition, 141 + index) })),
  } satisfies Runnable])),
  [EDUCATION_CORE_PLUGIN_ID]: {
    load: () => import('../../../packs/education/plugins/educationCorePlugin'),
  },
  [EDUCATION_CURRICULUM_PLUGIN_ID]: {
    dependencies: [EDUCATION_CORE_PLUGIN_ID],
    load: () => import('../../../packs/education/plugins/educationCurriculumPlugin'),
  },
  [EDUCATION_STUDY_PLUGIN_ID]: {
    dependencies: [EDUCATION_CORE_PLUGIN_ID],
    load: () => import('../../../packs/education/plugins/educationStudyPlugin'),
  },
  [EDUCATION_ASSIGNMENTS_PLUGIN_ID]: {
    dependencies: [EDUCATION_CORE_PLUGIN_ID],
    load: () => import('../../../packs/education/plugins/educationAssignmentsPlugin'),
  },
  [EDUCATION_DASHBOARD_PLUGIN_ID]: {
    dependencies: [EDUCATION_CORE_PLUGIN_ID, EDUCATION_CURRICULUM_PLUGIN_ID, EDUCATION_STUDY_PLUGIN_ID, EDUCATION_ASSIGNMENTS_PLUGIN_ID],
    load: () => import('../../../packs/education/plugins/educationDashboardPlugin'),
  },
  [KNOWLEDGE_FLOW_PLUGIN_ID]: {
    load: () => import('./builtins/knowledgeFlowPlugin'),
  },
  [INFORMATION_INTAKE_PLUGIN_ID]: {
    dependencies: [KNOWLEDGE_FLOW_PLUGIN_ID],
    load: () => import('./builtins/noesisIntakePlugin'),
  },
  ...Object.fromEntries(CLOSED_WORLD_200_DEFINITIONS.map((definition) => [definition.id, {
    load: () => import('./builtins/closedWorld200Plugins').then((module) => ({ default: module.closedWorld200Plugin(definition.id) })),
  } satisfies Runnable])),
};


// One plugin per hobby lane: each lazily loads the shared hobby kit view for its kit.
for (const kit of HOBBY_KITS) {
  RUNNABLE[kit.id] = { dependencies: [HOBBY_STACK_PLUGIN_ID], load: () => import('./builtins/hobbyKitPlugin').then((module) => ({ default: module.kitPlugin(kit.id) })) };
}

export const CATALOG: PluginManifest[] = PLUGINS.map((p) => {
  const runnable = RUNNABLE[p.id];
  return {
    id: p.id,
    name: p.name,
    description: p.desc,
    category: p.category,
    icon: p.icon,
    dependencies: runnable?.dependencies,
    builtin: runnable?.builtin,
    capabilities: PLUGIN_CAPABILITIES[p.id],
    load: runnable?.load,
  };
});

// Internal state-only companion: installable as a dependency but intentionally
// absent from Marketplace so users see one coherent Paperless integration.
CATALOG.push({
  id: PAPERLESS_ACTIONS_PLUGIN_ID,
  name: 'Paperless write-back queue',
  description: 'Private state namespace for approved Paperless metadata actions.',
  category: 'integration',
  icon: PLUGINS.find(plugin => plugin.id === PAPERLESS_PLUGIN_ID)!.icon,
  load: RUNNABLE[PAPERLESS_ACTIONS_PLUGIN_ID].load,
});


/**
 * Plugins removed from the runnable catalog, mapped to the installation that
 * replaces them. The local ten-mode Information Intake suite was superseded by
 * the signed-in Noesis Information Intake; its browser data is claimed by that
 * plugin's legacy importer.
 */
export const RETIRED_PLUGIN_REPLACEMENTS: Readonly<Record<string, string>> = Object.freeze({
  // Citation Manager merged into the Sources library.
  'citation-manager': EVIDENCE_LIBRARY_PLUGIN_ID,
  // Professional Development left Career (2026-11-23, empty); skills and certifications are CV entries.
  'career-development': CAREER_PORTFOLIO_PLUGIN_ID,
  // Web Archive merged into Bookmarks & Read Later (snapshots and imports live there).
  'web-archive-read-later': READ_LATER_PLUGIN_ID,
  // Web Watch merged into Bookmarks & Read Later: any bookmark can be watched for changes.
  'web-watch': READ_LATER_PLUGIN_ID,
  // Travel & Mobility is one plugin (2026-11-23): its tabs keep their view ids and collection data.
  'travel-planner': TRAVEL_MOBILITY_PLUGIN_ID,
  'mobility-vehicles': TRAVEL_MOBILITY_PLUGIN_ID,
  'mobility-operations': TRAVEL_MOBILITY_PLUGIN_ID,
  'mobility-documents': TRAVEL_MOBILITY_PLUGIN_ID,
  'mobility-dashboard': TRAVEL_MOBILITY_PLUGIN_ID,
  // Document Inbox merged into Universal Inbox, which extracts text from captured PDFs and images.
  'document-inbox-ocr': 'universal-inbox',
  // Learning Goals merged into the Skill Tree (target date, milestones, outcome, course).
  'learning-goals': SKILL_TREE_PLUGIN_ID,
  'information-workbench': INFORMATION_INTAKE_PLUGIN_ID,
  'information-outputs': INFORMATION_INTAKE_PLUGIN_ID,
  'information-dashboard': INFORMATION_INTAKE_PLUGIN_ID,
  'research-workflow-engine': INFORMATION_INTAKE_PLUGIN_ID,
  'research-projects-trails': INFORMATION_INTAKE_PLUGIN_ID,
  'evidence-synthesis': INFORMATION_INTAKE_PLUGIN_ID,
  'decision-cases': INFORMATION_INTAKE_PLUGIN_ID,
  'problem-solving': INFORMATION_INTAKE_PLUGIN_ID,
  'creation-briefs': INFORMATION_INTAKE_PLUGIN_ID,
  'procedure-design': INFORMATION_INTAKE_PLUGIN_ID,
  'practice-plans': INFORMATION_INTAKE_PLUGIN_ID,
  'knowledge-experiments': INFORMATION_INTAKE_PLUGIN_ID,
  'knowledge-maintenance': INFORMATION_INTAKE_PLUGIN_ID,
});
