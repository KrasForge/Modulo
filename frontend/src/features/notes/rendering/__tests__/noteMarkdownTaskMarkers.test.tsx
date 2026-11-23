import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { NoteMarkdown } from '../NoteMarkdown';

describe('NoteMarkdown task markers', () => {
  it('hides planner task links with and without raw HTML', () => {
    const md = '- [ ] Write report <!-- task:task-note-1 open -->\n';
    for (const allowHtml of [false, true]) {
      const text = render(<NoteMarkdown content={md} allowHtml={allowHtml} />).container.textContent ?? '';
      expect(text).toContain('Write report');
      expect(text).not.toContain('task:');
    }
  });
});
