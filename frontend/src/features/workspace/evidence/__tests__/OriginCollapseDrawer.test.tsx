import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { Citation, Evidence } from '../evidence';
import { collapseOrigins, formatOriginBadgeText, normalizePdfBbox } from '../originCollapse';
import { OriginCollapseDrawer } from '../OriginCollapseDrawer';

afterEach(() => {
  cleanup();
});

function makeCitation(overrides: Partial<Citation>): Citation {
  return {
    pubId: 'pub-1',
    sourceKey: 'src-1',
    title: 'Primary Report',
    url: 'https://example.org/report',
    publisher: 'Reuters',
    revision: 1,
    recordedAt: '2026-11-30T10:00:00Z',
    stance: 'supports',
    startChar: 10,
    endChar: 45,
    before: 'Summary: ',
    quote: 'Eurozone inflation cooled to 2.1% YoY.',
    after: ' according to flash data.',
    ...overrides,
  };
}

describe('originCollapse helper (INV-03)', () => {
  it('collapses wire reprints, corporate-affiliated subsidiaries, and caps unattributed sources to 1 unknown bucket', () => {
    const citations: Citation[] = [
      // Origin 1: Reuters wire + 4 reprints
      makeCitation({ pubId: 'r0', originOrg: 'Reuters', publisher: 'Reuters', originKind: 'primary' }),
      makeCitation({ pubId: 'r1', originOrg: 'Reuters', wireAgency: 'Reuters', publisher: 'Outlet A', originKind: 'wire_reprint' }),
      makeCitation({ pubId: 'r2', originOrg: 'Reuters', wireAgency: 'Reuters', publisher: 'Outlet B', originKind: 'wire_reprint' }),
      makeCitation({ pubId: 'r3', originOrg: 'Reuters', wireAgency: 'Reuters', publisher: 'Outlet C', originKind: 'wire_reprint' }),
      makeCitation({ pubId: 'r4', originOrg: 'Reuters', wireAgency: 'Reuters', publisher: 'Outlet D', originKind: 'wire_reprint' }),
      // Origin 2: Axel Springer parent + 2 subsidiaries
      makeCitation({ pubId: 'a0', parentOrg: 'Axel Springer', publisher: 'Welt', originKind: 'primary' }),
      makeCitation({ pubId: 'a1', parentOrg: 'Axel Springer', publisher: 'Business Insider', originKind: 'affiliated_subsidiary' }),
      makeCitation({ pubId: 'a2', parentOrg: 'Axel Springer', publisher: 'Politico Europe', originKind: 'affiliated_subsidiary' }),
      // Origin 3: Unattributed / anonymous web blogs (2 items collapsed to 1 unknown bucket)
      makeCitation({ pubId: 'u0', publisher: null, originOrg: null, originKind: 'unknown', title: 'Anon Blog 1' }),
      makeCitation({ pubId: 'u1', publisher: null, originOrg: null, originKind: 'unknown', title: 'Anon Blog 2' }),
    ];

    const summary = collapseOrigins(citations, { vintageDate: '2026-11-30' });
    expect(summary.independentOrigins).toBe(3);
    expect(summary.wireReprintsCollapsed).toBe(7);
    expect(summary.hasUnknownBucket).toBe(true);
    expect(summary.vintageDate).toBe('2026-11-30');
    expect(formatOriginBadgeText(summary)).toBe('3 independent origins · 7 wire reprints collapsed · Vintage: 2026-11-30');

    const unknownGroup = summary.groups.find((g) => g.isUnknownBucket);
    expect(unknownGroup?.originOrg).toBe('unknown');
    expect(unknownGroup?.collapsed).toHaveLength(1);
  });

  it('normalizes both [0..1] and PDF point-space locator.v1 bounding boxes', () => {
    expect(normalizePdfBbox({ schema: 'locator.v1', page: 4, bbox: [0.1, 0.2, 0.8, 0.35] })).toEqual({
      x: 10,
      y: 20,
      width: 70,
      height: 15,
    });
    expect(normalizePdfBbox({ schema: 'locator.v1', page: 2, bbox: [61.2, 79.2, 306, 158.4], pageWidth: 612, pageHeight: 792 })).toEqual({
      x: 10,
      y: 10,
      width: 40,
      height: 10,
    });
  });
});

