import { bbox } from '@skaitch/core/data/query';
import type { ItemsMap } from '@skaitch/core/types/ifc';
import { overlaps, padded, shapes, type Area } from './attention';
import { captureCanvas } from './viewport';

// A model edit replaces the items map but can keep the same reference plan.
const images = new WeakMap<object, Map<string, string>>();
export async function readAreas(
  areas: Area[],
  items: ItemsMap,
  storey: string,
  args: Record<string, unknown>,
) {
  const detail = args.detail ?? 'summary';
  if (args.number === undefined && detail === 'summary') return { storey_id: storey, areas };
  const area = areas.find((a) => a.number === args.number);
  if (!area) return { error: 'Choose a current area number.' };
  const info = { storey_id: storey, area };
  if (detail === 'summary') return info;
  if (detail === 'elements') {
    const ids = new Set(
      shapes(items, storey)
        .filter((p) => p.kind !== 'text' && overlaps(area.points, p.points, p.kind === 'polygon'))
        .map((p) => p.id),
    );
    return {
      ...info,
      elements: [...ids].flatMap((id) =>
        id && items[id]
          ? [
              {
                id,
                type: items[id].type,
                name: items[id].name,
                geom: 'geom' in items[id] ? items[id].geom : undefined,
              },
            ]
          : [],
      ),
    };
  }
  if (detail !== 'model' && detail !== 'reference') return { error: 'Unknown detail' };
  const level = items[storey];
  const plan = level?.type === 'Storey' ? level.geom?.plan : undefined;
  if (detail === 'reference' && !plan?.url) return { error: 'No reference image on this storey.' };
  const owner = detail === 'reference' ? plan! : items;
  const bounds = bbox(padded(area.points));
  const { minX, minY, maxX, maxY } = bounds;
  const scale = 1024 / Math.max(maxX - minX, maxY - minY);
  const x = (value: number) => (value - minX) * scale,
    y = (value: number) => (maxY - value) * scale;
  const meta = {
    ...info,
    detail,
    origin_m: [minX, maxY],
    metres_per_pixel: 1 / scale,
    axes: 'right, down',
    width: Math.max(1, Math.min(1024, Math.ceil(x(maxX)))),
    height: Math.max(1, Math.min(1024, Math.ceil(y(minY)))),
  };
  const key = JSON.stringify([storey, detail, bounds]);
  const cache = images.get(owner) ?? new Map<string, string>();
  if (cache.has(key)) return { ...meta, image_url: cache.get(key) };
  const canvas = document.createElement('canvas');
  canvas.width = meta.width;
  canvas.height = meta.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable');
  if (detail === 'reference' && plan) {
    const image = new Image();
    image.crossOrigin = 'anonymous';
    image.src = plan.url;
    await image.decode();
    ctx.drawImage(
      image,
      x(plan.x),
      y(plan.y + plan.h * plan.scale),
      plan.w * plan.scale * scale,
      plan.h * plan.scale * scale,
    );
  } else {
    for (const p of shapes(items, storey)) {
      if (p.kind === 'text') {
        ctx.save();
        ctx.translate(x(p.at[0]), y(p.at[1]));
        ctx.rotate(-(p.angle || 0));
        ctx.fillStyle = p.color || '#222';
        ctx.font = '14px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(p.text, 0, 0);
        ctx.restore();
        continue;
      }
      ctx.beginPath();
      for (const path of [p.points, ...(p.kind === 'polygon' ? (p.holes ?? []) : [])]) {
        path.forEach(([u, v], i) => (i ? ctx.lineTo(x(u), y(v)) : ctx.moveTo(x(u), y(v))));
        if (p.kind === 'polygon') ctx.closePath();
      }
      if (p.kind === 'polygon' && p.fill && p.fill !== 'none') {
        ctx.fillStyle = p.fill;
        ctx.fill('evenodd');
      }
      if (p.pen) {
        ctx.lineWidth = Math.max(1, p.pen.weight * 4);
        ctx.strokeStyle = p.pen.color || '#222';
        ctx.stroke();
      }
    }
  }
  const image_url = captureCanvas(canvas);
  if (cache.size >= 8) cache.delete(cache.keys().next().value!);
  cache.set(key, image_url);
  images.set(owner, cache);
  return { ...meta, image_url };
}
