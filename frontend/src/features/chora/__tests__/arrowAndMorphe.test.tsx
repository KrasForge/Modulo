import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { arrowTableToPicture, encodeArrowIpc, isArrowIpc, readArrowIpc } from '../arrowIpc';
import { ChoraCanvas } from '../ChoraCanvas';
import { demoMorpheGlb, encodeGlbBoxes, isGlbBuffer, parseGlb, parseMorpheAssembly, parseStepMetadata } from '../morpheGltf';
import { readRecording } from '../recordings';
import { MorpheAssemblyPreview } from '../SimulationsView';

afterEach(() => vi.restoreAllMocks());

describe('zero-copy Apache Arrow IPC ingestion', () => {
  it('reads Arrow IPC File graph buffers zero-copy (sharing the input ArrayBuffer)', () => {
    const raw = encodeArrowIpc([
      { name: 'node.position', data: new Float32Array([0, 0, 10, 5, 20, -3]), listSize: 2 },
      { name: 'node.size', data: new Float32Array([1, 2, 3]) },
      { name: 'node.cluster', data: new Uint32Array([0, 1, 1]) },
      { name: 'node.name', data: ['Alpha', 'Beta', 'Gamma'] },
    ], { metadata: { 'chora.kind': 'graph' }, format: 'file' });

    expect(isArrowIpc(raw)).toBe(true);
    const table = readArrowIpc(raw);
    expect(table.rowCount).toBe(3);

    const picture = arrowTableToPicture(table);
    expect(picture.kind).toBe('graph');
    if (picture.kind === 'graph') {
      // Zero-copy guarantee: TypedArray views share the caller's original ArrayBuffer directly.
      expect(picture.graph.positions.buffer).toBe(raw);
      expect(picture.graph.sizes?.buffer).toBe(raw);
      expect(picture.graph.clusters?.buffer).toBe(raw);
      expect([...picture.graph.positions]).toEqual([0, 0, 10, 5, 20, -3]);
      expect(picture.graph.names).toEqual(['Alpha', 'Beta', 'Gamma']);
    }
  });

  it('reads Arrow IPC Stream field buffers zero-copy and auto-detects in readRecording', async () => {
    const raw = encodeArrowIpc([
      { name: 'field.value', data: new Float32Array([1.5, 2.5, 3.5, 4.5]) },
    ], { metadata: { 'chora.kind': 'field', 'chora.width': '2', 'chora.height': '2' }, format: 'stream' });

    expect(isArrowIpc(raw)).toBe(true);
    const table = readArrowIpc(raw);
    const picture = arrowTableToPicture(table);
    expect(picture.kind).toBe('field');
    if (picture.kind === 'field') {
      expect(picture.values.buffer).toBe(raw);
      expect(picture.size).toEqual([2, 2]);
      expect([...picture.values]).toEqual([1.5, 2.5, 3.5, 4.5]);
    }

    const blob = { size: raw.byteLength, arrayBuffer: async () => raw } as Blob;
    const source = await readRecording(blob);
    expect(source.kind).toBe('arrow');
  });

  it('reads Arrow IPC timeline series zero-copy and renders inside <ChoraCanvas />', () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const raw = encodeArrowIpc([
      { name: 'temperature', data: new Float64Array([20.5, 21.0, 22.25]) },
    ], { metadata: { 'chora.time_unit': 's', 'chora.unit.temperature': 'C' }, format: 'file' });

    const table = readArrowIpc(raw);
    const picture = arrowTableToPicture(table);
    expect(picture.kind).toBe('timeline');
    if (picture.kind === 'timeline') {
      expect((picture.timeline.series[0].values as Float64Array).buffer).toBe(raw);
      expect(picture.timeline.series[0].unit).toBe('C');
    }

    render(<ChoraCanvas label="Thermal run" source={{ kind: 'arrow', buffer: raw }} />);
    fireEvent.click(screen.getByRole('button', { name: 'Table' }));
    expect(screen.getByRole('region', { name: 'Thermal run, table' })).toBeInTheDocument();
    expect(screen.getByText('temperature (C)')).toBeInTheDocument();
  });

  it('reports malformed Arrow buffers cleanly in <ChoraCanvas />', () => {
    const broken = new Uint8Array([0x41, 0x52, 0x52, 0x4f, 0x57, 0x31, 0, 0, 1, 2, 3, 4]).buffer;
    render(<ChoraCanvas label="Bad arrow" source={{ kind: 'arrow', buffer: broken }} />);
    expect(screen.getByText(/This file cannot be shown/)).toBeInTheDocument();
  });
});

