import { useEffect, useRef, useState } from 'react';
import { Box, Grid3X3, RotateCcw } from 'lucide-react';
import { Button, cn } from '@/ui';

export interface ParsedStlMesh {
  /** Flat array of triangle vertices: 9 floats per triangle (x1,y1,z1, x2,y2,z2, x3,y3,z3), centered at origin. */
  vertices: Float32Array;
  /** Flat array of face normals: 3 floats per triangle. */
  normals: Float32Array;
  triangleCount: number;
  sizeMm: { x: number; y: number; z: number };
  radius: number;
}

/**
 * Pure TypeScript ASCII & Binary `.stl` mesh parser with automatic centering and bounding-box sizing.
 * Caps rendered triangles cleanly for smooth 60fps canvas interaction even on large exports.
 */
export function parseStlBuffer(buffer: ArrayBuffer): ParsedStlMesh {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);

  // Detect binary STL: >= 84 bytes and exact expected byte length `84 + 50 * triCount`
  const headerTriCount = bytes.byteLength >= 84 ? view.getUint32(80, true) : 0;
  const isBinary =
    bytes.byteLength >= 84 &&
    headerTriCount > 0 &&
    84 + headerTriCount * 50 === bytes.byteLength;

  const rawVerts: number[] = [];
  const rawNorms: number[] = [];

  if (isBinary) {
    const stride = headerTriCount > 24000 ? Math.ceil(headerTriCount / 24000) : 1;
    for (let i = 0; i < headerTriCount; i += stride) {
      const off = 84 + i * 50;
      const nx = view.getFloat32(off, true);
      const ny = view.getFloat32(off + 4, true);
      const nz = view.getFloat32(off + 8, true);
      rawNorms.push(nx, ny, nz);
      for (let v = 0; v < 3; v += 1) {
        const vOff = off + 12 + v * 12;
        rawVerts.push(
          view.getFloat32(vOff, true),
          view.getFloat32(vOff + 4, true),
          view.getFloat32(vOff + 8, true),
        );
      }
    }
  } else {
    const text = new TextDecoder().decode(bytes);
    const facetRegex =
      /facet\s+normal\s+([eE0-9.+-]+)\s+([eE0-9.+-]+)\s+([eE0-9.+-]+)[\s\S]*?vertex\s+([eE0-9.+-]+)\s+([eE0-9.+-]+)\s+([eE0-9.+-]+)[\s\S]*?vertex\s+([eE0-9.+-]+)\s+([eE0-9.+-]+)\s+([eE0-9.+-]+)[\s\S]*?vertex\s+([eE0-9.+-]+)\s+([eE0-9.+-]+)\s+([eE0-9.+-]+)/g;
    let m: RegExpExecArray | null;
    while ((m = facetRegex.exec(text)) !== null) {
      rawNorms.push(Number(m[1]), Number(m[2]), Number(m[3]));
      for (let k = 4; k <= 12; k += 1) rawVerts.push(Number(m[k]));
      if (rawNorms.length / 3 >= 24000) break;
    }
  }

  const triCount = Math.floor(rawVerts.length / 9);
  if (triCount === 0) {
    throw new Error('No triangles found in STL file');
  }

  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < rawVerts.length; i += 3) {
    const x = rawVerts[i];
    const y = rawVerts[i + 1];
    const z = rawVerts[i + 2];
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
  }

  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const cz = (minZ + maxZ) / 2;
  const sx = maxX - minX;
  const sy = maxY - minY;
  const sz = maxZ - minZ;
  const radius = Math.max(1e-3, Math.hypot(sx, sy, sz) / 2);

  const vertices = new Float32Array(rawVerts.length);
  for (let i = 0; i < rawVerts.length; i += 3) {
    vertices[i] = rawVerts[i] - cx;
    vertices[i + 1] = rawVerts[i + 1] - cy;
    vertices[i + 2] = rawVerts[i + 2] - cz;
  }

  return {
    vertices,
    normals: new Float32Array(rawNorms),
    triangleCount: triCount,
    sizeMm: {
      x: Number(sx.toFixed(1)),
      y: Number(sy.toFixed(1)),
      z: Number(sz.toFixed(1)),
    },
    radius,
  };
}

