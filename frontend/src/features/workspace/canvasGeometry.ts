import type { CanvasColor } from './canvasStore';

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type PortSide = 'top' | 'right' | 'bottom' | 'left';

export const PORT_SIDES: readonly PortSide[] = ['top', 'right', 'bottom', 'left'];

export function portPoint(rect: Rect, side: PortSide): { x: number; y: number } {
  switch (side) {
    case 'top':
      return { x: rect.x + rect.w / 2, y: rect.y };
    case 'right':
      return { x: rect.x + rect.w, y: rect.y + rect.h / 2 };
    case 'bottom':
      return { x: rect.x + rect.w / 2, y: rect.y + rect.h };
    case 'left':
      return { x: rect.x, y: rect.y + rect.h / 2 };
  }
}

export function bestPorts(from: Rect, to: Rect): { fromSide: PortSide; toSide: PortSide } {
  const fcx = from.x + from.w / 2;
  const fcy = from.y + from.h / 2;
  const tcx = to.x + to.w / 2;
  const tcy = to.y + to.h / 2;
  const dx = tcx - fcx;
  const dy = tcy - fcy;

  if (Math.abs(dx) >= Math.abs(dy)) {
    return dx >= 0 ? { fromSide: 'right', toSide: 'left' } : { fromSide: 'left', toSide: 'right' };
  }
  return dy >= 0 ? { fromSide: 'bottom', toSide: 'top' } : { fromSide: 'top', toSide: 'bottom' };
}

function portNormal(side: PortSide): { nx: number; ny: number } {
  switch (side) {
    case 'top':
      return { nx: 0, ny: -1 };
    case 'right':
      return { nx: 1, ny: 0 };
    case 'bottom':
      return { nx: 0, ny: 1 };
    case 'left':
      return { nx: -1, ny: 0 };
  }
}

export function bezierEdgePath(
  p1: { x: number; y: number },
  s1: PortSide,
  p2: { x: number; y: number },
  s2: PortSide,
): { d: string; midX: number; midY: number } {
  const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
  const offset = Math.max(36, Math.min(160, dist * 0.42));
  const n1 = portNormal(s1);
  const n2 = portNormal(s2);
  const c1x = p1.x + n1.nx * offset;
  const c1y = p1.y + n1.ny * offset;
  const c2x = p2.x + n2.nx * offset;
  const c2y = p2.y + n2.ny * offset;

  const midX = 0.125 * p1.x + 0.375 * c1x + 0.375 * c2x + 0.125 * p2.x;
  const midY = 0.125 * p1.y + 0.375 * c1y + 0.375 * c2y + 0.125 * p2.y;
  const d = `M ${p1.x} ${p1.y} C ${c1x} ${c1y}, ${c2x} ${c2y}, ${p2.x} ${p2.y}`;
  return { d, midX, midY };
}

export function rectsIntersect(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

export function centerInRect(child: Rect, parent: Rect): boolean {
  const cx = child.x + child.w / 2;
  const cy = child.y + child.h / 2;
  return cx >= parent.x && cx <= parent.x + parent.w && cy >= parent.y && cy <= parent.y + parent.h;
}

/** Strip common markdown syntax to produce a readable plain-text card excerpt. */
export function plainExcerpt(raw: string | undefined, maxLen = 220): string {
  if (!raw) return '';
  const cleaned = raw
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^>\s?/gm, '')
    .replace(/^[-*+]\s+/gm, '• ')
    .replace(/[*_~]{1,3}([^*_~]+)[*_~]{1,3}/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned.length <= maxLen) return cleaned;
  return `${cleaned.slice(0, maxLen - 1).trimEnd()}…`;
}

export interface CanvasToneStyles {
  card: string;
  accentBar: string;
  group: string;
  groupBadge: string;
  dot: string;
  stroke: string;
  label: string;
}

export const CANVAS_TONE: Record<CanvasColor, CanvasToneStyles> = {
  default: {
    card: 'border-border bg-surface',
    accentBar: 'bg-border-strong/50',
    group: 'border-border-strong/60 bg-surface-2/40',
    groupBadge: 'bg-surface border-border text-foreground',
    dot: 'bg-muted-foreground/60',
    stroke: 'hsl(var(--border-strong))',
    label: 'Neutral',
  },
  primary: {
    card: 'border-primary/40 bg-primary/5',
    accentBar: 'bg-primary',
    group: 'border-primary/40 bg-primary/5',
    groupBadge: 'bg-primary/15 border-primary/40 text-primary',
    dot: 'bg-primary',
    stroke: 'hsl(var(--primary))',
    label: 'Accent',
  },
  info: {
    card: 'border-info/40 bg-info/5',
    accentBar: 'bg-info',
    group: 'border-info/40 bg-info/5',
    groupBadge: 'bg-info/15 border-info/40 text-info',
    dot: 'bg-info',
    stroke: 'hsl(var(--info))',
    label: 'Info',
  },
  success: {
    card: 'border-success/40 bg-success/5',
    accentBar: 'bg-success',
    group: 'border-success/40 bg-success/5',
    groupBadge: 'bg-success/15 border-success/40 text-success',
    dot: 'bg-success',
    stroke: 'hsl(var(--success))',
    label: 'Success',
  },
  warning: {
    card: 'border-warning/40 bg-warning/5',
    accentBar: 'bg-warning',
    group: 'border-warning/40 bg-warning/5',
    groupBadge: 'bg-warning/15 border-warning/40 text-warning',
    dot: 'bg-warning',
    stroke: 'hsl(var(--warning))',
    label: 'Warning',
  },
  destructive: {
    card: 'border-destructive/40 bg-destructive/5',
    accentBar: 'bg-destructive',
    group: 'border-destructive/40 bg-destructive/5',
    groupBadge: 'bg-destructive/15 border-destructive/40 text-destructive',
    dot: 'bg-destructive',
    stroke: 'hsl(var(--destructive))',
    label: 'Alert',
  },
};
