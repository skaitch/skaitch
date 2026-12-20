import { createContext, useContext, useState, useRef, useLayoutEffect } from 'react';
import { bbox, polyArea } from '@skaitch/core/data/query';
import type { Point } from '@skaitch/core/drawing/plan';
import type { ViewState2D } from '@skaitch/core/types/ifc';
import { addArea, rectangle, type Area } from '../lib/attention';

type State = {
  areas: Area[];
  mode?: 'rectangle' | 'polygon';
  hidden?: boolean;
  editing?: number;
  menu?: Point;
};
const empty: State = { areas: [] };
export function AttentionProvider({ children }: { children: React.ReactNode }) {
  const [state, set] = useState(empty);
  const start = useRef(() => {});
  return <Context.Provider value={{ state, set, start }}>{children}</Context.Provider>;
}
const Context = createContext<{
  state: State;
  set: React.Dispatch<React.SetStateAction<State>>;
  start: { current: () => void };
}>({
  state: empty,
  set: () => {},
  start: { current: () => {} },
});
export function useAttention() {
  return useContext(Context);
}

export function useAttentionControls(scope: string, enter: () => void) {
  const { state, set, start } = useAttention();
  start.current = () => {
    enter();
    set((s) => ({ areas: s.areas, mode: 'rectangle' }));
  };
  useLayoutEffect(() => {
    set(empty);
  }, [scope, set]);
  return {
    state,
    start: () => start.current(),
    clear: () => set(empty),
    toggle: () => set((s) => ({ ...s, hidden: !s.hidden })),
  };
}

