import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Box, Maximize2, Minus, Plus, RotateCw } from 'lucide-react';
import { Button, cn, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/ui';
import { PictureFrame } from './PictureFrame';
import { number } from './number';
import type { MorpheMeshPart, MorpheScene } from './morpheGltf';

const VERTEX_SHADER = `#version 300 es
precision highp float;
in vec3 a_pos;
in vec3 a_norm;
uniform mat4 u_mvp;
out vec3 v_norm;
void main() {
  v_norm = a_norm;
  gl_Position = u_mvp * vec4(a_pos, 1.0);
}`;

const FRAGMENT_SHADER = `#version 300 es
precision highp float;
in vec3 v_norm;
uniform vec3 u_color;
uniform float u_selected;
out vec4 outColor;
void main() {
  vec3 lightDir = normalize(vec3(0.55, 0.85, 0.65));
  float diffuse = max(dot(normalize(v_norm), lightDir), 0.0);
  float shade = 0.35 + 0.65 * diffuse;
  vec3 tint = mix(u_color, vec3(1.0, 0.82, 0.28), u_selected * 0.45);
  outColor = vec4(tint * shade, 1.0);
}`;

function expandFlatTriangles(part: MorpheMeshPart): { verts: Float32Array; norms: Float32Array; count: number } {
  const indices = part.indices;
  const triCount = part.triangleCount;
  const verts = new Float32Array(triCount * 9);
  const norms = new Float32Array(triCount * 9);
  const p = part.positions;
  for (let t = 0; t < triCount; t++) {
    const i0 = (indices ? indices[t * 3] : t * 3) * 3;
    const i1 = (indices ? indices[t * 3 + 1] : t * 3 + 1) * 3;
    const i2 = (indices ? indices[t * 3 + 2] : t * 3 + 2) * 3;
    const ax = p[i0], ay = p[i0 + 1], az = p[i0 + 2];
    const bx = p[i1], by = p[i1 + 1], bz = p[i1 + 2];
    const cx = p[i2], cy = p[i2 + 1], cz = p[i2 + 2];
    const ux = bx - ax, uy = by - ay, uz = bz - az;
    const vx = cx - ax, vy = cy - ay, vz = cz - az;
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len; ny /= len; nz /= len;
    const dst = t * 9;
    verts[dst] = ax; verts[dst + 1] = ay; verts[dst + 2] = az;
    verts[dst + 3] = bx; verts[dst + 4] = by; verts[dst + 5] = bz;
    verts[dst + 6] = cx; verts[dst + 7] = cy; verts[dst + 8] = cz;
    for (let k = 0; k < 3; k++) {
      norms[dst + k * 3] = nx;
      norms[dst + k * 3 + 1] = ny;
      norms[dst + k * 3 + 2] = nz;
    }
  }
  return { verts, norms, count: triCount * 3 };
}

function buildMvp(aspect: number, yaw: number, pitch: number, distance: number, center: { x: number; y: number; z: number }): Float32Array {
  const fov = Math.PI / 4;
  const f = 1 / Math.tan(fov / 2);
  const near = Math.max(0.01, distance * 0.02);
  const far = distance * 20;
  const nf = 1 / (near - far);
  const proj = new Float32Array([
    f / aspect, 0, 0, 0,
    0, f, 0, 0,
    0, 0, (far + near) * nf, -1,
    0, 0, 2 * far * near * nf, 0,
  ]);
  const cy = Math.cos(yaw), sy = Math.sin(yaw);
  const cp = Math.cos(pitch), sp = Math.sin(pitch);
  const eyeX = center.x + distance * cp * sy;
  const eyeY = center.y + distance * sp;
  const eyeZ = center.z + distance * cp * cy;
  let zx = eyeX - center.x, zy = eyeY - center.y, zz = eyeZ - center.z;
  const zLen = Math.hypot(zx, zy, zz) || 1;
  zx /= zLen; zy /= zLen; zz /= zLen;
  const xy = 0;
  let xx = zz, xz = -zx;
  const xLen = Math.hypot(xx, xy, xz) || 1;
  xx /= xLen; xz /= xLen;
  const yx = zy * xz - zz * xy;
  const yy = zz * xx - zx * xz;
  const yz = zx * xy - zy * xx;
  const view = new Float32Array([
    xx, yx, zx, 0,
    xy, yy, zy, 0,
    xz, yz, zz, 0,
    -(xx * eyeX + xy * eyeY + xz * eyeZ),
    -(yx * eyeX + yy * eyeY + yz * eyeZ),
    -(zx * eyeX + zy * eyeY + zz * eyeZ),
    1,
  ]);
  const out = new Float32Array(16);
  for (let col = 0; col < 4; col++) {
    for (let row = 0; row < 4; row++) {
      out[col * 4 + row] = proj[row] * view[col * 4] + proj[4 + row] * view[col * 4 + 1] + proj[8 + row] * view[col * 4 + 2] + proj[12 + row] * view[col * 4 + 3];
    }
  }
  return out;
}

/** Interactive 3D WebGL2 preview for Morphe assemblies (colliders.glb / glTF / STEP bounds). */
export function AssemblyPicture({ label, scene, fallback, fill = false }: {
  label: string;
  scene: MorpheScene;
  fallback?: ReactNode;
  fill?: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [error, setError] = useState<string>();
  const [yaw, setYaw] = useState(0.65);
  const [pitch, setPitch] = useState(0.42);
  const [zoom, setZoom] = useState(1);
  const [wireframe, setWireframe] = useState(false);
  const [selected, setSelected] = useState<number>(-1);
  const dragRef = useRef<{ x: number; y: number } | null>(null);

  const gpuMeshes = useMemo(() => scene.parts.map((part) => ({ part, ...expandFlatTriangles(part) })), [scene]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const gl = canvas.getContext('webgl2', { antialias: true });
    if (!gl) {
      setError('this browser has no WebGL2');
      return;
    }
    setError(undefined);

    const compile = (type: number, source: string) => {
      const shader = gl.createShader(type);
      if (!shader) throw new Error('Unable to create WebGL2 shader');
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        const log = gl.getShaderInfoLog(shader) ?? 'shader compile failed';
        gl.deleteShader(shader);
        throw new Error(log);
      }
      return shader;
    };

    let program: WebGLProgram | null = null;
    const buffers: WebGLBuffer[] = [];
    try {
      const vs = compile(gl.VERTEX_SHADER, VERTEX_SHADER);
      const fs = compile(gl.FRAGMENT_SHADER, FRAGMENT_SHADER);
      program = gl.createProgram();
      if (!program) throw new Error('Unable to create WebGL2 program');
      gl.attachShader(program, vs);
      gl.attachShader(program, fs);
      gl.linkProgram(program);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
        throw new Error(gl.getProgramInfoLog(program) ?? 'program link failed');
      }

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const width = Math.max(1, Math.floor((canvas.clientWidth || 640) * dpr));
      const height = Math.max(1, Math.floor((canvas.clientHeight || 360) * dpr));
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      gl.viewport(0, 0, width, height);
      gl.enable(gl.DEPTH_TEST);
      gl.clearColor(0.08, 0.1, 0.14, 1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.useProgram(program);

      const uMvp = gl.getUniformLocation(program, 'u_mvp');
      const uColor = gl.getUniformLocation(program, 'u_color');
      const uSelected = gl.getUniformLocation(program, 'u_selected');
      const aPos = gl.getAttribLocation(program, 'a_pos');
      const aNorm = gl.getAttribLocation(program, 'a_norm');

      const dist = (scene.bounds.radius * 3.1) / zoom;
      gl.uniformMatrix4fv(uMvp, false, buildMvp(width / height, yaw, pitch, dist, scene.bounds.center));

      gpuMeshes.forEach((mesh, idx) => {
        if (mesh.count === 0) return;
        const posBuf = gl.createBuffer()!;
        const normBuf = gl.createBuffer()!;
        buffers.push(posBuf, normBuf);
        gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
        gl.bufferData(gl.ARRAY_BUFFER, mesh.verts, gl.STATIC_DRAW);
        gl.enableVertexAttribArray(aPos);
        gl.vertexAttribPointer(aPos, 3, gl.FLOAT, false, 0, 0);

        gl.bindBuffer(gl.ARRAY_BUFFER, normBuf);
        gl.bufferData(gl.ARRAY_BUFFER, mesh.norms, gl.STATIC_DRAW);
        gl.enableVertexAttribArray(aNorm);
        gl.vertexAttribPointer(aNorm, 3, gl.FLOAT, false, 0, 0);

        gl.uniform3fv(uColor, mesh.part.color);
        gl.uniform1f(uSelected, idx === selected ? 1 : 0);
        gl.drawArrays(wireframe ? gl.LINE_LOOP : gl.TRIANGLES, 0, mesh.count);
      });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }

    return () => {
      buffers.forEach((b) => gl.deleteBuffer(b));
      if (program) gl.deleteProgram(program);
    };
  }, [gpuMeshes, scene.bounds, yaw, pitch, zoom, wireframe, selected]);

  const reset = () => { setYaw(0.65); setPitch(0.42); setZoom(1); };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const step = 0.2;
    const actions: Record<string, () => void> = {
      ArrowLeft: () => setYaw((y) => y - step),
      ArrowRight: () => setYaw((y) => y + step),
      ArrowUp: () => setPitch((p) => Math.min(1.4, p + step)),
      ArrowDown: () => setPitch((p) => Math.max(-1.4, p - step)),
      '+': () => setZoom((z) => Math.min(5, z * 1.25)),
      '=': () => setZoom((z) => Math.min(5, z * 1.25)),
      '-': () => setZoom((z) => Math.max(0.25, z / 1.25)),
      0: reset,
      w: () => setWireframe((w) => !w),
    };
    if (actions[event.key]) { event.preventDefault(); actions[event.key](); }
  };

  const chosen = selected >= 0 ? scene.parts[selected] : undefined;
  const size = scene.bounds.size;
  const statusText = [
    `${scene.parts.length} part${scene.parts.length === 1 ? '' : 's'}`,
    `${scene.totalTriangles.toLocaleString('en')} triangles`,
    `bounds ${number(size.x)} × ${number(size.y)} × ${number(size.z)}`,
    chosen ? `Selected: ${chosen.name} (${chosen.triangleCount} triangles).` : 'Drag or use arrow keys to orbit.',
    scene.notice,
  ].filter(Boolean).join('. ');

  return (
    <PictureFrame
      label={label}
      error={error}
      fallback={fallback}
      fill={fill}
      status={statusText}
      controls={<>
        <Button size="icon" variant="ghost" aria-label="Zoom out" title="Zoom out" onClick={() => setZoom((z) => Math.max(0.25, z / 1.25))}><Minus /></Button>
        <Button size="icon" variant="ghost" aria-label="Zoom in" title="Zoom in" onClick={() => setZoom((z) => Math.min(5, z * 1.25))}><Plus /></Button>
        <Button size="icon" variant="ghost" aria-label="Orbit right" title="Orbit" onClick={() => setYaw((y) => y + 0.45)}><RotateCw /></Button>
        <Button size="icon" variant="ghost" aria-label="Reset camera" title="Reset camera" onClick={reset}><Maximize2 /></Button>
        <Button size="sm" variant={wireframe ? 'primary' : 'outline'} aria-pressed={wireframe} onClick={() => setWireframe((w) => !w)}><Box className="mr-1 size-4" aria-hidden /> Wireframe</Button>
      </>}
      canvas={<canvas
        ref={canvasRef}
        role="application"
        tabIndex={0}
        aria-roledescription="3D assembly"
        aria-label={`${label}. Arrow keys orbit the 3D Morphe assembly, plus and minus zoom, 0 resets the camera, W toggles wireframe.`}
        onKeyDown={onKeyDown}
        onPointerDown={(e) => { dragRef.current = { x: e.clientX, y: e.clientY }; }}
        onPointerUp={() => { dragRef.current = null; }}
        onPointerLeave={() => { dragRef.current = null; }}
        onPointerMove={(e) => {
          if (!dragRef.current) return;
          const dx = e.clientX - dragRef.current.x;
          const dy = e.clientY - dragRef.current.y;
          dragRef.current = { x: e.clientX, y: e.clientY };
          setYaw((y) => y - dx * 0.01);
          setPitch((p) => Math.max(-1.4, Math.min(1.4, p + dy * 0.01)));
        }}
        onWheel={(e) => {
          e.preventDefault();
          setZoom((z) => Math.max(0.25, Math.min(5, z * (e.deltaY < 0 ? 1.1 : 1 / 1.1))));
        }}
        className={cn('block w-full cursor-grab touch-none focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring active:cursor-grabbing', fill ? 'min-h-0 flex-1' : 'h-[28rem]')}
      />}
      table={() => (
        <Table>
          <caption className="p-2 text-left text-sm text-muted-foreground">
            {scene.name} ({scene.format.toUpperCase()}{scene.generator ? ` · ${scene.generator}` : ''})
          </caption>
          <TableHeader>
            <TableRow>
              <TableHead scope="col">Part / Collider</TableHead>
              <TableHead scope="col">Triangles</TableHead>
              <TableHead scope="col">Vertices</TableHead>
              <TableHead scope="col">Dimensions (X × Y × Z)</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {scene.parts.map((part, idx) => (
              <TableRow key={part.id}>
                <TableCell>
                  <Button size="sm" variant="ghost" aria-pressed={idx === selected} onClick={() => setSelected(idx === selected ? -1 : idx)}>
                    {part.name}
                  </Button>
                </TableCell>
                <TableCell>{part.triangleCount.toLocaleString('en')}</TableCell>
                <TableCell>{part.vertexCount.toLocaleString('en')}</TableCell>
                <TableCell>{`${number(part.bounds.size.x)} × ${number(part.bounds.size.y)} × ${number(part.bounds.size.z)}`}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    />
  );
}