export function decodeBase64ToArrayBuffer(dataUrlOrBase64: string): ArrayBuffer {
  const b64 = dataUrlOrBase64.includes(',') ? dataUrlOrBase64.split(',')[1] : dataUrlOrBase64;
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

/**
 * Interactive Drag-to-Orbit 3D CAD `.stl` Canvas Viewport (solid shaded + wireframe toggle).
 */
export function StlViewportCanvas({
  mesh,
  showGrid = true,
}: {
  mesh: ParsedStlMesh;
  showGrid?: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [rot, setRot] = useState({ yaw: 0.65, pitch: -0.45 });
  const [zoom, setZoom] = useState(1);
  const [wireframe, setWireframe] = useState(false);
  const dragRef = useRef<{ x: number; y: number; yaw: number; pitch: number } | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    const w = Math.max(300, Math.round(rect.width));
    const h = Math.max(240, Math.round(rect.height));
    if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
      canvas.width = w * dpr;
      canvas.height = h * dpr;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    if (showGrid) {
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.12)';
      ctx.lineWidth = 1;
      for (let gx = 0; gx < w; gx += 28) {
        ctx.beginPath();
        ctx.moveTo(gx, 0);
        ctx.lineTo(gx, h);
        ctx.stroke();
      }
      for (let gy = 0; gy < h; gy += 28) {
        ctx.beginPath();
        ctx.moveTo(0, gy);
        ctx.lineTo(w, gy);
        ctx.stroke();
      }
    }

    const scale = ((Math.min(w, h) * 0.38) / mesh.radius) * zoom;
    const cosY = Math.cos(rot.yaw);
    const sinY = Math.sin(rot.yaw);
    const cosP = Math.cos(rot.pitch);
    const sinP = Math.sin(rot.pitch);

    const project = (x: number, y: number, z: number): [number, number, number] => {
      const x1 = x * cosY - z * sinY;
      const z1 = x * sinY + z * cosY;
      const y2 = y * cosP - z1 * sinP;
      const z2 = y * sinP + z1 * cosP;
      return [w / 2 + x1 * scale, h / 2 - y2 * scale, z2];
    };

    const tris: Array<{
      p1: [number, number, number];
      p2: [number, number, number];
      p3: [number, number, number];
      depth: number;
      shade: number;
    }> = [];

    const v = mesh.vertices;
    const n = mesh.normals;
    for (let i = 0; i < mesh.triangleCount; i += 1) {
      const vi = i * 9;
      const ni = i * 3;
      const p1 = project(v[vi], v[vi + 1], v[vi + 2]);
      const p2 = project(v[vi + 3], v[vi + 4], v[vi + 5]);
      const p3 = project(v[vi + 6], v[vi + 7], v[vi + 8]);

      const nx1 = n[ni] * cosY - n[ni + 2] * sinY;
      const nz1 = n[ni] * sinY + n[ni + 2] * cosY;
      const ny2 = n[ni + 1] * cosP - nz1 * sinP;
      const nz2 = n[ni + 1] * sinP + nz1 * cosP;
      const shade = Math.max(0.22, Math.min(1, 0.35 + 0.65 * Math.abs(nx1 * 0.3 + ny2 * 0.55 + nz2 * 0.78)));

      tris.push({ p1, p2, p3, depth: (p1[2] + p2[2] + p3[2]) / 3, shade });
    }

    tris.sort((a, b) => a.depth - b.depth);

    for (const tri of tris) {
      ctx.beginPath();
      ctx.moveTo(tri.p1[0], tri.p1[1]);
      ctx.lineTo(tri.p2[0], tri.p2[1]);
      ctx.lineTo(tri.p3[0], tri.p3[1]);
      ctx.closePath();
      if (wireframe) {
        ctx.strokeStyle = 'rgba(99, 102, 241, 0.75)';
        ctx.lineWidth = 0.8;
        ctx.stroke();
      } else {
        const l = Math.round(35 + tri.shade * 42);
        ctx.fillStyle = `hsl(220 22% ${l}%)`;
        ctx.fill();
        ctx.strokeStyle = `hsl(220 22% ${Math.max(18, l - 14)}% / 0.35)`;
        ctx.lineWidth = 0.5;
        ctx.stroke();
      }
    }
  }, [mesh, rot, zoom, wireframe, showGrid]);

  return (
    <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
      <canvas
        ref={canvasRef}
        data-testid="stl-3d-canvas"
        onPointerDown={(e) => {
          (e.target as HTMLElement).setPointerCapture(e.pointerId);
          dragRef.current = { x: e.clientX, y: e.clientY, yaw: rot.yaw, pitch: rot.pitch };
        }}
        onPointerMove={(e) => {
          if (!dragRef.current) return;
          const dx = e.clientX - dragRef.current.x;
          const dy = e.clientY - dragRef.current.y;
          setRot({
            yaw: dragRef.current.yaw + dx * 0.01,
            pitch: Math.max(-1.45, Math.min(1.45, dragRef.current.pitch + dy * 0.01)),
          });
        }}
        onPointerUp={() => {
          dragRef.current = null;
        }}
        onWheel={(e) => {
          e.preventDefault();
          setZoom((z) => Math.max(0.35, Math.min(3.5, z * (e.deltaY > 0 ? 0.92 : 1.09))));
        }}
        className="size-full cursor-grab active:cursor-grabbing"
      />
      <div className="pointer-events-none absolute bottom-3 left-3 flex flex-wrap items-center gap-2 rounded-lg border border-border/80 bg-background/90 px-2.5 py-1.5 font-mono text-xxs text-muted-foreground backdrop-blur">
        <Box className="size-3.5 text-primary" />
        <span>
          {mesh.sizeMm.x} × {mesh.sizeMm.y} × {mesh.sizeMm.z} mm
        </span>
        <span>· {mesh.triangleCount.toLocaleString()} tris</span>
        <span>· Drag to orbit · Scroll to zoom</span>
      </div>
      <div className="absolute right-3 top-3 flex items-center gap-1">
        <Button
          type="button"
          size="sm"
          variant={wireframe ? 'secondary' : 'outline'}
          onClick={() => setWireframe((v) => !v)}
          className={cn('h-7 gap-1 bg-background/90 px-2 text-xxs backdrop-blur')}
        >
          <Grid3X3 className="size-3" />
          <span>{wireframe ? 'Wireframe' : 'Shaded'}</span>
        </Button>
        <Button
          type="button"
          size="icon-sm"
          variant="outline"
          title="Reset camera"
          onClick={() => {
            setRot({ yaw: 0.65, pitch: -0.45 });
            setZoom(1);
          }}
          className="h-7 w-7 bg-background/90 backdrop-blur"
        >
          <RotateCcw className="size-3" />
        </Button>
      </div>
    </div>
  );
}
