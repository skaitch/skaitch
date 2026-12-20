import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import type { ItemsMap } from '@skaitch/core/types/ifc';
import { advanceOpening, type OpeningRig } from './openingMotion';

type Props = {
  rigs: Map<string, OpeningRig>;
  items: ItemsMap;
  fr: boolean;
  walking: boolean;
  view: { camera: THREE.Camera; scene: THREE.Scene; renderer: THREE.WebGLRenderer };
  select: (ids: string[]) => void;
  frontDistance: (point: THREE.Vector2) => Promise<number>;
};

export default function OpeningControls({rigs,items,fr,view,select,frontDistance,walking}: Props) {
  const [pinned, setId] = useState('');
  const [nearby, setNearby] = useState('');
  const id = pinned || (walking ? nearby : '');
  const marker = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!walking || pinned || !rigs.size) return;
    const findNearby = () => {
      const point = new THREE.Vector3();
      const direction = view.camera.getWorldDirection(new THREE.Vector3());
      let best = Infinity, key = '';
      for (const [candidate, rig] of rigs) {
        // Aim at the closest point of the opening, even beside a wide sash.
        const item = items[candidate];
        if (item?.type !== 'Window' && item?.type !== 'Door') continue;
        const {width,height} = item.geom;
        rig.group.worldToLocal(point.copy(view.camera.position));
        point.set(THREE.MathUtils.clamp(point.x,-width/2,width/2),
          THREE.MathUtils.clamp(point.y,-height/2,height/2),0);
        rig.group.localToWorld(point).sub(view.camera.position);
        const distance = point.length();
        const facing = direction.dot(point.normalize());
        if (distance > 4 || facing < .45) continue;
        const score = distance * (2-facing);
        if (score < best) { best = score; key = candidate; }
      }
      setNearby(key);
    };
    findNearby();
    const timer = window.setInterval(findNearby,150);
    return () => window.clearInterval(timer);
  },[walking,pinned,view,rigs,items]);

  useEffect(() => {
    if (!id) return;
    const point = new THREE.Vector3();
    let handle: number;
    const draw = () => {
      const el = marker.current;
      const target = rigs.get(id);
      if (!el || !target) return;
      target.group.getWorldPosition(point).project(view.camera);
      el.hidden = Math.abs(point.z)>1 || Math.abs(point.x)>1 || Math.abs(point.y)>1;
      el.style.left = (point.x+1)*50+'%';
      el.style.top = (1-point.y)*50+'%';
      handle = requestAnimationFrame(draw);
    };
    draw();
    return () => cancelAnimationFrame(handle);
  },[id,view,rigs]);
  const [,refresh] = useState(0);
  const moving = useRef(new Set<string>());
  const frame = useRef<number | null>(null);
  useEffect(() => () => {
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    frame.current = null;
    for (const key of moving.current) {
      const current = rigs.get(key);
      if (current) advanceOpening(current,1);
    }
    moving.current.clear();
  }, []);

  useEffect(() => {
    const canvas = view.renderer.domElement;
    const host = canvas.closest('.canvas3d')?.parentElement;
    if (!host) return;
    let down: [number,number] | undefined;
    let stale = false;
    const start = (e: PointerEvent) => {
      const target = e.target as HTMLElement;
      down = e.button === 0 && (target === canvas || target.dataset.walkMode === 'walk')
        ? [e.clientX,e.clientY] : undefined;
    };
    const click = async (e: MouseEvent) => {
      if (!down || Math.hypot(e.clientX-down[0], e.clientY-down[1]) > 5) return;
      down = undefined;
      const group = view.scene.getObjectByName('manual-items');
      if (!group || !rigs.size) return;
      const rect = canvas.getBoundingClientRect();
      const ray = new THREE.Raycaster();
      const point = new THREE.Vector2(
        2*(e.clientX-rect.left)/rect.width-1, 1-2*(e.clientY-rect.top)/rect.height
      );
      ray.setFromCamera(point,view.camera);
      const hit = ray.intersectObject(group,true).find(h => h.object.visible && h.object instanceof THREE.Mesh);
      const key = hit?.object.userData.openingId;
      if (!hit || !key || !rigs.has(key)) {
        setId('');
        return;
      }
      e.stopPropagation();
      if (await frontDistance(point) < hit.distance-.02 || stale) return;
      setId(key);
      if (e.target === canvas) select([key]);
    };
    host.addEventListener('pointerdown',start,true);
    host.addEventListener('click',click,true);
    return () => {
      stale = true;
      host.removeEventListener('pointerdown',start,true);
      host.removeEventListener('click',click,true);
    };
  },[view,rigs,select,frontDistance]);

  const rig = rigs.get(id);
  function toggle(field: 'open' | 'raised') {
    if (!rig || (field === 'open' ? rig.fixed : !rig.hasBlind)) return;
    rig.state[field] = !rig.state[field];
    refresh(n=>n+1);
    moving.current.add(id);
    if (frame.current !== null) return;
    let last = performance.now();
    const tick = (now: number) => {
      for (const key of moving.current) {
        const current = rigs.get(key);
        if (!current || !advanceOpening(current,(now-last)/1000)) moving.current.delete(key);
      }
      last = now;
      frame.current = moving.current.size ? requestAnimationFrame(tick) : null;
    };
    frame.current = requestAnimationFrame(tick);
  }

  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (!rigs.size || event.altKey || event.ctrlKey || event.metaKey ||
          (event.target as HTMLElement)?.closest?.('input,textarea,select,[contenteditable=true],[role=dialog]')) return;
      const code = event.code;
      const cycle = code === 'PageDown' || code === 'PageUp';
      if (!cycle && !(code === 'KeyE' && rig) && !(code === 'KeyV' && rig?.hasBlind) &&
          !(code === 'Home' && pinned)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.repeat) return;
      if (cycle) {
        const ids = [...rigs.keys()];
        const index = ids.indexOf(id);
        const next = code === 'PageDown' ? index+1 : index<0 ? ids.length-1 : index-1;
        setId(ids[(next+ids.length)%ids.length]);
      } else if (code === 'Home') setId('');
      else toggle(code === 'KeyE' ? 'open' : 'raised');
    };
    window.addEventListener('keydown',key,true);
    return () => window.removeEventListener('keydown',key,true);
  });

  const style = {background:'var(--bg)',color:'var(--accent)',border:'1px solid var(--border)',borderRadius:5,padding:'6px 9px',cursor:'pointer',fontSize:12};
  if (!rigs.size) return null;
  return <>
    {rig && <div ref={marker} aria-hidden style={{position:'absolute',pointerEvents:'none',zIndex:22,
      transform:'translate(-50%,-50%)',border:'2px solid white',boxShadow:'0 1px 5px #0008',
      background:'var(--accent)',color:'white',padding:'2px 6px',borderRadius:10,fontSize:12}}>
      {[...rigs.keys()].indexOf(id)+1}
    </div>}
    <div style={{position:'absolute',top:58,right:12,zIndex:23,display:'grid',gap:6,padding:7,
    borderRadius:8,background:'var(--panel)',boxShadow:'var(--shadow-md)',fontSize:12}}>
    <span style={{color:'var(--ink-3)',fontSize:11}}>
      {fr?'Page ↑ ↓ · Changer de cible':'PgUp / PgDn · Cycle targets'}
    </span>
    {pinned && <button type="button" style={style} onClick={()=>setId('')}>
      {fr ? (walking?'Début · Cible auto':'Début · Désélectionner') : (walking?'Home · Auto target':'Home · Clear target')}
    </button>}
    <select aria-label={fr?'Ouvrants':'Openings'} style={{...style,maxWidth:215}} value={rig?id:''} onChange={e=>{ setId(e.target.value); e.currentTarget.blur(); }}>
      <option value="">{fr?'Portes et fenêtres':'Doors and windows'}</option>
      {[...rigs.keys()].map((key,i)=><option key={key} value={key}>{i+1} · {items[key]?.Name || items[key]?.name || key}</option>)}
    </select>
    {rig && <>
      {rig.fixed ? <span>{fr?'Vitrage fixe':'Fixed glazing'}</span> :
        <button type="button" style={style} onClick={()=>toggle('open')}>
          E · {fr ? (rig.state.open?'Fermer':'Ouvrir') + (rig.hasBlind?' la fenêtre':' la porte')
            : (rig.state.open?'Close':'Open') + (rig.hasBlind?' window':' door')}
        </button>}
      {rig.hasBlind && <button type="button" style={style} onClick={()=>toggle('raised')}>
        V · {fr ? (rig.state.raised?'Fermer le volet':'Ouvrir le volet') : (rig.state.raised?'Lower shutter':'Raise shutter')}
      </button>}
    </>}
  </div></>;
}