describe('OriginCollapseDrawer', () => {
  it('renders Origin Badge, expands collapsed reprint/affiliation tree, and displays offline UTF-8 & locator.v1 PDF bbox preview', () => {
    const evidence: Evidence = {
      bundleSha256: 'b'.repeat(64),
      claim: 'Eurozone HICP cooled to 2.1% in November 2026.',
      area: 'd330',
      verdict: 'SUPPORTED',
      reason: '',
      effectiveOrigins: 2,
      minIndependentOrigins: 2,
      recordedAt: '2026-11-30T12:00:00Z',
      vintageDate: '2026-11-30',
      contradictions: 0,
      missing: [],
      change: null,
      citations: [
        makeCitation({
          pubId: 'eurostat-pdf',
          sourceKey: 'eurostat-2026-11',
          title: 'Eurostat Flash Estimate PDF',
          originOrg: 'Eurostat',
          publisher: 'Eurostat',
          originKind: 'primary',
          startChar: 120,
          endChar: 162,
          locator: {
            schema: 'locator.v1',
            kind: 'pdf',
            page: 4,
            bbox: [0.12, 0.34, 0.86, 0.42],
            byteStart: 128,
            byteEnd: 170,
            sha256: 'f'.repeat(64),
          },
        }),
        makeCitation({
          pubId: 'reuters-wire',
          title: 'Reuters Wire Bulletin',
          originOrg: 'Reuters',
          publisher: 'Reuters',
          originKind: 'primary',
        }),
        makeCitation({
          pubId: 'reuters-reprint-1',
          title: 'Syndicated Wire Reprint',
          originOrg: 'Reuters',
          wireAgency: 'Reuters',
          publisher: 'Daily Markets',
          originKind: 'wire_reprint',
        }),
      ],
    };

    render(<OriginCollapseDrawer evidence={evidence} />);

    expect(screen.getByTestId('origin-badge')).toHaveTextContent(
      '2 independent origins · 1 wire reprint collapsed · Vintage: 2026-11-30',
    );
    expect(screen.queryByTestId('origin-collapse-tree')).toBeNull();

    // Expand collapsed origin tree
    fireEvent.click(screen.getByRole('button', { name: /Origin tree \(2\)/ }));
    const tree = screen.getByTestId('origin-collapse-tree');
    expect(tree).toHaveTextContent('Eurostat');
    expect(tree).toHaveTextContent('Reuters');
    expect(tree).toHaveTextContent('Daily Markets');
    expect(tree).toHaveTextContent('wire reprint of Reuters');

    // Click Preview span on Eurostat PDF citation -> offline UTF-8 & locator.v1 PDF bbox SVG overlay
    const previewButtons = screen.getAllByRole('button', { name: 'Preview span' });
    fireEvent.click(previewButtons[0]);

    expect(screen.getByText(/UTF-8 chars 120–162/)).toBeInTheDocument();
    expect(screen.getByText(/bytes 128–170/)).toBeInTheDocument();
    expect(screen.getByText(/locator\.v1 · Page 4 · bbox \[0\.12, 0\.34, 0\.86, 0\.42\]/)).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'PDF page 4 bounding box preview' })).toBeInTheDocument();
    expect(screen.getByTestId('pdf-bbox-rect')).toHaveAttribute('x', '12');
  });

  it('displays ABSTAIN, retracted_origin, and degraded_numeracy badges when applicable', () => {
    const evidence: Evidence = {
      bundleSha256: 'c'.repeat(64),
      claim: 'Compound X reduced mortality by 42%.',
      area: 'd500',
      verdict: 'ABSTAIN',
      reason: 'retracted_origin',
      abstainReason: 'retracted_origin',
      retractedOrigin: true,
      degradedNumeracy: true,
      effectiveOrigins: 0,
      minIndependentOrigins: 2,
      recordedAt: '2026-11-30T12:00:00Z',
      contradictions: 0,
      missing: ['sample_size_n', 'confidence_interval'],
      change: null,
      citations: [
        makeCitation({
          pubId: 'retracted-doi',
          originOrg: 'Journal of Retracted Studies',
          publisher: 'Journal of Retracted Studies',
          retracted: true,
          retractionNotice: 'Retraction Watch notice #9912: fabricated cohort',
          degradedNumeracy: true,
        }),
      ],
    };

    render(<OriginCollapseDrawer evidence={evidence} defaultOpen />);
    expect(screen.getByTestId('abstain-badge')).toHaveTextContent('ABSTAIN · retracted_origin');
    expect(screen.getByTestId('retracted-origin-badge')).toHaveTextContent('retracted_origin');
    expect(screen.getByTestId('degraded-numeracy-badge')).toHaveTextContent('degraded_numeracy');
    expect(screen.getByText(/Retraction Watch notice #9912/)).toBeInTheDocument();
  });
});
