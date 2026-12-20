import { useLayoutEffect, useRef, useState } from 'react';
import { Footprints } from 'lucide-react';
import * as THREE from 'three';
import type { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type CameraControls from 'camera-controls';
import type { ItemsMap } from '@skaitch/core/types/ifc';
import { walkObstacles, type PassageCheck } from './walkGeometry';

type View = {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls | CameraControls;
};

export default function WalkMode({ view, items, storeyId, fr, onWalking, passable }: {
  passable: PassageCheck; view: View; items: ItemsMap; storeyId: string; fr: boolean; onWalking: (walking: boolean) => void;
}) {
  const [mode, setMode] = useState<'idle' | 'place' | 'walk'>('idle');
  const [cursor, setCursor] = useState({x:0,y:0});
  const [invalid, setInvalid] = useState(false);
  const start = useRef(new THREE.Vector3());
  const keys = useRef(new Set<string>());
  const look = useRef({ yaw: 0, pitch: 0 });
  const active = mode !== 'idle';

  function begin() {
    setInvalid(false);
    setCursor({x:0,y:0});
    setMode('place');
  }

  useLayoutEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || (e.target as HTMLElement)?.closest?.('input,textarea,select,[contenteditable=true],[role=dialog]')) return;
      if (mode === 'idle' && e.code === 'KeyB') {
        if (!e.repeat) begin();
      } else if (mode === 'place' && e.key === 'Enter') {
        if (!e.repeat) place(cursor.x,cursor.y);
      } else if (mode === 'place' && ['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.code)) {
        const step = e.shiftKey ? .01 : .05;
        const dx = Number(e.code === 'ArrowRight') - Number(e.code === 'ArrowLeft');
        const dy = Number(e.code === 'ArrowUp') - Number(e.code === 'ArrowDown');
        setCursor(p => ({
          x: THREE.MathUtils.clamp(p.x + dx*step,-.98,.98),
          y: THREE.MathUtils.clamp(p.y + dy*step,-.98,.98),
        }));
        setInvalid(false);
      } else return;
      e.stopImmediatePropagation();
      e.preventDefault();
    };
    window.addEventListener('keydown',key,true);
    return () => window.removeEventListener('keydown',key,true);
  }, [mode,cursor,view,items,storeyId,passable]);

  useLayoutEffect(() => {
    if (!active) return;
    const held = keys.current;
    const clear = () => held.clear();
    const key = (e: KeyboardEvent) => {
      if (['ShiftLeft', 'ShiftRight', 'ControlLeft', 'ControlRight'].includes(e.code)) {
        if (e.type === 'keydown') held.add(e.code);
        else held.delete(e.code);
        return;
      }
      if (e.type === 'keyup') held.delete(e.code);
      if (e.ctrlKey && !['ArrowUp', 'ArrowDown', 'Escape'].includes(e.code)) return;
      if (e.metaKey || e.altKey || (e.target as HTMLElement)?.closest?.('input,textarea,select,[contenteditable=true]')) return;
      if (mode === 'place' && e.code !== 'Escape') return;
      if (!['Escape','KeyW','KeyA','KeyS','KeyD','ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(e.code)) return;
      e.stopImmediatePropagation();
      e.preventDefault();
      if (e.code === 'Escape') setMode('idle');
      else if (e.type === 'keydown') held.add(e.code);
    };
    window.addEventListener('keydown', key, true);
    window.addEventListener('keyup', key, true);
    window.addEventListener('blur', clear);
    return () => {
      clear();
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('keyup', key, true);
      window.removeEventListener('blur', clear);
    };
  }, [active,mode]);

  useLayoutEffect(() => {
    if (mode !== 'walk') return;
    const { controls, camera } = view;
    onWalking(true);
    const blocked = walkObstacles(items, storeyId, passable);
    const { fov, near } = camera;
    const original = camera.position.clone();
    const target = 'getTarget' in controls ? controls.getTarget(new THREE.Vector3()) : controls.target.clone();
    const enabled = controls.enabled;
    controls.enabled = false;
    camera.fov = 72;
    camera.near = 0.035;
    camera.updateProjectionMatrix();
    const pos = start.current.clone();
    const aim = new THREE.Vector3();
    function point(p: THREE.Vector3, t: THREE.Vector3) {
      if ('setLookAt' in controls) {
        void controls.setLookAt(p.x,p.y,p.z,t.x,t.y,t.z,false);
        controls.update(0);
      }
      else {
        camera.position.copy(p);
        controls.target.copy(t);
        controls.update();
      }
    }
    let frame = 0, last = performance.now();
    function tick(now: number) {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const down = (a: string, b: string) => Number(keys.current.has(a) || keys.current.has(b));
      const arrows = Number(keys.current.has('ArrowUp')) - Number(keys.current.has('ArrowDown'));
      const tilting = down('ControlLeft', 'ControlRight');
      if (tilting && arrows) {
        look.current.pitch = THREE.MathUtils.clamp(look.current.pitch + arrows * dt * Math.PI / 3, -1.35, 1.35);
      }
      const f = tilting
        ? Number(keys.current.has('KeyW')) - Number(keys.current.has('KeyS'))
        : down('KeyW','ArrowUp') - down('KeyS','ArrowDown');
      const lateral = down('KeyD','ArrowRight') - down('KeyA','ArrowLeft');
      const turning = down('ShiftLeft', 'ShiftRight');
      if (turning) look.current.yaw += lateral * dt * Math.PI / 2;
      const r = turning ? 0 : lateral;
      const { yaw, pitch } = look.current;
      const sin = Math.sin(yaw), cos = Math.cos(yaw);
      const step = 1.55 * dt / Math.max(1, Math.hypot(f,r));
      const x = pos.x + (sin*f + cos*r)*step;
      const z = pos.z + (-cos*f + sin*r)*step;
      if (f || r) {
        if (!blocked(x,pos.z)) pos.x = x;
        if (!blocked(pos.x,z)) pos.z = z;
      }
      aim.set(sin, Math.tan(pitch), -cos).multiplyScalar(3).add(pos);
      point(pos, aim);
      frame = requestAnimationFrame(tick);
    }
    tick(last);
    return () => {
      cancelAnimationFrame(frame);
      onWalking(false);
      camera.fov = fov;
      camera.near = near;
      camera.updateProjectionMatrix();
      controls.enabled = enabled;
      point(original, target);
    };
  }, [mode, view, items, storeyId, onWalking, passable]);

  function place(x: number, y: number) {
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(x,y), view.camera);
    const floor = items[storeyId];
    const elevation = floor?.type === 'Storey' ? floor.geom.elevation : 0;
    const p = ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0,1,0), -elevation), start.current);
    if (!p || walkObstacles(items, storeyId, passable)(p.x,p.z)) return setInvalid(true);
    p.y += 1.65;
    look.current = { yaw: Math.atan2(ray.ray.direction.x, -ray.ray.direction.z), pitch: 0 };
    setMode('walk');
  }

  return <>
    {active && <div data-walk-mode={mode} style={{position:'absolute',inset:0,zIndex:21,touchAction:'none',cursor:mode==='place'?'crosshair':'grab'}}
      onPointerDown={e => {
        if (e.button !== 0) return;
        if (mode === 'place') {
          const rect = e.currentTarget.getBoundingClientRect();
          place(2*(e.clientX-rect.left)/rect.width-1,1-2*(e.clientY-rect.top)/rect.height);
        }
        else e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={e => {
        if (mode !== 'walk') return;
        if (!e.ctrlKey && !e.shiftKey && !e.currentTarget.hasPointerCapture(e.pointerId)) return;
        const l = look.current;
        if (!e.ctrlKey || e.shiftKey) l.yaw += e.movementX * 0.004;
        l.pitch = THREE.MathUtils.clamp(l.pitch - e.movementY * 0.004,-1.35,1.35);
      }}>
      {mode === 'place' && <span aria-hidden style={{position:'absolute',pointerEvents:'none',
        left:(cursor.x+1)*50+'%',top:(1-cursor.y)*50+'%',transform:'translate(-50%,-50%)',
        color:invalid?'#ff6464':'white',textShadow:'0 0 3px black, 0 0 5px black',fontSize:30}}>⊕</span>}
    </div>}
    <div style={{position:'absolute',bottom:20,left:'50%',transform:'translateX(-50%)',zIndex:22,display:'flex',alignItems:'center',gap:10,background:'var(--panel)',color:'var(--ink)',padding:6,borderRadius:10,boxShadow:'var(--shadow-md)',fontSize:12,width:'max-content',maxWidth:'95%'}}>
      {mode === 'place' && <span>{invalid ? (fr?'Choisissez un point libre au sol':'Choose a clear spot on the floor') : (fr?'Flèches pour viser le sol · Entrée pour partir':'Arrows to aim at the floor · Enter to start')}</span>}
      {mode === 'walk' && <span>{fr?'ZQSD ou flèches · Maj + souris ou ← → pour pivoter · Ctrl + ↑ ↓ pour incliner la tête':'WASD or arrows · Shift + mouse or ← → to turn · Ctrl + ↑ ↓ to look up/down'}</span>}
      <button type="button" onClick={e => {e.currentTarget.blur(); active ? setMode('idle') : begin();}}
        style={{display:'flex',alignItems:'center',gap:6,border:0,borderRadius:6,padding:'8px 12px',background:'var(--accent)',color:'white',cursor:'pointer',whiteSpace:'nowrap'}}>
        <Footprints size={16}/>{active ? (fr?'Quitter · Échap':'Exit · Esc') : (fr?'Visite à pied · B':'Walk through · B')}
      </button>
    </div>
  </>;
}
