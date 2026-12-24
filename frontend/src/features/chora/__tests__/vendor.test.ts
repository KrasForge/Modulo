// @vitest-environment node
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Kernel } from '@/vendor/chora';
import { EXAMPLE, connect, freePlace, isSketch, type Sketch } from '../sketch';
import { readRecording } from '../recordings';

const folder = resolve(process.cwd(), 'src/vendor/chora');

describe('the vendored engine', () => {
  it('has exactly the files and digests of the pin', () => {
    const pin = JSON.parse(readFileSync(resolve(folder, 'pin.json'), 'utf8')) as { sha256: Record<string, string> };
    expect(readdirSync(folder).filter((name) => name !== 'pin.json').sort()).toEqual(Object.keys(pin.sha256).sort());
    for (const [name, digest] of Object.entries(pin.sha256)) expect(createHash('sha256').update(readFileSync(resolve(folder, name))).digest('hex'), name).toBe(digest);
  });

  it('reads and runs the example drawing', async () => {
    const kernel = await Kernel.load(readFileSync(resolve(folder, 'chora.wasm')));
    const reading = kernel.readSketch(EXAMPLE);
    expect(reading.kind).toBe('stocks');
    const run = kernel.openRun(reading.document);
    expect(kernel.go(run, 200).status).toBe('OK');
    expect(kernel.value(run, 'water')).toBeCloseTo(40, 1);
  });

  it('understands what the form adds without a pointer', async () => {
    const kernel = await Kernel.load(readFileSync(resolve(folder, 'chora.wasm')));
    let sketch: Sketch = { schema: 'chora.sketch-v1', elements: [] };
    const add = (id: string, shape: 'box' | 'ellipse' | 'arrow', text: string, points = freePlace(sketch, shape)) => { sketch = { ...sketch, elements: [...sketch.elements, { id, shape, points, text }] }; };
    for (let i = 0; i < 7; i += 1) add(`s${i}`, 'box', `S${i} = 10`);
    for (const [i, [from, to]] of ([['s0', 's1'], ['s1', 's5'], ['s6', 's2'], [undefined, 's3'], ['s4', undefined]] as const).entries()) add(`f${i}`, 'arrow', `f${i} = 0.1`, connect(sketch, from, to)!);
    const { flows } = kernel.readSketch(sketch).document as { flows: Record<string, { from: string; to: string }> };
    expect(Object.values(flows).map((f) => [f.from, f.to])).toEqual([['s0', 's1'], ['s1', 's5'], ['s6', 's2'], ['outside', 's3'], ['s4', 'outside']]);
  });
});

describe('what comes from outside', () => {
  it('refuses broken drawings', () => {
    expect(isSketch(EXAMPLE)).toBe(true);
    for (const bad of [null, {}, { schema: 'chora.sketch-v1', elements: [{ id: 'a', shape: 'box', points: [[0, 'x']] }] }, { schema: 'chora.sketch-v1', elements: [{ id: 'a', shape: 'image', points: [[0, 0]] }] }]) expect(isSketch(bad)).toBe(false);
  });
  it('tells the kinds of recordings apart', async () => {
    const frame = await readRecording(new Blob(['CHORAVP1rest']));
    expect(frame.kind).toBe('frame');
    const praxis = await readRecording(new Blob(['data: {"cursor":4,"event":{"process_id":"p","type":"process.created","payload":{}}}\n\n']));
    expect(praxis.kind === 'timeline' && praxis.timeline.source).toBe('praxis');
    await expect(readRecording(new Blob(['nothing']))).rejects.toThrow('Line 1 is not JSON');
  });
});
