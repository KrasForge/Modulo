import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Copy,
  ExternalLink,
  FileText,
  Frame,
  Hand,
  HelpCircle,
  LayoutGrid,
  Magnet,
  Map as MapIcon,
  Maximize2,
  Minus,
  MoreHorizontal,
  MousePointer2,
  Pencil,
  Plus,
  Redo2,
  SquareDashed,
  StickyNote,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  EmptyState,
  Input,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Separator,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  cn,
} from '@/ui';
import type { CoreNote } from '@modulo/core';
import { isWorkspaceShortcut } from './workspaceKeyboard';
import { PinchTracker } from './pinchGesture';
import { useCanvasState } from './useCanvasState';
import { PluginStateNotice } from './plugins/PluginStateNotice';
import { relativeTime } from './workspaceUtils';
import {
  CANVAS_COLORS,
  DEFAULT_GROUP_H,
  DEFAULT_GROUP_W,
  DEFAULT_NOTE_H,
  DEFAULT_NOTE_W,
  DEFAULT_TEXT_H,
  DEFAULT_TEXT_W,
  addBoard,
  addCard,
  addGroup,
  addNodeEdge,
  addTextCard,
  duplicateBoard,
  groupNodeKey,
  newId,
  noteNodeKey,
  patchAnyEdge,
  patchCard,
  patchGroup,
  patchTextCard,
  removeAnyEdge,
  removeBoard,
  removeCard,
  removeGroup,
  removeTextCard,
  renameBoard,
  setActiveBoard,
  snapCoord,
  textNodeKey,
  tidyBoardLayout,
  translateNodes,
  updateBoard,
  type CanvasBoard,
  type CanvasColor,
  type CanvasEdgeStyle,
} from './canvasStore';
import {
  CANVAS_TONE,
  PORT_SIDES,
  bestPorts,
  bezierEdgePath,
  centerInRect,
  plainExcerpt,
  portPoint,
  rectsIntersect,
  type PortSide,
  type Rect,
} from './canvasGeometry';

interface View {
  x: number;
  y: number;
  k: number;
}

interface UnifiedEdge {
  id: string;
  from: string;
  to: string;
  label?: string;
  style?: CanvasEdgeStyle;
  color?: CanvasColor;
}

type ToolMode = 'select' | 'pan';

const MIN_K = 0.25;
const MAX_K = 2.5;
const GRID = 22;
const MIN_NOTE_W = 200;
const MIN_NOTE_H = 100;
const MIN_TEXT_W = 180;
const MIN_TEXT_H = 100;
const MIN_GROUP_W = 220;
const MIN_GROUP_H = 150;
const MAX_HISTORY = 40;

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

interface CanvasViewProps {
  notes: CoreNote[];
  /** Open a note in the notes view (switches view and selects it). */
  onOpenNote: (id: number) => void;
}

