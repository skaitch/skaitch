import { useEffect, useState } from 'react';
import { northAngle, wrapAngle } from '@skaitch/core/lib/solar';

type Point = {x:number; y:number};

export function NorthArrow({x,y,angle,length,gap=10,offset=0}: Point & {angle:number; length:number; gap?:number; offset?:number}) {
  return <g transform={`translate(${x} ${y}) rotate(${angle}) translate(0 ${-offset})`} fill="currentColor">
    <path d={`M0 0 V${length}`} stroke="currentColor" strokeWidth="2" />
    <path d="M0 0 L-4 9 L0 7 L4 9 Z"/>
    <text transform={`translate(0 ${-gap}) rotate(${-angle})`} textAnchor="middle"
      dominantBaseline="central" fontWeight="bold">N</text>
  </g>;
}

export default function NorthPicker({angle,fr,save,close,quick=false}: {
  quick?:boolean; angle:number; fr:boolean; save:(value:number)=>void; close:()=>void;
}) {
  const [base,setBase] = useState<Point>();
  const [hover,setHover] = useState<Point>();
  const [picking,setPicking] = useState(quick);
  const [value,setValue] = useState(String(angle));
  useEffect(() => {
    const key = (e:KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopImmediatePropagation(); close(); }
    };
    window.addEventListener('keydown',key,true);
    return () => window.removeEventListener('keydown',key,true);
  },[close]);
  function point(e:React.PointerEvent) {
    const box = e.currentTarget.getBoundingClientRect();
    return {x:e.clientX-box.left,y:e.clientY-box.top};
  }
  return <div style={{position:'absolute',inset:0,zIndex:110,cursor:'crosshair',touchAction:'none'}}
    onPointerMove={e=>{ if (base) setHover(point(e)); }}
    onPointerDown={e=>{
      if (e.button!==0) return;
      const p=point(e);
      if (!base) {setPicking(true); setBase(p); setHover(undefined); return;}
      if (Math.hypot(p.x-base.x,p.y-base.y)<5) return;
      save(+northAngle(p.x-base.x,base.y-p.y).toFixed(2) % 360);
    }}>
    {base && <svg key={base.x+','+base.y} width="100%" height="100%" style={{pointerEvents:'none'}}>
      {hover && <g color="#e04534" stroke="white" strokeWidth={3} paintOrder="stroke" fontSize={16}>
        <NorthArrow {...hover} angle={northAngle(hover.x-base.x,base.y-hover.y)}
          length={Math.hypot(hover.x-base.x,hover.y-base.y)} gap={20}/>
      </g>}
      <circle cx={base.x} cy={base.y} r="5" fill="#e04534"/>
    </svg>}
    {picking ? <div role="status" style={{position:'absolute',bottom:30,left:'50%',transform:'translateX(-50%)',
      pointerEvents:'none',background:'var(--panel)',color:'var(--ink)',padding:'8px 12px',borderRadius:8,boxShadow:'var(--shadow-md)',fontSize:12}}>
      {base ? (fr?'2/2 · Cliquez vers le nord':'2/2 · Click toward north') : (fr?'1/2 · Cliquez à la base de la flèche nord':'1/2 · Click the base of the north arrow')}
      {base && hover && <> · {northAngle(hover.x-base.x,base.y-hover.y).toFixed(2)}°</>}
      {fr?' · Échap pour annuler':' · Esc to cancel'}
    </div> : <form onPointerMove={e=>e.stopPropagation()} onPointerDown={e=>e.stopPropagation()} onSubmit={e=>{e.preventDefault();save(wrapAngle(Number(value)));}}
      style={{position:'absolute',bottom:36,left:'50%',transform:'translateX(-50%)',background:'var(--panel)',color:'var(--ink)',
        border:'1px solid var(--border)',borderRadius:10,padding:12,boxShadow:'var(--shadow-md)',cursor:'auto',fontSize:13}}>
      <div style={{marginBottom:8}}>{fr?'Nord du projet · 0° en haut, 90° à droite':'Project north · 0° up, 90° right'}</div>
      <div>{fr?'Indiquez un angle ou cliquez sur la base puis la pointe de la flèche nord.':'Enter an angle or click the base and tip of the north arrow.'}</div>
      <div style={{display:'flex',gap:8,alignItems:'center',marginTop:10}}>
        <input aria-label={fr?'Nord en degrés':'North in degrees'} autoFocus type="number" step="any" required value={value}
          onChange={e=>{setValue(e.target.value);}} style={{width:86}}/>°
        <button type="button" onClick={()=>setPicking(true)}>2 points</button>
        <button type="submit">{fr?'Appliquer':'Apply'}</button>
        <button type="button" onClick={close}>{fr?'Annuler':'Cancel'}</button>
      </div>
    </form>}
  </div>;
}
