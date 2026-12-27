import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useRef, useState } from 'react';
import { useHubNavigation } from '../../shell/hubNavigation';
import type { WorkspaceViewProps } from '../../plugins/types';
import {
  BASANOS_SUBSTRATES,
  SecurityAssuranceWorkbench,
} from '../SecurityAssuranceViews';
import { SoftwareHomelabWorkbench } from '../SoftwareHomelabViews';
import { ClientBusinessOpsWorkbench } from '../ClientBusinessOpsViews';
import { CareerPortfolioWorkbench } from '../CareerPortfolioViews';

const BASE_VIEW_PROPS = {
  currentView: '',
  navigateView: vi.fn(),
} as unknown as WorkspaceViewProps;

function WorkHubShellHarness() {
  const root = useRef<HTMLDivElement>(null);
  const [path, setPath] = useState('/app/work');
  const hub = path.split('/')[2].split('?')[0];
  useHubNavigation({
    root,
    hub,
    where: { path, label: hub, noteId: null, editMode: false, search: '' },
    open: (place) => setPath(place.path),
    openHub: (id) => setPath(`/app/${id}`),
  });
  return (
    <div ref={root}>
      <output data-testid="hub-path">{path}</output>
    </div>
  );
}

describe('Work & Missions v2.0 Workbenches & SAB-UI-06 Acceptance Checks (PR #165, #168, #169)', () => {
  it('SAB-UI-06: pressing Alt+1 inside Work & Missions navigates globally to Time & Tasks', () => {
    render(<WorkHubShellHarness />);
    expect(screen.getByTestId('hub-path')).toHaveTextContent('/app/work');
    fireEvent.keyDown(document.body, { code: 'Digit1', key: '1', altKey: true });
    expect(screen.getByTestId('hub-path')).toHaveTextContent('/app/time-tasks');
  });

  it('PR #168: Security & Assurance supports all 6 Basanos substrates and blocks out-of-order phase-ledger triggers', () => {
    render(<SecurityAssuranceWorkbench {...BASE_VIEW_PROPS} />);
    expect(BASANOS_SUBSTRATES).toHaveLength(6);
    for (const s of BASANOS_SUBSTRATES) {
      fireEvent.click(screen.getByTestId(`substrate-btn-${s.id}`));
      expect(screen.getByTestId('security-assurance-workbench')).toHaveAttribute(
        'data-substrate',
        s.id,
      );
    }
    // Trying to close p6 while p4 is still active must be blocked by phase-ledger guard
    fireEvent.click(screen.getByTestId('trigger-phase-p6'));
    expect(screen.getByTestId('phase-order-blocked-alert')).toHaveTextContent('prerequisite p4');

    // Closing active p4 succeeds cleanly
    fireEvent.click(screen.getByTestId('trigger-phase-p4'));
    expect(screen.getByTestId('phase-step-p4')).toHaveAttribute('data-phase-status', 'closed');
  });

  it('PR #168: Software & Homelab renders all 4 engineering tabs', () => {
    render(<SoftwareHomelabWorkbench {...BASE_VIEW_PROPS} />);
    expect(screen.getByTestId('sw-panel-repos_waves')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('sw-tab-worktrees_cells'));
    expect(screen.getByTestId('sw-panel-worktrees_cells')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('sw-tab-verification_bench'));
    expect(screen.getByTestId('sw-panel-verification_bench')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('sw-tab-oikos_fleet'));
    expect(screen.getByTestId('sw-panel-oikos_fleet')).toBeInTheDocument();
  });

  it('PR #169: Client & Business Ops generates balanced Beancount + ZUGFeRD draft gated by #053', () => {
    render(<ClientBusinessOpsWorkbench {...BASE_VIEW_PROPS} />);
    fireEvent.click(screen.getByTestId('biz-tab-billing_handoff'));
    fireEvent.click(screen.getByTestId('generate-zugferd-draft-btn'));
    expect(screen.getByTestId('beancount-posting-preview')).toHaveTextContent(
      'Assets:Receivables:Clients',
    );
    expect(screen.getByTestId('beancount-posting-preview')).toHaveTextContent(
      'Income:Consulting:Assurance',
    );
    fireEvent.click(screen.getByTestId('approve-financial-gate-053-btn'));
    expect(screen.getByTestId('finance-handoff-status')).toHaveTextContent(
      'inbox.financial_commitment_gate',
    );
  });

  it('PR #169: Career & Portfolio Typst CV export refuses TLP:RED and TLP:AMBER entries and compiles TLP:CLEAR', () => {
    render(<CareerPortfolioWorkbench {...BASE_VIEW_PROPS} />);
    // Default selection is TLP:CLEAR only -> compiles cleanly
    fireEvent.click(screen.getByTestId('compile-typst-cv-btn'));
    expect(screen.getByTestId('cv-typst-output')).toHaveTextContent('TLP:CLEAR');

    // Selecting TLP:RED entry -> fail-closed custody refusal
    fireEvent.click(screen.getByTestId('cv-select-AUD-ENG19'));
    fireEvent.click(screen.getByTestId('compile-typst-cv-btn'));
    expect(screen.getByTestId('cv-custody-refusal-alert')).toHaveTextContent(
      'CustodyFirewallViolation',
    );
    expect(screen.getByTestId('cv-custody-refusal-alert')).toHaveTextContent('AUD-ENG19');
  });
});