export function CanvasView({ notes, onOpenNote }: CanvasViewProps) {
  const synced = useCanvasState();
  const { state, setState } = synced;

  const [view, setView] = useState<View>({ x: 0, y: 0, k: 1 });
  const [viewport, setViewport] = useState({ w: 1200, h: 720 });
  const [tool, setTool] = useState<ToolMode>('select');
  const [spaceDown, setSpaceDown] = useState(false);
  const [snapEnabled, setSnapEnabled] = useState(false);
  const [minimapOpen, setMinimapOpen] = useState(true);

  const [selectedNodes, setSelectedNodes] = useState<Set<string>>(() => new Set());
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [editingGroupId, setEditingGroupId] = useState<string | null>(null);
  const [focusedTextId, setFocusedTextId] = useState<string | null>(null);

  const [connecting, setConnecting] = useState<{
    fromKey: string;
    fromSide: PortSide;
    x: number;
    y: number;
    hoverKey: string | null;
  } | null>(null);
  const [marquee, setMarquee] = useState<{ x1: number; y1: number; x2: number; y2: number } | null>(null);

  const [pickerOpen, setPickerOpen] = useState(false);
  const [renameOpen, setRenameOpen] = useState(false);
  const [renameValue, setRenameValue] = useState('');
  const [deleteOpen, setDeleteOpen] = useState(false);

  // Per-board undo/redo stacks (stores board snapshots).
  const [history, setHistory] = useState<{ past: CanvasBoard[]; future: CanvasBoard[] }>({ past: [], future: [] });

  const containerRef = useRef<HTMLDivElement | null>(null);
  const panRef = useRef({ active: false, lastX: 0, lastY: 0 });
  const dragRef = useRef<{
    keys: Set<string>;
    lastWorldX: number;
    lastWorldY: number;
    accDx: number;
    accDy: number;
    moved: boolean;
    snapshot: CanvasBoard;
  } | null>(null);
  const resizeRef = useRef<{
    kind: 'note' | 'text' | 'group';
    id: string | number;
    startX: number;
    startY: number;
    origW: number;
    origH: number;
    snapshot: CanvasBoard;
  } | null>(null);
  const marqueeRef = useRef<{ startX: number; startY: number; additive: boolean } | null>(null);
  const didInitBoardId = useRef<string | null>(null);

  const board = state.boards.find((b) => b.id === state.activeId) ?? state.boards[0];
  const boardRef = useRef(board);
  boardRef.current = board;
  const viewRef = useRef(view);
  viewRef.current = view;

  const noteById = useMemo(() => new Map(notes.map((n) => [n.id, n])), [notes]);
  const cards = useMemo(() => board.cards.filter((c) => noteById.has(c.noteId)), [board.cards, noteById]);
  const textCards = useMemo(() => board.textCards ?? [], [board.textCards]);
  const groups = useMemo(() => board.groups ?? [], [board.groups]);

  // Unified map of node rectangles (`note:<id>` and `text:<id>`) for edges, minimap, and marquee.
  const nodeRects = useMemo(() => {
    const map = new Map<string, Rect>();
    for (const c of cards) {
      map.set(noteNodeKey(c.noteId), {
        x: c.x,
        y: c.y,
        w: c.w ?? DEFAULT_NOTE_W,
        h: c.h ?? DEFAULT_NOTE_H,
      });
    }
    for (const t of textCards) {
      map.set(textNodeKey(t.id), { x: t.x, y: t.y, w: t.w, h: t.h });
    }
    return map;
  }, [cards, textCards]);

  const edges = useMemo<UnifiedEdge[]>(() => {
    const out: UnifiedEdge[] = [];
    for (const cn of board.connections) {
      const from = noteNodeKey(cn.from);
      const to = noteNodeKey(cn.to);
      if (nodeRects.has(from) && nodeRects.has(to)) {
        out.push({ id: cn.id, from, to, label: cn.label, style: cn.style, color: cn.color });
      }
    }
    for (const ed of board.edges ?? []) {
      if (nodeRects.has(ed.from) && nodeRects.has(ed.to)) {
        out.push({ id: ed.id, from: ed.from, to: ed.to, label: ed.label, style: ed.style, color: ed.color });
      }
    }
    return out;
  }, [board.connections, board.edges, nodeRects]);

  const availableNotes = useMemo(
    () => notes.filter((n) => !board.cards.some((c) => c.noteId === n.id)),
    [notes, board.cards],
  );

  // Reset selection & undo history when switching boards.
  useEffect(() => {
    setSelectedNodes(new Set());
    setSelectedEdgeId(null);
    setEditingGroupId(null);
    setFocusedTextId(null);
    setHistory({ past: [], future: [] });
  }, [board.id]);

  // Track container dimensions for minimap viewport overlay.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const syncSize = () => {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) setViewport({ w: r.width, h: r.height });
    };
    syncSize();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(syncSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const pushHistorySnapshot = useCallback((snapshot: CanvasBoard) => {
    setHistory((h) => ({
      past: [...h.past.slice(-(MAX_HISTORY - 1)), snapshot],
      future: [],
    }));
  }, []);

  const mutateActive = useCallback(
    (fn: (b: CanvasBoard) => CanvasBoard, recordUndo = true) => {
      if (recordUndo) pushHistorySnapshot(boardRef.current);
      setState((s) => {
        const id = s.boards.some((b) => b.id === s.activeId) ? s.activeId : s.boards[0].id;
        return updateBoard(s, id, fn);
      });
    },
    [pushHistorySnapshot, setState],
  );

  const undo = useCallback(() => {
    setHistory((h) => {
      if (h.past.length === 0) return h;
      const previous = h.past[h.past.length - 1];
      const current = boardRef.current;
      setState((s) => updateBoard(s, current.id, () => previous));
      return {
        past: h.past.slice(0, -1),
        future: [current, ...h.future.slice(0, MAX_HISTORY - 1)],
      };
    });
  }, [setState]);

  const redo = useCallback(() => {
    setHistory((h) => {
      if (h.future.length === 0) return h;
      const next = h.future[0];
      const current = boardRef.current;
      setState((s) => updateBoard(s, current.id, () => next));
      return {
        past: [...h.past.slice(-(MAX_HISTORY - 1)), current],
        future: h.future.slice(1),
      };
    });
  }, [setState]);

  const toWorld = useCallback((clientX: number, clientY: number) => {
    const r = containerRef.current?.getBoundingClientRect();
    const v = viewRef.current;
    if (!r) return { x: 0, y: 0 };
    return { x: (clientX - r.left - v.x) / v.k, y: (clientY - r.top - v.y) / v.k };
  }, []);

  // Wheel zoom (attached natively so preventDefault is honoured).
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      // Allow scrolling inside an active textarea when not pinching/zooming with Ctrl.
      const target = e.target as HTMLElement | null;
      if (target?.closest('textarea') && !e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const mx = e.clientX - r.left;
      const my = e.clientY - r.top;
      setView((v) => {
        const k2 = clamp(v.k * Math.exp(-e.deltaY * 0.0015), MIN_K, MAX_K);
        return { k: k2, x: mx - (mx - v.x) * (k2 / v.k), y: my - (my - v.y) * (k2 / v.k) };
      });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  // Two-finger pinch zoom and pan on touch (#492).
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const pinch = new PinchTracker();
    const local = (e: PointerEvent) => {
      const r = el.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    const down = (e: PointerEvent) => {
      if (e.pointerType !== 'touch') return;
      const p = local(e);
      pinch.down(e.pointerId, p.x, p.y);
      if (pinch.count >= 2) e.stopPropagation();
    };
    const move = (e: PointerEvent) => {
      if (e.pointerType !== 'touch') return;
      const p = local(e);
      const step = pinch.move(e.pointerId, p.x, p.y);
      if (pinch.count < 2) return;
      e.stopPropagation();
      if (!step) return;
      setView((v) => {
        const k2 = clamp(v.k * step.factor, MIN_K, MAX_K);
        const x = v.x + step.dx;
        const y = v.y + step.dy;
        return { k: k2, x: step.cx - (step.cx - x) * (k2 / v.k), y: step.cy - (step.cy - y) * (k2 / v.k) };
      });
    };
    const up = (e: PointerEvent) => pinch.up(e.pointerId);
    el.addEventListener('pointerdown', down, true);
    el.addEventListener('pointermove', move, true);
    el.addEventListener('pointerup', up, true);
    el.addEventListener('pointercancel', up, true);
    return () => {
      el.removeEventListener('pointerdown', down, true);
      el.removeEventListener('pointermove', move, true);
      el.removeEventListener('pointerup', up, true);
      el.removeEventListener('pointercancel', up, true);
    };
  }, []);

  const fitView = useCallback(() => {
    const el = containerRef.current;
    const r = el?.getBoundingClientRect();
    if (!r || !r.width) return;

    const allRects: Rect[] = [
      ...Array.from(nodeRects.values()),
      ...groups.map((g) => ({ x: g.x, y: g.y, w: g.w, h: g.h })),
    ];
    if (allRects.length === 0) {
      setView({ x: r.width / 2, y: r.height / 2, k: 1 });
      return;
    }
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const rc of allRects) {
      minX = Math.min(minX, rc.x);
      minY = Math.min(minY, rc.y);
      maxX = Math.max(maxX, rc.x + rc.w);
      maxY = Math.max(maxY, rc.y + rc.h);
    }
    const pad = 84;
    const bw = Math.max(maxX - minX, 1);
    const bh = Math.max(maxY - minY, 1);
    const k = clamp(Math.min((r.width - pad * 2) / bw, (r.height - pad * 2) / bh), MIN_K, 1.25);
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    setView({ k, x: r.width / 2 - cx * k, y: r.height / 2 - cy * k });
  }, [groups, nodeRects]);

  // Frame each board once on open/switch.
  useEffect(() => {
    if (didInitBoardId.current === board.id) return;
    const el = containerRef.current;
    const r = el?.getBoundingClientRect();
    if (!r || !r.width) return;
    didInitBoardId.current = board.id;
    fitView();
  }, [board.id, fitView]);

  const deleteSelection = useCallback(() => {
    if (selectedEdgeId) {
      mutateActive((b) => removeAnyEdge(b, selectedEdgeId));
      setSelectedEdgeId(null);
      return;
    }
    if (selectedNodes.size === 0) return;
    mutateActive((b) => {
      let next = b;
      for (const key of selectedNodes) {
        if (key.startsWith('note:')) next = removeCard(next, Number(key.slice(5)));
        else if (key.startsWith('text:')) next = removeTextCard(next, key.slice(5));
        else if (key.startsWith('group:')) next = removeGroup(next, key.slice(6));
      }
      return next;
    });
    setSelectedNodes(new Set());
  }, [mutateActive, selectedEdgeId, selectedNodes]);

  // Global keyboard shortcuts (Space to pan, Delete/Backspace, Undo/Redo, Escape, V/H tool switch, 0 to fit).
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        if (!isWorkspaceShortcut(e)) return;
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'y') {
        if (!isWorkspaceShortcut(e)) return;
        e.preventDefault();
        redo();
        return;
      }
      if (e.key === 'Escape') {
        setSelectedNodes(new Set());
        setSelectedEdgeId(null);
        setEditingGroupId(null);
        setConnecting(null);
        return;
      }
      if (!isWorkspaceShortcut(e)) return;
      if (e.code === 'Space' && !e.repeat) {
        e.preventDefault();
        setSpaceDown(true);
        return;
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (selectedEdgeId || selectedNodes.size > 0) {
          e.preventDefault();
          deleteSelection();
        }
        return;
      }
      if (e.key === 'v' || e.key === 'V') setTool('select');
      else if (e.key === 'h' || e.key === 'H') setTool('pan');
      else if (e.key === '0') fitView();
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') setSpaceDown(false);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [deleteSelection, fitView, redo, selectedEdgeId, selectedNodes.size, undo]);

  const zoomBy = (factor: number) => {
    const r = containerRef.current?.getBoundingClientRect();
    if (!r) return;
    const mx = r.width / 2;
    const my = r.height / 2;
    setView((v) => {
      const k2 = clamp(v.k * factor, MIN_K, MAX_K);
      return { k: k2, x: mx - (mx - v.x) * (k2 / v.k), y: my - (my - v.y) * (k2 / v.k) };
    });
  };

  const resetZoom = () => {
    const r = containerRef.current?.getBoundingClientRect();
    if (!r) return;
    const mx = r.width / 2;
    const my = r.height / 2;
    setView((v) => ({ k: 1, x: mx - (mx - v.x) * (1 / v.k), y: my - (my - v.y) * (1 / v.k) }));
  };

  const viewportCenterWorld = () => {
    const r = containerRef.current?.getBoundingClientRect();
    const v = viewRef.current;
    const cx = r ? (r.width / 2 - v.x) / v.k : 0;
    const cy = r ? (r.height / 2 - v.y) / v.k : 0;
    return { cx, cy };
  };

  const addNoteToCanvas = (noteId: number) => {
    const { cx, cy } = viewportCenterWorld();
    const jitter = () => (Math.random() - 0.5) * 44;
    const x = snapCoord(Math.round(cx - DEFAULT_NOTE_W / 2 + jitter()), snapEnabled);
    const y = snapCoord(Math.round(cy - DEFAULT_NOTE_H / 2 + jitter()), snapEnabled);
    mutateActive((b) => addCard(b, noteId, x, y));
    setSelectedNodes(new Set([noteNodeKey(noteId)]));
    setSelectedEdgeId(null);
  };

  const createTextCardAt = (wx: number, wy: number) => {
    const x = snapCoord(Math.round(wx - DEFAULT_TEXT_W / 2), snapEnabled);
    const y = snapCoord(Math.round(wy - DEFAULT_TEXT_H / 2), snapEnabled);
    const id = newId('tx');
    mutateActive((b) => addTextCard(b, x, y, { id, color: 'warning' }).board);
    setSelectedNodes(new Set([textNodeKey(id)]));
    setSelectedEdgeId(null);
    setFocusedTextId(id);
  };

  const addTextCardCenter = () => {
    const { cx, cy } = viewportCenterWorld();
    createTextCardAt(cx + (Math.random() - 0.5) * 32, cy + (Math.random() - 0.5) * 32);
  };

  const addGroupCenter = () => {
    // If multiple cards are selected, wrap them in a group automatically!
    const selectedRects: Rect[] = [];
    for (const key of selectedNodes) {
      const rc = nodeRects.get(key);
      if (rc) selectedRects.push(rc);
    }
    let gx: number;
    let gy: number;
    let gw = DEFAULT_GROUP_W;
    let gh = DEFAULT_GROUP_H;
    if (selectedRects.length > 0) {
      const pad = 32;
      const topPad = 48;
      const minX = Math.min(...selectedRects.map((rc) => rc.x));
      const minY = Math.min(...selectedRects.map((rc) => rc.y));
      const maxX = Math.max(...selectedRects.map((rc) => rc.x + rc.w));
      const maxY = Math.max(...selectedRects.map((rc) => rc.y + rc.h));
      gx = snapCoord(Math.round(minX - pad), snapEnabled);
      gy = snapCoord(Math.round(minY - topPad), snapEnabled);
      gw = Math.max(MIN_GROUP_W, Math.round(maxX - minX + pad * 2));
      gh = Math.max(MIN_GROUP_H, Math.round(maxY - minY + topPad + pad));
    } else {
      const { cx, cy } = viewportCenterWorld();
      gx = snapCoord(Math.round(cx - gw / 2), snapEnabled);
      gy = snapCoord(Math.round(cy - gh / 2), snapEnabled);
    }
    const id = newId('gp');
    mutateActive((b) => addGroup(b, gx, gy, 'Group', { id, w: gw, h: gh, color: 'primary' }).board);
    setSelectedNodes(new Set([groupNodeKey(id)]));
    setSelectedEdgeId(null);
    setEditingGroupId(id);
  };

  const isPanMode = tool === 'pan' || spaceDown;

  // ── Background pointer (pan or marquee select) ─────────────────────────────
  const onBgPointerDown = (e: React.PointerEvent) => {
    const target = e.target as HTMLElement | null;
    if (target && target !== e.currentTarget && target.closest('button, input, textarea, [data-canvas-ui]')) {
      return;
    }
    if (e.button === 1 || (e.button === 0 && isPanMode)) {
      e.preventDefault();
      containerRef.current?.setPointerCapture(e.pointerId);
      panRef.current = { active: true, lastX: e.clientX, lastY: e.clientY };
      return;
    }
    if (e.button !== 0) return;
    setSelectedEdgeId(null);
    setEditingGroupId(null);
    setFocusedTextId(null);
    if (!e.shiftKey) setSelectedNodes(new Set());

    const w = toWorld(e.clientX, e.clientY);
    containerRef.current?.setPointerCapture(e.pointerId);
    marqueeRef.current = { startX: w.x, startY: w.y, additive: e.shiftKey };
    setMarquee({ x1: w.x, y1: w.y, x2: w.x, y2: w.y });
  };

  const onBgPointerMove = (e: React.PointerEvent) => {
    if (panRef.current.active) {
      const dx = e.clientX - panRef.current.lastX;
      const dy = e.clientY - panRef.current.lastY;
      panRef.current.lastX = e.clientX;
      panRef.current.lastY = e.clientY;
      setView((v) => ({ ...v, x: v.x + dx, y: v.y + dy }));
      return;
    }
    if (marqueeRef.current) {
      const w = toWorld(e.clientX, e.clientY);
      const { startX, startY, additive } = marqueeRef.current;
      setMarquee({ x1: startX, y1: startY, x2: w.x, y2: w.y });
      const box: Rect = {
        x: Math.min(startX, w.x),
        y: Math.min(startY, w.y),
        w: Math.abs(w.x - startX),
        h: Math.abs(w.y - startY),
      };
      const hits = new Set<string>(additive ? selectedNodes : []);
      for (const [key, rc] of nodeRects.entries()) {
        if (rectsIntersect(box, rc)) hits.add(key);
      }
      for (const g of groups) {
        if (rectsIntersect(box, { x: g.x, y: g.y, w: g.w, h: g.h })) hits.add(groupNodeKey(g.id));
      }
      setSelectedNodes(hits);
    }
  };

  const onBgPointerUp = (e: React.PointerEvent) => {
    panRef.current.active = false;
    marqueeRef.current = null;
    setMarquee(null);
    try {
      containerRef.current?.releasePointerCapture(e.pointerId);
    } catch {
      /* pointer already released */
    }
  };

  const onBgDoubleClick = (e: React.MouseEvent) => {
    if (e.target !== e.currentTarget) return;
    const w = toWorld(e.clientX, e.clientY);
    createTextCardAt(w.x, w.y);
  };

  // ── Node dragging (supports multi-select + group carrying inner cards) ─────
  const startNodeDrag = (e: React.PointerEvent, nodeKey: string, includeContainedGroup?: Rect) => {
    if (e.button !== 0 || isPanMode) return;
    e.stopPropagation();
    setSelectedEdgeId(null);

    let activeSelection: Set<string>;
    if (e.shiftKey) {
      activeSelection = new Set(selectedNodes);
      if (activeSelection.has(nodeKey)) activeSelection.delete(nodeKey);
      else activeSelection.add(nodeKey);
      setSelectedNodes(activeSelection);
    } else if (selectedNodes.has(nodeKey)) {
      activeSelection = new Set(selectedNodes);
    } else {
      activeSelection = new Set([nodeKey]);
      setSelectedNodes(activeSelection);
    }

    const keysToMove = new Set(activeSelection);
    if (includeContainedGroup) {
      for (const [k, rc] of nodeRects.entries()) {
        if (centerInRect(rc, includeContainedGroup)) keysToMove.add(k);
      }
    }

    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const w = toWorld(e.clientX, e.clientY);
    dragRef.current = {
      keys: keysToMove,
      lastWorldX: w.x,
      lastWorldY: w.y,
      accDx: 0,
      accDy: 0,
      moved: false,
      snapshot: boardRef.current,
    };
  };

  const moveNodeDrag = (e: React.PointerEvent) => {
    const d = dragRef.current;
    if (!d) return;
    const w = toWorld(e.clientX, e.clientY);
    const rawDx = w.x - d.lastWorldX;
    const rawDy = w.y - d.lastWorldY;
    d.lastWorldX = w.x;
    d.lastWorldY = w.y;

    let stepDx = rawDx;
    let stepDy = rawDy;
    if (snapEnabled) {
      d.accDx += rawDx;
      d.accDy += rawDy;
      const snappedX = Math.trunc(d.accDx / GRID) * GRID;
      const snappedY = Math.trunc(d.accDy / GRID) * GRID;
      d.accDx -= snappedX;
      d.accDy -= snappedY;
      stepDx = snappedX;
      stepDy = snappedY;
    }

    if (stepDx === 0 && stepDy === 0) return;
    if (!d.moved) {
      d.moved = true;
      pushHistorySnapshot(d.snapshot);
    }
    mutateActive((b) => translateNodes(b, d.keys, stepDx, stepDy), false);
  };

  const endNodeDrag = (e: React.PointerEvent) => {
    dragRef.current = null;
    try {
      (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
    } catch {
      /* pointer already released */
    }
  };

  // ── Node resizing ──────────────────────────────────────────────────────────
  const startResize = (
    e: React.PointerEvent,
    kind: 'note' | 'text' | 'group',
    id: string | number,
    origW: number,
    origH: number,
  ) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const w = toWorld(e.clientX, e.clientY);
    pushHistorySnapshot(boardRef.current);
    resizeRef.current = { kind, id, startX: w.x, startY: w.y, origW, origH, snapshot: boardRef.current };
  };

  const moveResize = (e: React.PointerEvent) => {
    const rs = resizeRef.current;
    if (!rs) return;
    e.stopPropagation();
    const w = toWorld(e.clientX, e.clientY);
    const minW = rs.kind === 'group' ? MIN_GROUP_W : rs.kind === 'note' ? MIN_NOTE_W : MIN_TEXT_W;
    const minH = rs.kind === 'group' ? MIN_GROUP_H : rs.kind === 'note' ? MIN_NOTE_H : MIN_TEXT_H;
    const nextW = Math.max(minW, snapCoord(Math.round(rs.origW + (w.x - rs.startX)), snapEnabled));
    const nextH = Math.max(minH, snapCoord(Math.round(rs.origH + (w.y - rs.startY)), snapEnabled));
    mutateActive((b) => {
      if (rs.kind === 'note') return patchCard(b, rs.id as number, { w: nextW, h: nextH });
      if (rs.kind === 'text') return patchTextCard(b, rs.id as string, { w: nextW, h: nextH });
      return patchGroup(b, rs.id as string, { w: nextW, h: nextH });
    }, false);
  };

  const endResize = (e: React.PointerEvent) => {
    resizeRef.current = null;
    try {
      (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
    } catch {
      /* pointer already released */
    }
  };

  // ── 4-Side Connection Drag ─────────────────────────────────────────────────
  const onPortPointerDown = (e: React.PointerEvent, fromKey: string, fromSide: PortSide) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const w = toWorld(e.clientX, e.clientY);
    setConnecting({ fromKey, fromSide, x: w.x, y: w.y, hoverKey: null });
  };

  const onPortPointerMove = (e: React.PointerEvent) => {
    if (!connecting) return;
    const w = toWorld(e.clientX, e.clientY);
    const el = document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-node-key]');
    const targetKey = el?.getAttribute('data-node-key') ?? null;
    setConnecting((c) =>
      c ? { ...c, x: w.x, y: w.y, hoverKey: targetKey && targetKey !== c.fromKey ? targetKey : null } : c,
    );
  };

  const onPortPointerUp = (e: React.PointerEvent) => {
    if (connecting) {
      const el = document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-node-key]');
      const toKey = el?.getAttribute('data-node-key') ?? null;
      if (toKey && toKey !== connecting.fromKey) {
        mutateActive((b) => addNodeEdge(b, connecting.fromKey, toKey));
      }
      setConnecting(null);
    }
    try {
      (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
    } catch {
      /* pointer already released */
    }
  };

  // ── Board actions ──────────────────────────────────────────────────────────
  const createBoard = () => setState((s) => addBoard(s, `Canvas ${s.boards.length + 1}`));
  const duplicateActiveBoard = () => setState((s) => duplicateBoard(s, board.id));
  const openRename = () => {
    setRenameValue(board.name);
    setRenameOpen(true);
  };
  const commitRename = () => {
    const name = renameValue.trim();
    if (name) setState((s) => renameBoard(s, board.id, name));
    setRenameOpen(false);
  };
  const confirmDelete = () => {
    setState((s) => removeBoard(s, board.id));
    setDeleteOpen(false);
  };

  // ── Computed Edge Geometry ─────────────────────────────────────────────────
  const renderedEdges = useMemo(() => {
    return edges.map((ed) => {
      const r1 = nodeRects.get(ed.from)!;
      const r2 = nodeRects.get(ed.to)!;
      const { fromSide, toSide } = bestPorts(r1, r2);
      const p1 = portPoint(r1, fromSide);
      const p2 = portPoint(r2, toSide);
      const { d, midX, midY } = bezierEdgePath(p1, fromSide, p2, toSide);
      return { edge: ed, d, midX, midY };
    });
  }, [edges, nodeRects]);

  const selectedEdgeRender = renderedEdges.find((r) => r.edge.id === selectedEdgeId) ?? null;

  // ── Minimap bounds ─────────────────────────────────────────────────────────
  const minimapGeometry = useMemo(() => {
    const items: Array<{ rect: Rect; color: CanvasColor; kind: 'group' | 'note' | 'text' }> = [
      ...groups.map((g) => ({ rect: { x: g.x, y: g.y, w: g.w, h: g.h }, color: g.color ?? 'primary', kind: 'group' as const })),
      ...cards.map((c) => ({
        rect: { x: c.x, y: c.y, w: c.w ?? DEFAULT_NOTE_W, h: c.h ?? DEFAULT_NOTE_H },
        color: c.color ?? 'default',
        kind: 'note' as const,
      })),
      ...textCards.map((t) => ({ rect: { x: t.x, y: t.y, w: t.w, h: t.h }, color: t.color ?? 'warning', kind: 'text' as const })),
    ];
    const vpWorld: Rect = {
      x: -view.x / view.k,
      y: -view.y / view.k,
      w: viewport.w / view.k,
      h: viewport.h / view.k,
    };
    let minX = vpWorld.x;
    let minY = vpWorld.y;
    let maxX = vpWorld.x + vpWorld.w;
    let maxY = vpWorld.y + vpWorld.h;
    for (const it of items) {
      minX = Math.min(minX, it.rect.x);
      minY = Math.min(minY, it.rect.y);
      maxX = Math.max(maxX, it.rect.x + it.rect.w);
      maxY = Math.max(maxY, it.rect.y + it.rect.h);
    }
    const pad = 160;
    minX -= pad;
    minY -= pad;
    maxX += pad;
    maxY += pad;
    return {
      items,
      vpWorld,
      minX,
      minY,
      width: Math.max(maxX - minX, 1),
      height: Math.max(maxY - minY, 1),
    };
  }, [cards, groups, textCards, view.k, view.x, view.y, viewport.h, viewport.w]);

  const jumpFromMinimap = (e: React.PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const nx = clamp((e.clientX - r.left) / r.width, 0, 1);
    const ny = clamp((e.clientY - r.top) / r.height, 0, 1);
    const worldX = minimapGeometry.minX + nx * minimapGeometry.width;
    const worldY = minimapGeometry.minY + ny * minimapGeometry.height;
    setView((v) => ({
      ...v,
      x: viewport.w / 2 - worldX * v.k,
      y: viewport.h / 2 - worldY * v.k,
    }));
  };

  const totalItems = cards.length + textCards.length;
  const isEmpty = totalItems === 0 && groups.length === 0;

  return (
    <div className="flex flex-1 animate-fade-in flex-col overflow-hidden bg-background">
      <PluginStateNotice {...synced} />
      {synced.legacy && (
        <div className="flex flex-wrap items-center gap-3 border-b px-3 py-2 text-sm">
          <span>Canvas boards are saved in this browser.</span>
          <Button size="sm" variant="outline" disabled={!synced.ready} onClick={() => void synced.importLegacy()}>
            Import into this account
          </Button>
          <Button size="sm" variant="ghost" onClick={synced.exportRecovery}>
            Export recovery data
          </Button>
        </div>
      )}
      {synced.error && !synced.legacy && (
        <Button size="sm" variant="ghost" onClick={synced.exportRecovery}>
          Export recovery data
        </Button>
      )}
      {!synced.ready && !synced.error && (
        <p role="status" className="px-3 py-2 text-sm text-muted-foreground">
          Loading canvas cache…
        </p>
      )}

      {/* Top header */}
      <header className="flex h-11 shrink-0 items-center gap-1.5 border-b border-border bg-surface/60 px-3">
        <Frame className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <Select value={board.id} onValueChange={(id) => setState((s) => setActiveBoard(s, id))}>
          <SelectTrigger className="h-8 w-auto min-w-[8rem] gap-2 border-none bg-transparent px-1.5 font-medium shadow-none focus:ring-0">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {state.boards.map((b) => (
              <SelectItem key={b.id} value={b.id}>
                {b.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-sm" aria-label="Canvas actions">
              <MoreHorizontal className="size-4" aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="min-w-44">
            <DropdownMenuItem onClick={createBoard}>
              <Plus className="size-4" aria-hidden="true" />
              New canvas
            </DropdownMenuItem>
            <DropdownMenuItem onClick={duplicateActiveBoard}>
              <Copy className="size-4" aria-hidden="true" />
              Duplicate canvas
            </DropdownMenuItem>
            <DropdownMenuItem onClick={openRename}>
              <Pencil className="size-4" aria-hidden="true" />
              Rename
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onClick={() => setDeleteOpen(true)}
              disabled={state.boards.length <= 1}
              className="text-destructive focus:text-destructive"
            >
              <Trash2 className="size-4" aria-hidden="true" />
              Delete
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>

        <div className="ml-auto flex items-center gap-2">
          <span className="hidden text-xxs tabular-nums text-muted-foreground md:inline">
            {totalItems} {totalItems === 1 ? 'card' : 'cards'}
            {edges.length > 0 ? ` · ${edges.length} ${edges.length === 1 ? 'link' : 'links'}` : ''}
            {groups.length > 0 ? ` · ${groups.length} ${groups.length === 1 ? 'group' : 'groups'}` : ''}
          </span>

          {selectedNodes.size > 0 && (
            <Button
              size="sm"
              variant="ghost"
              className="h-7 gap-1 px-2 text-xxs text-destructive hover:text-destructive"
              onClick={deleteSelection}
            >
              <Trash2 className="size-3.5" aria-hidden="true" />
              Remove ({selectedNodes.size})
            </Button>
          )}

          <Popover>
            <PopoverTrigger asChild>
              <Button variant="ghost" size="icon-sm" aria-label="Canvas shortcuts">
                <HelpCircle className="size-4 text-muted-foreground" aria-hidden="true" />
              </Button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-64 space-y-2 p-3 text-xs">
              <p className="font-medium text-foreground">Canvas shortcuts</p>
              <div className="space-y-1 text-xxs text-muted-foreground">
                <div className="flex justify-between"><span>Pan canvas</span><kbd className="rounded bg-surface-2 px-1.5 py-0.5 font-mono text-foreground">Space + Drag</kbd></div>
                <div className="flex justify-between"><span>Select / Pan tool</span><kbd className="rounded bg-surface-2 px-1.5 py-0.5 font-mono text-foreground">V / H</kbd></div>
                <div className="flex justify-between"><span>New sticky card</span><kbd className="rounded bg-surface-2 px-1.5 py-0.5 font-mono text-foreground">Double-click</kbd></div>
                <div className="flex justify-between"><span>Multi-select</span><kbd className="rounded bg-surface-2 px-1.5 py-0.5 font-mono text-foreground">Shift + Click</kbd></div>
                <div className="flex justify-between"><span>Delete selected</span><kbd className="rounded bg-surface-2 px-1.5 py-0.5 font-mono text-foreground">Del</kbd></div>
                <div className="flex justify-between"><span>Undo / Redo</span><kbd className="rounded bg-surface-2 px-1.5 py-0.5 font-mono text-foreground">Ctrl+Z / Y</kbd></div>
                <div className="flex justify-between"><span>Fit to view</span><kbd className="rounded bg-surface-2 px-1.5 py-0.5 font-mono text-foreground">0</kbd></div>
              </div>
            </PopoverContent>
          </Popover>

          <Popover open={pickerOpen} onOpenChange={setPickerOpen}>
            <PopoverTrigger asChild>
              <Button size="sm" variant="outline" className="h-8 gap-1.5">
                <Plus className="size-3.5" aria-hidden="true" />
                Add note
              </Button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-72 p-0">
              <Command>
                <CommandInput placeholder="Search notes to drop on board..." />
                <CommandList className="max-h-64">
                  <CommandEmpty>
                    {availableNotes.length === 0 ? 'Every note is on this canvas.' : 'No matching notes.'}
                  </CommandEmpty>
                  <CommandGroup>
                    {availableNotes.map((n) => (
                      <CommandItem
                        key={n.id}
                        value={`${n.title || 'Untitled'} ${n.tags?.map((t) => t.name).join(' ') ?? ''} ${n.id}`}
                        onSelect={() => addNoteToCanvas(n.id)}
                        className="flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-xs font-medium">{n.title || 'Untitled'}</div>
                          {n.tags?.length > 0 && (
                            <div className="truncate text-xxs text-muted-foreground">
                              {n.tags.slice(0, 3).map((t) => `#${t.name}`).join(' ')}
                            </div>
                          )}
                        </div>
                        <Plus className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                      </CommandItem>
                    ))}
                  </CommandGroup>
                </CommandList>
              </Command>
            </PopoverContent>
          </Popover>
        </div>
      </header>

      {/* Infinite Canvas Surface */}
      <div
        ref={containerRef}
        className="relative flex-1 touch-none overflow-hidden bg-background"
        style={{
          backgroundImage: 'radial-gradient(circle, hsl(var(--border-strong) / 0.42) 1px, transparent 1px)',
          backgroundSize: `${GRID * 2 * view.k}px ${GRID * 2 * view.k}px`,
          backgroundPosition: `${view.x}px ${view.y}px`,
          cursor: panRef.current.active ? 'grabbing' : isPanMode ? 'grab' : 'default',
        }}
        onPointerDown={onBgPointerDown}
        onPointerMove={onBgPointerMove}
        onPointerUp={onBgPointerUp}
        onPointerLeave={onBgPointerUp}
        onDoubleClick={onBgDoubleClick}
      >
        <div
          className="absolute left-0 top-0 origin-top-left"
          style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})` }}
        >
          {/* 1. Spatial Groups / Frames (rendered behind edges and cards) */}
          {groups.map((g) => {
            const key = groupNodeKey(g.id);
            const selected = selectedNodes.has(key);
            const tone = CANVAS_TONE[g.color ?? 'primary'];
            const rect: Rect = { x: g.x, y: g.y, w: g.w, h: g.h };
            return (
              <div
                key={g.id}
                onPointerDown={(e) => startNodeDrag(e, key, rect)}
                onPointerMove={moveNodeDrag}
                onPointerUp={endNodeDrag}
                style={{ left: g.x, top: g.y, width: g.w, height: g.h }}
                className={cn(
                  'group/frame absolute select-none rounded-2xl border-2 transition-shadow',
                  selected ? 'border-solid ring-2 ring-primary/40 shadow-md' : 'border-dashed',
                  tone.group,
                )}
              >
                {/* Group header badge + hover controls */}
                <div className="flex items-center justify-between gap-2 px-3 py-2">
                  {editingGroupId === g.id ? (
                    <input
                      autoFocus
                      value={g.label}
                      onPointerDown={(e) => e.stopPropagation()}
                      onChange={(e) => mutateActive((b) => patchGroup(b, g.id, { label: e.target.value }), false)}
                      onBlur={() => setEditingGroupId(null)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === 'Escape') setEditingGroupId(null);
                      }}
                      className="w-40 rounded-md border border-border bg-surface px-2 py-0.5 text-xs font-medium text-foreground outline-none focus:ring-1 focus:ring-primary"
                    />
                  ) : (
                    <button
                      type="button"
                      onDoubleClick={(e) => {
                        e.stopPropagation();
                        setEditingGroupId(g.id);
                      }}
                      className={cn(
                        'rounded-md border px-2 py-0.5 text-xs font-medium tracking-tight',
                        tone.groupBadge,
                      )}
                      title="Double-click to rename group"
                    >
                      {g.label || 'Group'}
                    </button>
                  )}

                  <div
                    onPointerDown={(e) => e.stopPropagation()}
                    className={cn(
                      'flex items-center gap-1 rounded-md border border-border bg-surface/90 px-1.5 py-0.5 shadow-sm transition-opacity',
                      selected ? 'opacity-100' : 'opacity-0 group-hover/frame:opacity-100',
                    )}
                  >
                    {CANVAS_COLORS.map((col) => (
                      <button
                        key={col}
                        type="button"
                        aria-label={`Set group color ${CANVAS_TONE[col].label}`}
                        onClick={() => mutateActive((b) => patchGroup(b, g.id, { color: col }))}
                        className={cn(
                          'size-2.5 rounded-full transition-transform hover:scale-125',
                          CANVAS_TONE[col].dot,
                          (g.color ?? 'primary') === col && 'ring-1 ring-foreground ring-offset-1 ring-offset-surface',
                        )}
                      />
                    ))}
                    <button
                      type="button"
                      aria-label="Remove group"
                      onClick={() => mutateActive((b) => removeGroup(b, g.id))}
                      className="ml-1 rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-destructive"
                    >
                      <X className="size-3" aria-hidden="true" />
                    </button>
                  </div>
                </div>

                {/* Group corner resize handle */}
                <div
                  role="button"
                  aria-label="Resize group"
                  onPointerDown={(e) => startResize(e, 'group', g.id, g.w, g.h)}
                  onPointerMove={moveResize}
                  onPointerUp={endResize}
                  className="absolute bottom-1 right-1 size-4 cursor-nwse-resize rounded-br-xl border-b-2 border-r-2 border-muted-foreground/40 opacity-0 transition-opacity hover:border-primary group-hover/frame:opacity-100 coarse:opacity-100"
                />
              </div>
            );
          })}

          {/* 2. Bezier Edges SVG layer */}
          <svg
            className="pointer-events-none absolute left-0 top-0 overflow-visible"
            width={1}
            height={1}
            aria-hidden="true"
          >
            <defs>
              {CANVAS_COLORS.map((col) => (
                <marker
                  key={col}
                  id={`cv-arrow-${col}`}
                  viewBox="0 0 10 10"
                  refX="8"
                  refY="5"
                  markerWidth="6"
                  markerHeight="6"
                  orient="auto-start-reverse"
                >
                  <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" fill={CANVAS_TONE[col].stroke} />
                </marker>
              ))}
              <marker
                id="cv-arrow-selected"
                viewBox="0 0 10 10"
                refX="8"
                refY="5"
                markerWidth="6"
                markerHeight="6"
                orient="auto-start-reverse"
              >
                <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" fill="hsl(var(--primary))" />
              </marker>
            </defs>

            {renderedEdges.map(({ edge, d, midX, midY }) => {
              const sel = edge.id === selectedEdgeId;
              const col = edge.color ?? 'default';
              const stroke = sel ? 'hsl(var(--primary))' : CANVAS_TONE[col].stroke;
              return (
                <g key={edge.id}>
                  <path
                    d={d}
                    fill="none"
                    stroke="transparent"
                    strokeWidth={18}
                    style={{ pointerEvents: 'stroke', cursor: 'pointer' }}
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      setSelectedNodes(new Set());
                      setSelectedEdgeId(edge.id);
                    }}
                  />
                  <path
                    d={d}
                    fill="none"
                    stroke={stroke}
                    strokeWidth={sel ? 2.5 : 1.75}
                    strokeDasharray={edge.style === 'dashed' ? '6 5' : undefined}
                    markerEnd={`url(#cv-arrow-${sel ? 'selected' : col})`}
                    vectorEffect="non-scaling-stroke"
                    style={{ pointerEvents: 'none' }}
                  />
                  {edge.label && !sel && (
                    <g transform={`translate(${midX}, ${midY})`}>
                      <rect
                        x={-(edge.label.length * 3.4 + 10)}
                        y={-11}
                        width={edge.label.length * 6.8 + 20}
                        height={22}
                        rx={11}
                        fill="hsl(var(--surface))"
                        stroke={stroke}
                        strokeWidth={1}
                      />
                      <text
                        textAnchor="middle"
                        dominantBaseline="central"
                        fontSize={11}
                        fill="hsl(var(--foreground))"
                        style={{ pointerEvents: 'none' }}
                      >
                        {edge.label}
                      </text>
                    </g>
                  )}
                </g>
              );
            })}

            {/* Live Bezier wire while connecting */}
            {connecting && nodeRects.get(connecting.fromKey) && (() => {
              const fromRect = nodeRects.get(connecting.fromKey)!;
              const start = portPoint(fromRect, connecting.fromSide);
              const opposite: PortSide =
                connecting.fromSide === 'left'
                  ? 'right'
                  : connecting.fromSide === 'right'
                    ? 'left'
                    : connecting.fromSide === 'top'
                      ? 'bottom'
                      : 'top';
              const { d } = bezierEdgePath(start, connecting.fromSide, { x: connecting.x, y: connecting.y }, opposite);
              return (
                <path
                  d={d}
                  fill="none"
                  stroke="hsl(var(--primary))"
                  strokeWidth={2}
                  strokeDasharray="6 4"
                  markerEnd="url(#cv-arrow-selected)"
                  vectorEffect="non-scaling-stroke"
                />
              );
            })()}
          </svg>

          {/* 3. Rich Resizable Note Cards */}
          {cards.map((c) => {
            const note = noteById.get(c.noteId)!;
            const key = noteNodeKey(c.noteId);
            const selected = selectedNodes.has(key);
            const isTarget = connecting?.hoverKey === key;
            const w = c.w ?? DEFAULT_NOTE_W;
            const h = c.h ?? DEFAULT_NOTE_H;
            const tone = CANVAS_TONE[c.color ?? 'default'];
            const excerpt = plainExcerpt(note.markdownContent || note.content, 240);

            return (
              <div
                key={c.noteId}
                data-node-key={key}
                data-card-note-id={c.noteId}
                onPointerDown={(e) => startNodeDrag(e, key)}
                onPointerMove={moveNodeDrag}
                onPointerUp={endNodeDrag}
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  onOpenNote(c.noteId);
                }}
                style={{ left: c.x, top: c.y, width: w, height: h }}
                className={cn(
                  'group/card absolute flex cursor-grab select-none flex-col overflow-visible rounded-xl border shadow-sm transition-shadow active:cursor-grabbing',
                  tone.card,
                  selected
                    ? 'ring-2 ring-primary shadow-md'
                    : 'hover:border-border-strong hover:shadow-md',
                  isTarget && 'ring-2 ring-info shadow-lg',
                )}
              >
                {/* Top accent bar */}
                <div className={cn('h-1 w-full shrink-0 rounded-t-[11px]', tone.accentBar)} />

                {/* Card inner content */}
                <div className="flex min-h-0 flex-1 flex-col p-2.5">
                  <div className="flex items-start gap-1.5">
                    <FileText className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                    <span className="line-clamp-2 flex-1 text-xs font-semibold leading-snug text-foreground">
                      {note.title || 'Untitled'}
                    </span>

                    <div
                      onPointerDown={(e) => e.stopPropagation()}
                      className={cn(
                        '-mr-1 -mt-0.5 flex shrink-0 items-center gap-0.5 transition-opacity',
                        selected ? 'opacity-100' : 'opacity-0 group-hover/card:opacity-100',
                      )}
                    >
                      <button
                        type="button"
                        aria-label="Open note"
                        title="Open note"
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenNote(c.noteId);
                        }}
                        className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                      >
                        <ExternalLink className="size-3.5" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        aria-label="Remove from canvas"
                        title="Remove from canvas"
                        onClick={(e) => {
                          e.stopPropagation();
                          mutateActive((b) => removeCard(b, c.noteId));
                        }}
                        className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-destructive"
                      >
                        <X className="size-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </div>

                  {excerpt && (
                    <p className="mt-1.5 min-h-0 flex-1 overflow-hidden text-xxs leading-relaxed text-muted-foreground">
                      {excerpt}
                    </p>
                  )}

                  {/* Footer: tags + updated + hover color dots */}
                  <div className="mt-auto flex items-center justify-between gap-2 pt-1.5">
                    <div className="flex min-w-0 flex-1 items-center gap-1 overflow-hidden">
                      {note.tags?.slice(0, 2).map((t) => (
                        <span
                          key={t.id}
                          className="truncate rounded-md bg-surface-2 px-1.5 py-0.5 text-xxs text-muted-foreground"
                        >
                          #{t.name}
                        </span>
                      ))}
                      {(!note.tags || note.tags.length === 0) && (
                        <span className="text-xxs text-muted-foreground">{relativeTime(note.updatedAt)}</span>
                      )}
                    </div>

                    <div
                      onPointerDown={(e) => e.stopPropagation()}
                      className={cn(
                        'flex shrink-0 items-center gap-1 transition-opacity',
                        selected ? 'opacity-100' : 'opacity-0 group-hover/card:opacity-100',
                      )}
                    >
                      {CANVAS_COLORS.map((col) => (
                        <button
                          key={col}
                          type="button"
                          aria-label={`Color ${CANVAS_TONE[col].label}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            mutateActive((b) => patchCard(b, c.noteId, { color: col }));
                          }}
                          className={cn(
                            'size-2.5 rounded-full transition-transform hover:scale-125',
                            CANVAS_TONE[col].dot,
                            (c.color ?? 'default') === col && 'ring-1 ring-foreground ring-offset-1 ring-offset-surface',
                          )}
                        />
                      ))}
                    </div>
                  </div>
                </div>

                {/* 4-Side Connection Ports */}
                {PORT_SIDES.map((side) => (
                  <span
                    key={side}
                    role="button"
                    aria-label={`Drag from ${side} to connect`}
                    onPointerDown={(e) => onPortPointerDown(e, key, side)}
                    onPointerMove={onPortPointerMove}
                    onPointerUp={onPortPointerUp}
                    className={cn(
                      'absolute size-3 cursor-crosshair rounded-full border-2 border-surface bg-primary opacity-0 transition-all hover:scale-125 group-hover/card:opacity-100',
                      connecting && 'opacity-70',
                      side === 'top' && '-top-1.5 left-1/2 -translate-x-1/2',
                      side === 'right' && '-right-1.5 top-1/2 -translate-y-1/2',
                      side === 'bottom' && '-bottom-1.5 left-1/2 -translate-x-1/2',
                      side === 'left' && '-left-1.5 top-1/2 -translate-y-1/2',
                    )}
                  />
                ))}

                {/* Corner Resize Handle */}
                <div
                  role="button"
                  aria-label="Resize note card"
                  onPointerDown={(e) => startResize(e, 'note', c.noteId, w, h)}
                  onPointerMove={moveResize}
                  onPointerUp={endResize}
                  className="absolute bottom-1 right-1 size-3.5 cursor-nwse-resize rounded-br border-b-2 border-r-2 border-muted-foreground/40 opacity-0 transition-opacity hover:border-primary group-hover/card:opacity-100 coarse:opacity-100"
                />
              </div>
            );
          })}

          {/* 4. Freeform Text / Sticky Cards */}
          {textCards.map((t) => {
            const key = textNodeKey(t.id);
            const selected = selectedNodes.has(key);
            const isTarget = connecting?.hoverKey === key;
            const tone = CANVAS_TONE[t.color ?? 'warning'];
            return (
              <div
                key={t.id}
                data-node-key={key}
                onPointerDown={(e) => startNodeDrag(e, key)}
                onPointerMove={moveNodeDrag}
                onPointerUp={endNodeDrag}
                style={{ left: t.x, top: t.y, width: t.w, height: t.h }}
                className={cn(
                  'group/card absolute flex cursor-grab select-none flex-col overflow-visible rounded-xl border shadow-sm transition-shadow active:cursor-grabbing',
                  tone.card,
                  selected
                    ? 'ring-2 ring-primary shadow-md'
                    : 'hover:border-border-strong hover:shadow-md',
                  isTarget && 'ring-2 ring-info shadow-lg',
                )}
              >
                {/* Sticky drag header */}
                <div className="flex items-center gap-1.5 border-b border-border/50 px-2.5 py-1.5">
                  <StickyNote className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                  <input
                    value={t.title ?? ''}
                    placeholder="Note card"
                    onPointerDown={(e) => e.stopPropagation()}
                    onChange={(e) => mutateActive((b) => patchTextCard(b, t.id, { title: e.target.value }), false)}
                    className="min-w-0 flex-1 bg-transparent text-xs font-medium text-foreground placeholder:text-muted-foreground/60 focus:outline-none"
                  />
                  <div
                    onPointerDown={(e) => e.stopPropagation()}
                    className={cn(
                      'flex shrink-0 items-center gap-1 transition-opacity',
                      selected ? 'opacity-100' : 'opacity-0 group-hover/card:opacity-100',
                    )}
                  >
                    {CANVAS_COLORS.map((col) => (
                      <button
                        key={col}
                        type="button"
                        aria-label={`Set card color ${CANVAS_TONE[col].label}`}
                        onClick={() => mutateActive((b) => patchTextCard(b, t.id, { color: col }))}
                        className={cn(
                          'size-2.5 rounded-full transition-transform hover:scale-125',
                          CANVAS_TONE[col].dot,
                          (t.color ?? 'warning') === col && 'ring-1 ring-foreground ring-offset-1 ring-offset-surface',
                        )}
                      />
                    ))}
                    <button
                      type="button"
                      aria-label="Delete text card"
                      onClick={() => mutateActive((b) => removeTextCard(b, t.id))}
                      className="ml-0.5 rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-destructive"
                    >
                      <X className="size-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>

                {/* Inline editable body */}
                <textarea
                  autoFocus={focusedTextId === t.id}
                  value={t.text}
                  placeholder="Write an idea, annotation, or checklist..."
                  onPointerDown={(e) => e.stopPropagation()}
                  onFocus={() => setSelectedNodes(new Set([key]))}
                  onChange={(e) => mutateActive((b) => patchTextCard(b, t.id, { text: e.target.value }), false)}
                  className="min-h-0 flex-1 resize-none bg-transparent p-2.5 text-xs leading-relaxed text-foreground placeholder:text-muted-foreground/60 focus:outline-none"
                />

                {/* 4-Side Connection Ports */}
                {PORT_SIDES.map((side) => (
                  <span
                    key={side}
                    role="button"
                    aria-label={`Drag from ${side} to connect`}
                    onPointerDown={(e) => onPortPointerDown(e, key, side)}
                    onPointerMove={onPortPointerMove}
                    onPointerUp={onPortPointerUp}
                    className={cn(
                      'absolute size-3 cursor-crosshair rounded-full border-2 border-surface bg-primary opacity-0 transition-all hover:scale-125 group-hover/card:opacity-100',
                      connecting && 'opacity-70',
                      side === 'top' && '-top-1.5 left-1/2 -translate-x-1/2',
                      side === 'right' && '-right-1.5 top-1/2 -translate-y-1/2',
                      side === 'bottom' && '-bottom-1.5 left-1/2 -translate-x-1/2',
                      side === 'left' && '-left-1.5 top-1/2 -translate-y-1/2',
                    )}
                  />
                ))}

                {/* Corner Resize Handle */}
                <div
                  role="button"
                  aria-label="Resize text card"
                  onPointerDown={(e) => startResize(e, 'text', t.id, t.w, t.h)}
                  onPointerMove={moveResize}
                  onPointerUp={endResize}
                  className="absolute bottom-1 right-1 size-3.5 cursor-nwse-resize rounded-br border-b-2 border-r-2 border-muted-foreground/40 opacity-0 transition-opacity hover:border-primary group-hover/card:opacity-100 coarse:opacity-100"
                />
              </div>
            );
          })}

          {/* 5. Marquee Selection Box */}
          {marquee && (
            <div
              className="pointer-events-none absolute rounded border border-primary/60 bg-primary/10"
              style={{
                left: Math.min(marquee.x1, marquee.x2),
                top: Math.min(marquee.y1, marquee.y2),
                width: Math.abs(marquee.x2 - marquee.x1),
                height: Math.abs(marquee.y2 - marquee.y1),
              }}
            />
          )}
        </div>

        {/* Floating Edge Inspector at Midpoint (screen space) */}
        {selectedEdgeRender && (
          <div
            onPointerDown={(e) => e.stopPropagation()}
            style={{
              left: clamp(selectedEdgeRender.midX * view.k + view.x, 140, Math.max(140, viewport.w - 140)),
              top: clamp(selectedEdgeRender.midY * view.k + view.y, 48, Math.max(48, viewport.h - 96)),
            }}
            className="absolute z-20 flex -translate-x-1/2 -translate-y-1/2 items-center gap-1.5 rounded-xl border border-border bg-surface/95 px-2 py-1.5 shadow-lg backdrop-blur-md"
          >
            <Input
              value={selectedEdgeRender.edge.label ?? ''}
              onChange={(e) =>
                mutateActive((b) => patchAnyEdge(b, selectedEdgeRender.edge.id, { label: e.target.value }), false)
              }
              placeholder="Edge label…"
              className="h-6 w-28 border-border/70 bg-background px-2 text-xxs"
            />
            <button
              type="button"
              onClick={() =>
                mutateActive((b) =>
                  patchAnyEdge(b, selectedEdgeRender.edge.id, {
                    style: selectedEdgeRender.edge.style === 'dashed' ? 'solid' : 'dashed',
                  }),
                )
              }
              className="rounded-md border border-border px-1.5 py-0.5 text-xxs font-medium text-muted-foreground hover:bg-surface-2 hover:text-foreground"
              title="Toggle solid or dashed line"
            >
              {selectedEdgeRender.edge.style === 'dashed' ? 'Dashed' : 'Solid'}
            </button>
            <div className="flex items-center gap-1 px-0.5">
              {CANVAS_COLORS.map((col) => (
                <button
                  key={col}
                  type="button"
                  aria-label={`Edge color ${CANVAS_TONE[col].label}`}
                  onClick={() => mutateActive((b) => patchAnyEdge(b, selectedEdgeRender.edge.id, { color: col }))}
                  className={cn(
                    'size-2.5 rounded-full transition-transform hover:scale-125',
                    CANVAS_TONE[col].dot,
                    (selectedEdgeRender.edge.color ?? 'default') === col &&
                      'ring-1 ring-foreground ring-offset-1 ring-offset-surface',
                  )}
                />
              ))}
            </div>
            <button
              type="button"
              aria-label="Remove connection"
              onClick={() => {
                mutateActive((b) => removeAnyEdge(b, selectedEdgeRender.edge.id));
                setSelectedEdgeId(null);
              }}
              className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-destructive"
            >
              <Trash2 className="size-3.5" aria-hidden="true" />
            </button>
          </div>
        )}

        {/* Empty state */}
        {isEmpty && (
          <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center p-8">
            <div
              data-canvas-ui="true"
              onPointerDown={(e) => e.stopPropagation()}
              onDoubleClick={(e) => e.stopPropagation()}
              className="pointer-events-auto flex flex-col items-center"
            >
              <EmptyState
                icon={<Frame className="size-5" />}
                title="Spatial canvas"
                description="Drop notes, double-click anywhere for a sticky card, organize with groups, and drag from any edge port to connect ideas."
              />
              <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="primary"
                  className="gap-1.5"
                  onClick={(e) => {
                    e.stopPropagation();
                    setPickerOpen(true);
                  }}
                >
                  <Plus className="size-3.5" aria-hidden="true" />
                  Add note
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="gap-1.5"
                  onClick={(e) => {
                    e.stopPropagation();
                    addTextCardCenter();
                  }}
                >
                  <StickyNote className="size-3.5" aria-hidden="true" />
                  New sticky card
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="gap-1.5"
                  onClick={(e) => {
                    e.stopPropagation();
                    addGroupCenter();
                  }}
                >
                  <SquareDashed className="size-3.5" aria-hidden="true" />
                  Add group
                </Button>
              </div>
            </div>
          </div>
        )}

        {/* Bottom-left Collapsible Interactive Minimap */}
        <div
          data-canvas-ui="true"
          onPointerDown={(e) => e.stopPropagation()}
          className="absolute bottom-4 left-4 z-10 flex flex-col items-start gap-1.5"
        >
          {minimapOpen && !isEmpty ? (
            <div className="overflow-hidden rounded-xl border border-border bg-surface/90 p-1.5 shadow-lg backdrop-blur-md">
              <div className="mb-1 flex items-center justify-between px-1">
                <span className="text-xxs font-medium text-muted-foreground">Overview</span>
                <button
                  type="button"
                  aria-label="Hide minimap"
                  onClick={() => setMinimapOpen(false)}
                  className="rounded p-0.5 text-muted-foreground hover:bg-surface-2 hover:text-foreground"
                >
                  <X className="size-3" aria-hidden="true" />
                </button>
              </div>
              <svg
                width={172}
                height={108}
                viewBox={`${minimapGeometry.minX} ${minimapGeometry.minY} ${minimapGeometry.width} ${minimapGeometry.height}`}
                className="block cursor-pointer rounded-lg bg-background/80"
                onPointerDown={(e) => {
                  e.stopPropagation();
                  e.currentTarget.setPointerCapture(e.pointerId);
                  jumpFromMinimap(e);
                }}
                onPointerMove={(e) => {
                  if (e.buttons !== 1) return;
                  e.stopPropagation();
                  jumpFromMinimap(e);
                }}
              >
                {minimapGeometry.items.map((item, idx) => (
                  <rect
                    key={idx}
                    x={item.rect.x}
                    y={item.rect.y}
                    width={item.rect.w}
                    height={item.rect.h}
                    rx={item.kind === 'group' ? 18 : 10}
                    fill={CANVAS_TONE[item.color].stroke}
                    fillOpacity={item.kind === 'group' ? 0.14 : 0.45}
                    stroke={CANVAS_TONE[item.color].stroke}
                    strokeWidth={item.kind === 'group' ? 6 : 3}
                  />
                ))}
                <rect
                  x={minimapGeometry.vpWorld.x}
                  y={minimapGeometry.vpWorld.y}
                  width={minimapGeometry.vpWorld.w}
                  height={minimapGeometry.vpWorld.h}
                  fill="hsl(var(--primary))"
                  fillOpacity={0.08}
                  stroke="hsl(var(--primary))"
                  strokeWidth={8}
                  rx={12}
                />
              </svg>
            </div>
          ) : (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  size="icon-sm"
                  variant="outline"
                  onClick={() => setMinimapOpen((v) => !v)}
                  className="h-9 w-9 rounded-xl bg-surface/90 shadow-md backdrop-blur-md"
                  aria-label="Toggle minimap"
                >
                  <MapIcon className="size-4" aria-hidden="true" />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="right">Overview minimap</TooltipContent>
            </Tooltip>
          )}
        </div>

        {/* Bottom-center Floating Tool Dock */}
        <div
          onPointerDown={(e) => e.stopPropagation()}
          className="absolute bottom-4 left-1/2 z-10 flex -translate-x-1/2 items-center gap-1 rounded-xl border border-border bg-surface/95 p-1 shadow-lg backdrop-blur-md"
        >
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                size="icon-sm"
                variant={!isPanMode ? 'secondary' : 'ghost'}
                onClick={() => setTool('select')}
                aria-label="Select tool"
              >
                <MousePointer2 className="size-4" aria-hidden="true" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Select & Marquee (V)</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                size="icon-sm"
                variant={isPanMode ? 'secondary' : 'ghost'}
                onClick={() => setTool('pan')}
                aria-label="Pan tool"
              >
                <Hand className="size-4" aria-hidden="true" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Pan canvas (H or hold Space)</TooltipContent>
          </Tooltip>

          <Separator orientation="vertical" className="mx-0.5 h-5" />

          <Tooltip>
            <TooltipTrigger asChild>
              <Button size="sm" variant="ghost" className="h-8 gap-1.5 px-2.5 text-xs" onClick={() => setPickerOpen(true)}>
                <FileText className="size-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">Note</span>
              </Button>
            </TooltipTrigger>
            <TooltipContent>Add existing note to canvas</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button size="sm" variant="ghost" className="h-8 gap-1.5 px-2.5 text-xs" onClick={addTextCardCenter}>
                <StickyNote className="size-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">Card</span>
              </Button>
            </TooltipTrigger>
            <TooltipContent>Add sticky text card (or double-click canvas)</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button size="sm" variant="ghost" className="h-8 gap-1.5 px-2.5 text-xs" onClick={addGroupCenter}>
                <SquareDashed className="size-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">Group</span>
              </Button>
            </TooltipTrigger>
            <TooltipContent>
              {selectedNodes.size > 0 ? 'Wrap selected cards in a group' : 'Add a spatial group frame'}
            </TooltipContent>
          </Tooltip>

          <Separator orientation="vertical" className="mx-0.5 h-5" />

          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                size="icon-sm"
                variant={snapEnabled ? 'secondary' : 'ghost'}
                onClick={() => setSnapEnabled((s) => !s)}
                aria-label="Toggle grid snap"
              >
                <Magnet className="size-4" aria-hidden="true" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>{snapEnabled ? 'Grid snap: On' : 'Grid snap: Off'}</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                size="icon-sm"
                variant="ghost"
                disabled={totalItems < 2}
                onClick={() => mutateActive((b) => tidyBoardLayout(b, selectedNodes))}
                aria-label="Tidy layout"
              >
                <LayoutGrid className="size-4" aria-hidden="true" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>{selectedNodes.size > 1 ? 'Tidy selected cards' : 'Auto-arrange all cards'}</TooltipContent>
          </Tooltip>

          <Separator orientation="vertical" className="mx-0.5 h-5" />

          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                size="icon-sm"
                variant="ghost"
                disabled={history.past.length === 0}
                onClick={undo}
                aria-label="Undo"
              >
                <Undo2 className="size-4" aria-hidden="true" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Undo (Ctrl+Z)</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                size="icon-sm"
                variant="ghost"
                disabled={history.future.length === 0}
                onClick={redo}
                aria-label="Redo"
              >
                <Redo2 className="size-4" aria-hidden="true" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Redo (Ctrl+Shift+Z)</TooltipContent>
          </Tooltip>
        </div>

        {/* Bottom-right Zoom Pill */}
        <div
          onPointerDown={(e) => e.stopPropagation()}
          className="absolute bottom-4 right-4 z-10 flex items-center overflow-hidden rounded-xl border border-border bg-surface/95 p-0.5 shadow-lg backdrop-blur-md"
        >
          <Tooltip>
            <TooltipTrigger asChild>
              <Button variant="ghost" size="icon-sm" onClick={() => zoomBy(1 / 1.25)} aria-label="Zoom out">
                <Minus className="size-3.5" aria-hidden="true" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Zoom out</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                onClick={resetZoom}
                className="min-w-[3.1rem] px-1 text-center text-xxs font-medium tabular-nums text-muted-foreground hover:text-foreground"
                aria-label="Reset zoom to 100%"
              >
                {Math.round(view.k * 100)}%
              </button>
            </TooltipTrigger>
            <TooltipContent>Reset to 100%</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button variant="ghost" size="icon-sm" onClick={() => zoomBy(1.25)} aria-label="Zoom in">
                <Plus className="size-3.5" aria-hidden="true" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Zoom in</TooltipContent>
          </Tooltip>
          <Separator orientation="vertical" className="mx-0.5 h-5" />
          <Tooltip>
            <TooltipTrigger asChild>
              <Button variant="ghost" size="icon-sm" onClick={fitView} aria-label="Fit canvas to view">
                <Maximize2 className="size-3.5" aria-hidden="true" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Fit to view (0)</TooltipContent>
          </Tooltip>
        </div>
      </div>

      {/* Rename dialog */}
      <Dialog open={renameOpen} onOpenChange={setRenameOpen}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Rename canvas</DialogTitle>
          </DialogHeader>
          <Input
            value={renameValue}
            onChange={(e) => setRenameValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commitRename();
            }}
            placeholder="Canvas name"
            autoFocus
          />
          <DialogFooter>
            <Button variant="outline" onClick={() => setRenameOpen(false)}>
              Cancel
            </Button>
            <Button onClick={commitRename}>Save</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete confirmation */}
      <AlertDialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete "{board.name}"?</AlertDialogTitle>
            <AlertDialogDescription>
              This removes the canvas and its layout. Your notes are not affected. This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={confirmDelete}>Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