const colors = ['#0369a1', '#b45309', '#7e22ce', '#047857', '#be123c'];
type Drag = { start: Point; original?: Area; vertex?: number; add: boolean };
export function AttentionOverlay({
  view,
  fr,
  bounds,
}: {
  view: ViewState2D;
  fr: boolean;
  bounds: () => Point[];
}) {
  const { state, set } = useAttention();
  const { areas, mode, hidden, editing, menu } = state;
  const [append, setAppend] = useState(false);
  const [draft, draw] = useState<Point[]>([]);
  const appendPolygon = useRef(false);
  const drag = useRef<Drag | null>(null);
  const [cursor, move] = useState<Point>();
  const svg = useRef<SVGSVGElement>(null);
  useLayoutEffect(() => {
    draw([]);
    if (!mode) setAppend(false);
    drag.current = null;
    move(undefined);
  }, [mode]);
  const world = (e: React.PointerEvent): Point => {
    const r = svg.current!.getBoundingClientRect();
    return [(e.clientX - r.left - view.ox) / view.scale, (view.oy - e.clientY + r.top) / view.scale];
  };
  const screen = ([x, y]: Point): Point => [view.ox + x * view.scale, view.oy - y * view.scale];
  function commit(points: Point[], add: boolean) {
    if (points.length < 3 || Math.abs(polyArea(points)) < 1e-6) return;
    const next = addArea(areas, points, mode !== 'polygon', add || append);
    set({ areas: next, editing: next[next.length - 1].number });
    draw([]);
    setAppend(false);
    drag.current = null;
  }
  function begin(e: React.PointerEvent, original?: Area, vertex?: number) {
    if (e.button !== 0) return;
    const start = world(e);
    if (mode === 'polygon') {
      if (!draft.length) appendPolygon.current = e.shiftKey;
      if (draft.length >= 3 && Math.hypot(start[0] - draft[0][0], start[1] - draft[0][1]) * view.scale < 10)
        commit(draft, appendPolygon.current || e.shiftKey);
      else if (e.detail < 2) draw([...draft, start]);
      return;
    }
    svg.current!.setPointerCapture(e.pointerId);
    drag.current = { start, original, vertex, add: e.shiftKey };
    if (original) set({ ...state, editing: original.number });
  }
  function update(e: React.PointerEvent) {
    const p = world(e),
      d = drag.current;
    if (mode === 'polygon') move(p);
    if (!d) return;
    const { original, vertex, start } = d;
    if (!original) {
      draw(rectangle(start, p));
      return;
    }
    const points = original.points.map(([x, y], i): Point => {
      if (vertex === undefined) return [x + p[0] - start[0], y + p[1] - start[1]];
      if (!original.rectangle) return i === vertex ? p : [x, y];
      const sameColumn = [0, 3].includes(i) === [0, 3].includes(vertex);
      const sameRow = Math.floor(i / 2) === Math.floor(vertex / 2);
      return [sameColumn ? p[0] : x, sameRow ? p[1] : y];
    });
    if (Math.abs(polyArea(points)) > 1e-6)
      set((s) => ({
        ...s,
        areas: s.areas.map((a) => (a.number === original.number ? { ...a, points } : a)),
      }));
  }
  const editingArea = areas.find((a) => a.number === editing);
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();
  const bar: React.CSSProperties = {
    position: 'absolute',
    top: 12,
    left: '50%',
    transform: 'translateX(-50%)',
    display: 'flex',
    flexWrap: 'wrap',
    justifyContent: 'center',
    width: 'max-content',
    maxWidth: 'calc(100% - 16px)',
    boxSizing: 'border-box',
    gap: 6,
    alignItems: 'center',
    padding: 7,
    borderRadius: 8,
    background: 'var(--panel)',
    boxShadow: '0 2px 12px #0003',
    pointerEvents: 'auto',
    fontSize: 12,
  };
  if (hidden || (!areas.length && !mode && !menu)) return null;
  return (
    <div
      className="editor-overlay"
      style={{ position: 'absolute', inset: 0, pointerEvents: 'none', zIndex: 12 }}
      onMouseDown={stop}
      onMouseUp={stop}
      onMouseMove={stop}
      onDoubleClick={stop}
      onTouchStart={stop}
      onTouchMove={stop}
      onTouchEnd={stop}
      onContextMenu={(e) => {
        stop(e);
        e.preventDefault();
      }}
    >
      <svg
        ref={svg}
        width="100%"
        height="100%"
        style={{
          touchAction: 'none',
          pointerEvents: mode ? 'auto' : 'none',
          cursor: mode ? 'crosshair' : undefined,
        }}
        onPointerDown={(e) => {
          if (mode) begin(e);
        }}
        onPointerMove={update}
        onPointerCancel={() => {
          drag.current = null;
          draw([]);
        }}
        onPointerUp={(e) => {
          const d = drag.current;
          drag.current = null;
          if (d && !d.original) {
            commit(rectangle(d.start, world(e)), d.add);
            draw([]);
          }
        }}
      >
        {areas.map((a) => {
          const pts = a.points.map(screen),
            { minX, minY } = bbox(pts),
            color = colors[(a.number - 1) % colors.length];
          return (
            <g
              key={a.number}
              style={{ pointerEvents: mode ? 'none' : 'auto', cursor: 'move' }}
              onPointerDown={(e) => begin(e, a)}
            >
              <title>{a.instruction || '#' + a.number}</title>
              <polygon
                points={pts.join(' ')}
                fill={color}
                fillOpacity={0.1}
                stroke={color}
                strokeWidth={2}
                strokeDasharray="6 4"
                style={{ pointerEvents: mode ? 'none' : 'stroke' }}
              />
              <rect x={minX} y={minY} width={26} height={21} rx={5} fill={color} />
              <text x={minX + 13} y={minY + 15} textAnchor="middle" fill="white" fontSize={13}>
                {a.number}
              </text>
              {editing === a.number &&
                pts.map(([x, y], i) => (
                  <circle
                    key={i}
                    cx={x}
                    cy={y}
                    r={5}
                    stroke={color}
                    fill="white"
                    style={{ cursor: 'crosshair' }}
                    onPointerDown={(e) => {
                      stop(e);
                      begin(e, a, i);
                    }}
                  />
                ))}
            </g>
          );
        })}
        {draft.length > 0 && (
          <polyline
            points={[...draft, ...(mode === 'polygon' && cursor ? [cursor] : [])].map(screen).join(' ')}
            stroke="#0284c7"
            strokeWidth={2}
            fill="#0284c719"
            strokeDasharray="5 3"
          />
        )}
      </svg>
      {menu ? (
        <div style={{ ...bar, left: menu[0], top: menu[1], transform: 'none' }}>
          <button className="btn" onClick={(e) => commit(bounds(), e.shiftKey)}>
            {fr ? 'Zone autour de la sélection' : 'Area around selection'}
          </button>
          <button className="btn" onClick={() => set({ ...state, menu: undefined })}>
            ×
          </button>
        </div>
      ) : mode ? (
        <div style={bar}>
          {(['rectangle', 'polygon'] as const).map((m) => (
            <button
              key={m}
              className={'btn ' + (mode === m ? 'primary' : '')}
              onClick={() => set({ ...state, mode: m })}
            >
              {m === 'rectangle' ? 'Rectangle' : fr ? 'Polygone' : 'Polygon'}
            </button>
          ))}
          {mode === 'polygon' && (
            <button
              className="btn"
              disabled={draft.length < 3}
              onClick={(e) => commit(draft, appendPolygon.current || e.shiftKey)}
            >
              {fr ? 'Fermer' : 'Close'}
            </button>
          )}
          {areas.length > 0 && (
            <button
              className={'btn ' + (append ? 'primary' : '')}
              aria-pressed={append}
              title={fr ? 'Maj pour ajouter' : 'Shift to add'}
              onClick={() => setAppend(!append)}
            >
              {fr ? '+ Ajouter' : '+ Add'}
            </button>
          )}
          <button className="btn" onClick={() => set({ areas })}>
            ×
          </button>
        </div>
      ) : (
        editingArea && (
          <div style={bar}>
            #{editing}
            <input
              style={{ minWidth: 0, flex: 1, fontSize: 16 }}
              placeholder={fr ? 'Consigne facultative' : 'Optional instruction'}
              value={editingArea.instruction}
              maxLength={1000}
              onKeyDown={(e) => {
                if (e.key === 'Enter') set({ areas });
                if (e.key === 'Escape') set(empty);
              }}
              onChange={(e) =>
                set({
                  ...state,
                  areas: areas.map((a) => (a === editingArea ? { ...a, instruction: e.target.value } : a)),
                })
              }
            />
            <button className="btn" onClick={() => set({ areas })}>
              OK
            </button>
            <button
              className="btn"
              aria-label={fr ? 'Supprimer la zone' : 'Remove area'}
              onClick={() => set({ areas: areas.filter((a) => a !== editingArea) })}
            >
              ×
            </button>
          </div>
        )
      )}
    </div>
  );
}
