import { useState } from 'react';
import { solarPosition, type SunPosition } from '@skaitch/core/lib/solar';
import type { IfcProjectEntity } from '@skaitch/core/types/ifc';

const pad = (n:number) => String(n).padStart(2,'0');
const clock = (minutes:number) => pad(Math.floor(minutes/60))+':'+pad(minutes%60);
export type SunTime = { date:string; minutes:number; offset:number };

// Preview only. Never persist these defaults as site coordinates.
const paris = {lat:48.8566,lon:2.3522};

export function projectSun(project:IfcProjectEntity | undefined, time:SunTime | null): SunPosition | null {
  if (!project || !time || !time.date) return null;
  const {northAngle} = project;
  const lat = project.lat ?? paris.lat, lon = project.lon ?? paris.lon;
  const utc = Date.parse(time.date+'T00:00:00Z') + (time.minutes-time.offset*60)*60000;
  if (!Number.isFinite(utc) || !Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat)>90 || Math.abs(lon)>180) return null;
  return solarPosition(new Date(utc),lat,lon,northAngle ?? 0);
}

export default function SunControl({project,fr,update,time,setTime,sun}: {
  project:IfcProjectEntity; fr:boolean; update:(id:string,patch:Partial<IfcProjectEntity>)=>void;
  time:SunTime|null; setTime:(time:SunTime|null)=>void; sun:SunPosition|null;
}) {
  const [expanded,setExpanded] = useState(false);
  const [draft,setDraft] = useState<SunTime>(() => {
    const now = new Date();
    const date = [now.getFullYear(),pad(now.getMonth()+1),pad(now.getDate())].join('-');
    return {date,minutes:720,offset:-now.getTimezoneOffset()/60};
  });
  const [autoZone,setAutoZone] = useState(true);
  const t = time ?? draft;
  // Preserve the requested day when dragging through a shorter month.
  const [preferredDay,setPreferredDay] = useState(()=>Number(t.date.slice(-2)));
  const month = Number(t.date.slice(5,7));
  const monthName = month ? new Date(2000,month-1,1).toLocaleString(fr?'fr-FR':'en-US',{month:'long'}) : '—';
  function changeMonth(nextMonth:number) {
    const year = t.date.split('-')[0];
    const end = new Date(t.date+'T00:00:00Z');
    end.setUTCMonth(nextMonth,0);
    const day = Math.min(preferredDay,end.getUTCDate());
    change({date:year+'-'+pad(nextMonth)+'-'+pad(day)});
  }
  function change(patch:Partial<SunTime>) {
    const next = {...t,...patch};
    if (autoZone && (patch.date || patch.minutes != null) && next.date) {
      next.offset = -new Date(next.date+'T'+clock(next.minutes)+':00').getTimezoneOffset()/60;
    }
    setDraft(next);
    if (time) setTime(next);
  }
  const action = {border:'1px solid var(--border)',borderRadius:6,padding:'7px 10px',background:'var(--bg)',color:'var(--accent)',cursor:'pointer'};
  return <div style={{position:'absolute',top:12,left:'50%',transform:'translateX(-50%)',zIndex:25,
    color:'var(--ink)',background:'var(--panel)',boxShadow:'var(--shadow-md)',padding:5,borderRadius:9,fontSize:12,maxWidth:'96%'}}>
    <button type="button" aria-expanded={expanded} style={{...action,width:'100%'}} onClick={()=>setExpanded(!expanded)}>
      ☀ {fr?'Ensoleillement':'Sunlight'} {time && monthName+' · '+clock(time.minutes)} {expanded?'▴':'▾'}
    </button>
    {expanded && <form style={{display:'grid',gap:9,padding:8,width:266,maxWidth:'100%',maxHeight:'calc(100vh - 200px)',overflowY:'auto'}}
      onSubmit={e=>{
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        const coordinate = (name:string) => {
          const value = data.get(name);
          return value == null || value === '' ? undefined : Number(value);
        };
        const lat = coordinate('lat'), lon = coordinate('lon');
        if (project.lat!==lat || project.lon!==lon) update(project.id,{lat,lon});
        setTime(t);
      }}>
      <div>{fr?'Nord du plan':'Plan north'} · {+(project.northAngle??0).toFixed(2)}°</div>
      <div style={{display:'flex',gap:8}} key={project.lat+','+project.lon}>
        <label>Latitude °N<input name="lat" type="number" step="any" min="-90" max="90" placeholder={String(paris.lat)} defaultValue={project.lat} style={{width:'100%'}}/></label>
        <label>Longitude °E<input name="lon" type="number" step="any" min="-180" max="180" placeholder={String(paris.lon)} defaultValue={project.lon} style={{width:'100%'}}/></label>
      </div>
      <small>{fr?'Coordonnées facultatives. Chaque champ vide utilise la valeur de Paris pour la simulation.':'Optional coordinates. Each blank field uses the Paris value for this preview.'}</small>
      <div style={{display:'flex',gap:10}}>
        <label>Date <input type="date" required value={t.date} onChange={e=>{
          const date = e.target.value;
          if (date) setPreferredDay(Number(date.slice(-2)));
          change({date});
        }}/></label>
        <label>UTC ± <input type="number" step=".25" min="-12" max="14" required style={{width:68}}
          key={autoZone?t.offset:'manual'} defaultValue={t.offset} onChange={e=>{
            if (e.target.validity.valid) { setAutoZone(false); change({offset:e.target.valueAsNumber}); }
          }}/></label>
      </div>
      <label>{fr?'Mois':'Month'} · <strong>{monthName}</strong>
        <input style={{width:'100%',accentColor:'var(--accent)'}} type="range" min="1" max="12" step="1"
          aria-label={fr?'Mois':'Month'} aria-valuetext={monthName} disabled={!t.date}
          value={month || 1} onChange={e=>changeMonth(e.target.valueAsNumber)}/>
        <span aria-hidden style={{display:'flex',justifyContent:'space-between',color:'var(--ink-3)',fontSize:10}}>
          {'JFMAMJJASOND'.split('').map((letter,i)=>
            <span key={i} style={{width:14,textAlign:'center',color:i+1===month?'var(--accent)':undefined}}>{letter}</span>)}
        </span>
      </label>
      <label>{fr?'Heure locale':'Local time'} · <strong>{clock(t.minutes)}</strong>
        <input style={{width:'100%',accentColor:'var(--accent)'}} type="range" min="0" max="1435" step="5"
          value={t.minutes} onChange={e=>change({minutes:e.target.valueAsNumber})}/>
      </label>
      {sun && <output>{sun.altitude<=0 ? (fr?'Soleil sous l’horizon':'Sun below horizon') :
        (fr?'Hauteur ':'Altitude ')+sun.altitude.toFixed(1)+'° · Azimut'+(fr?'':'h')+' '+Math.round(sun.azimuth)+'°'}</output>}
      <small>{fr?'Rendu indicatif par ciel clair. Vérifiez le décalage UTC du site.':'Clear sky preview. Check the site UTC offset.'}</small>
      <button style={action} type="submit">{time?(fr?'Appliquer le lieu':'Apply site'):(fr?'Simuler en mode réaliste':'Simulate in realistic mode')}</button>
      {time && <button type="button" style={action} onClick={()=>setTime(null)}>{fr?'Arrêter la simulation':'Stop simulation'}</button>}
    </form>}
  </div>;
}
