import type { Range } from './passage';

interface Node { type: string; value?: string; tagName?: string; properties?: Record<string, unknown>; children?: Node[]; position?: { start: { offset?: number }; end: { offset?: number } } }

/** Marks what stands at this place of the source text, with the attribute `data-passage`. */
export function rehypePassage({ start, end }: Range) {
  const within = (node: Node): [number, number] | null => {
    const from = node.position?.start.offset, to = node.position?.end.offset;
    return from === undefined || to === undefined || from >= end || to <= start ? null : [from, to];
  };
  const mark = (value: string): Node => ({ type: 'element', tagName: 'mark', properties: { dataPassage: '' }, children: [{ type: 'text', value }] });
  const walk = (node: Node): void => {
    const children = node.children ?? [];
    node.children = children.flatMap((child): Node[] => {
      if (child.type !== 'text') {
        const place = within(child);
        // Code has no place of its own inside its element, so all of it is marked.
        if (child.tagName === 'code' && place) child.properties = { ...child.properties, dataPassage: '' };
        else walk(child);
        return [child];
      }
      const place = within(child), value = child.value ?? '';
      if (!place || !value.trim()) return [child];
      // Where the source is longer than what is shown (escapes, entities), a character has no single place.
      if (place[1] - place[0] !== value.length) return [mark(value)];
      const from = Math.max(0, start - place[0]), to = Math.min(value.length, end - place[0]);
      return [value.slice(0, from), mark(value.slice(from, to)), value.slice(to)].filter((part) => part !== '').map((part) => typeof part === 'string' ? { type: 'text', value: part } : part);
    });
  };
  return (tree: Node) => walk(tree);
}