describe('3D Morphe assembly preview (colliders.glb / STEP)', () => {
  it('parses binary glTF 2.0 colliders.glb with zero-copy buffers for untransformed meshes', () => {
    const glb = encodeGlbBoxes([
      { name: 'chassis_collider', size: [2, 1, 1] },
      { name: 'pcb_assembly', size: [1.5, 0.2, 0.8], offset: [0, 0.6, 0] },
    ]);

    expect(isGlbBuffer(glb)).toBe(true);
    const scene = parseGlb(glb, 'colliders.glb');
    expect(scene.format).toBe('glb');
    expect(scene.parts).toHaveLength(2);
    expect(scene.parts[0].name).toBe('chassis_collider');
    expect(scene.parts[0].positions.buffer).toBe(glb);
    expect(scene.parts[0].indices?.buffer).toBe(glb);
    expect(scene.parts[0].triangleCount).toBe(12);
    expect(scene.parts[1].bounds.center.y).toBeCloseTo(0.6, 4);
    expect(scene.totalTriangles).toBe(24);
  });

  it('auto-detects .glb and ISO-10303-21 STEP files in readRecording and parseMorpheAssembly', async () => {
    const glb = demoMorpheGlb();
    const glbSource = await readRecording({ size: glb.byteLength, name: 'colliders.glb', arrayBuffer: async () => glb } as unknown as File);
    expect(glbSource.kind).toBe('assembly');

    const stepText = `ISO-10303-21;
HEADER;
FILE_NAME('enclosure.step','2026-12-25',('Morphe'),('KrasForge'),'FreeCAD','Morphe','');
ENDSEC;
DATA;
#10 = PRODUCT('chassis','Enclosure Chassis','',(#1));
#20 = PRODUCT('lid','Top Lid','',(#1));
#30 = MANIFOLD_SOLID_BREP('Solid1',#31);
ENDSEC;
END-ISO-10303-21;`;
    const stepBuf = new TextEncoder().encode(stepText).buffer;
    const stepSource = await readRecording({ size: stepBuf.byteLength, name: 'enclosure.step', arrayBuffer: async () => stepBuf } as unknown as File);
    expect(stepSource.kind).toBe('assembly');

    const parsedStep = parseStepMetadata(stepText, 'enclosure.step');
    expect(parsedStep.format).toBe('step');
    expect(parsedStep.parts.map((p) => p.name)).toEqual(['Enclosure Chassis', 'Top Lid']);
    expect(parsedStep.notice).toContain('1 solid');

    expect(parseMorpheAssembly(stepBuf, 'enclosure.step').format).toBe('step');
  });

  it('renders 3D Morphe colliders.glb inside <ChoraCanvas /> and MorpheAssemblyPreview', () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    render(<MorpheAssemblyPreview />);
    fireEvent.click(screen.getByRole('button', { name: /Load sample colliders\.glb/i }));
    expect(screen.getByText('enclosure_base')).toBeInTheDocument();
    expect(screen.getByText('main_pcb')).toBeInTheDocument();
    expect(screen.getByText('heatsink_fin_array')).toBeInTheDocument();
    expect(screen.getByText('power_stage_collider')).toBeInTheDocument();
    expect(screen.getByText(/4 parts\. 48 triangles/)).toBeInTheDocument();
  });
});
