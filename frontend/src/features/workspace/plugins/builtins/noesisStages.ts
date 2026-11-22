// The Noesis session forms and the Knowledge stage each one belongs to.
import { BrainCircuit, Hammer, Lightbulb, PenLine, Repeat2, Scale, Wrench, type LucideIcon } from 'lucide-react';

export type NoesisStage = 'decision' | 'problem' | 'playbooks' | 'practice' | 'creation' | 'maintenance' | 'iteration';

export const NOESIS_STAGE_VIEWS: { stage: NoesisStage; id: string; label: string; section: string; icon: LucideIcon; description: string }[] = [
  { stage: 'decision', id: 'noesis-decision', label: 'Decide with Noesis', section: 'Decision Support', icon: Scale, description: 'A bounded choice with stakes, criteria and a stop rule; saved decisions land in the Decision Journal' },
  { stage: 'problem', id: 'noesis-problem', label: 'Solve a problem', section: 'Problem-Solving', icon: Wrench, description: 'Work a problem from symptom to verified fix' },
  { stage: 'playbooks', id: 'noesis-playbooks', label: 'Playbooks', section: 'Problem-Solving', icon: Hammer, description: 'Procedures that worked before, ready to run again' },
  { stage: 'practice', id: 'noesis-practice', label: 'Retrieval practice', section: 'Internalization', icon: BrainCircuit, description: 'Practice packs built from what you read and explored' },
  { stage: 'creation', id: 'noesis-creation', label: 'Create with Noesis', section: 'Creation', icon: PenLine, description: 'Turn sources and notes into a draft' },
  { stage: 'maintenance', id: 'noesis-maintenance', label: 'Maintenance session', section: 'Maintenance', icon: Lightbulb, description: 'Keep notes, sources and claims current' },
  { stage: 'iteration', id: 'noesis-iteration', label: 'Iteration session', section: 'Iteration', icon: Repeat2, description: 'Improve an earlier result and compare against it' },
];
