import { render, screen } from '@testing-library/react';
import { BookOpen } from 'lucide-react';
import { describe, expect, it, vi } from 'vitest';
import { HubView } from '../plugins/HubView';
import { withTabGroups } from '../plugins/tabGroups';
import type { ModeInfo } from '../plugins/modes';
import type { ViewContribution, WorkspaceViewProps } from '../plugins/types';

vi.mock('../plugins/pluginsContext', () => ({ usePlugins: () => ({ preferences: undefined }) }));
vi.mock('../mobile/phoneScreen', () => ({ usePhoneScreen: () => false }));
vi.mock('../FlowCaptureProcessor', () => ({ FlowCaptureProcessor: () => null }));
vi.mock('../AwarenessAutoFlag', () => ({ AwarenessAutoFlag: () => null }));
vi.mock('../DecisionReviewDue', () => ({ DecisionReviewDue: () => null }));
vi.mock('../CitationWatch', () => ({ CitationWatch: () => null }));
vi.mock('../FlowControls', () => ({ IncomingButton: () => null }));
vi.mock('../../knowledge/IntakeSessionPill', () => ({ IntakeSessionPill: () => <div data-testid="mock-intake-pill">Intake</div> }));
vi.mock('../plugins/StageRhythmButton', () => ({
  StageRhythmButton: ({ stage }: { stage: string }) => <button type="button" data-testid="stage-rhythm">{stage}</button>,
}));

const KNOWLEDGE = { id: 'knowledge', label: 'Knowledge', icon: BookOpen, order: 4 } as ModeInfo;
const MEDIA = { id: 'media', label: 'Media', icon: BookOpen, order: 30 } as ModeInfo;
const members = [
  { id: 'information-intake', label: 'Explore', icon: BookOpen, order: 20, mode: 'research', section: 'Exploration', component: () => null },
  { id: 'exploration-history', label: 'History', icon: BookOpen, order: 21, mode: 'research', section: 'Exploration', component: () => null },
] as unknown as ViewContribution[];

function renderIntake(mode: ModeInfo) {
  const groupTab = withTabGroups(members).find((item) => item.id === 'group-exploration-session')!;
  return render(
    <HubView mode={mode} tabs={[groupTab]} activeTab={groupTab}
      viewProps={{ currentView: 'information-intake', navigateView: vi.fn() } as unknown as WorkspaceViewProps} onSelectTab={vi.fn()} />,
  );
}

describe('HubView StageRhythmButton mount', () => {
  it('mount-stage-rhythm/REQ-042: mounts StageRhythmButton for the stage in the intake unified top bar', () => {
    renderIntake(KNOWLEDGE);
    expect(screen.getByTestId('mock-intake-pill')).toBeInTheDocument();
    const button = screen.getByTestId('stage-rhythm');
    expect(button).toHaveTextContent('Exploration');
    expect(button.parentElement).toBe(screen.getByTestId('mock-intake-pill').parentElement);
  });

  it('mount-stage-rhythm/REQ-042: does not mount StageRhythmButton outside the intake controls', () => {
    renderIntake(MEDIA);
    expect(screen.queryByTestId('stage-rhythm')).not.toBeInTheDocument();
  });
});
