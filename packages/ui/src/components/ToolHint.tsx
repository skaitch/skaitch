import type { ToolType } from '@skaitch/core/types/ifc';
import { makeT } from '@skaitch/core/data/i18n';

export default function ToolHint({ tool, lang, onSelect, drawing = false, refusal = null }: {
  tool: ToolType; lang: string; onSelect: () => void; drawing?: boolean; refusal?: 'short' | 'no-room' | 'taken' | null;
}) {
  if (tool === 'select') return null;
  const t = makeT(lang);
  const instruction = tool === 'Wall'
    ? drawing ? 'Click to finish the wall segment. Escape to stop.' : 'Click to start a wall.'
    : tool === 'Door' || tool === 'Window' ? 'Click a wall to place the opening.'
    : tool === 'VirtualElement' ? refusal === 'no-room' ? 'No room has a side here. Draw along the outline of a room.'
      : refusal === 'taken' ? 'There is already a wall or an open side here.'
      : 'Drag along the side of a room that has no wall.'
    : tool === 'alignPlan' ? drawing ? 'Click the matching point on the reference storey.' : 'Click a point on the background plan.'
    : 'Active tool';
  return <div className="tool-hint" onMouseDown={e => e.stopPropagation()}
    onMouseUp={e => e.stopPropagation()} onDoubleClick={e => e.stopPropagation()}
    onTouchStart={e => e.stopPropagation()} onTouchEnd={e => e.stopPropagation()}>
    <span><strong>{t(tool === 'VirtualElement' ? 'Open side' : tool)}</strong> · {t(instruction)}</span>
    <button className="btn" onClick={onSelect}>{t('select')} <kbd>V</kbd></button>
  </div>;
}
