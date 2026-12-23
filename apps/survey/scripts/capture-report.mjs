#!/usr/bin/env node
/**
 * Reads room capture trials (ADR 0024, milestone 1) and writes a report to judge the alignment:
 * the room's edges drawn over every image, and the walls each image is said to show.
 *
 *   node apps/survey/scripts/capture-report.mjs --pull <folder>   copies the trials from the phone (adb, debug build), then reports
 *   node apps/survey/scripts/capture-report.mjs <folder>          reports on trials already copied
 *
 * The folder holds images of someone's home: keep it out of the repository. Node 22.18 or later.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { alignCapture, captureQuality, planToTracking, projectToImage, roomOutline, surfacesSeen, uprightTurn } from '../../../packages/core/src/survey/capture.ts';

const args = process.argv.slice(2);
const pull = args[0] === '--pull';
if (pull) args.shift();
if (args.length !== 1) { console.error('Usage: capture-report.mjs [--pull] <folder>'); process.exit(1); }
const folder = resolve(args[0]);
if (pull) {
  mkdirSync(folder, { recursive: true });
  const tar = execFileSync('adb', ['exec-out', 'run-as', 'app.skaitch.survey', 'tar', '-c', '-C', 'no_backup/captures', '.'], { maxBuffer: 4 * 1024 ** 3 });
  execFileSync('tar', ['-x', '-C', folder], { input: tar });
}

const esc = s => String(s).replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`);
const cm = m => `${(m * 100).toFixed(1)} cm`;

function report(dir) {
  const capture = JSON.parse(readFileSync(join(dir, 'capture.json'), 'utf8'));
  const { polygon, walls, ceilingHeight_m: H, images } = capture;
  const quality = captureQuality(capture);
  const names = new Map(walls.map(w => [w.id, w.label]));
  const label = s => (s.kind === 'wall' ? names.get(s.wallId) : s.kind);
  const figures = images.map(image => {
    const al = alignCapture(capture.corners.map(i => polygon[i]), image.anchors);
    const [w, h] = image.size;
    // Straight edges cut into short pieces, so the part behind the camera is simply left out.
    const d = roomOutline(image, capture, al);
    const corners = polygon.map((p, i) => ({ i, at: projectToImage(image, planToTracking(al, p)) })).filter(c => c.at);
    // Stored as the sensor reads them: turn each image so that up is up.
    const turn = uprightTurn(image);
    const [W, V] = turn % 180 ? [h, w] : [w, h];
    const move = { 0: '', 90: `translate(${h} 0) rotate(90)`, 180: `translate(${w} ${h}) rotate(180)`, 270: `translate(0 ${w}) rotate(270)` }[turn];
    const seen = surfacesSeen(image, capture, al).filter(s => s.share >= 0.05);
    return `<figure><svg viewBox="0 0 ${W} ${V}"><g transform="${move}"><image href="${esc(image.file)}" width="${w}" height="${h}"/><path d="${d}"/>${
      corners.map(c => `<text x="${c.at[0]}" y="${c.at[1]}" transform="rotate(${-turn} ${c.at[0]} ${c.at[1]})">P${c.i + 1}</text>`).join('')
    }</g></svg><figcaption><b>${esc(image.file.slice(7, 11))}</b> ${image.placed === false ? "<b>NON PLACÉE</b> " : ""}${esc(seen.map(s => `${label(s.surface)} ${Math.round(s.share * 100)} %`).join(' · '))}<br><small>flou estimé ${image.blurPx.toFixed(1)} px</small></figcaption></figure>`;
  });
  const rows = [
    ['Pièce', `${capture.shapeResolved ? 'forme déterminée par les cotes' : 'FORME NON DÉTERMINÉE : les lignes peuvent être fausses'} ; ${capture.ceilingMeasured ? 'hauteur saisie' : 'hauteur par défaut'}`],
    ['Distance visée / plan', `${quality.aimed_m.toFixed(3)} m / ${quality.planned_m.toFixed(3)} m (écart ${cm(quality.difference_m)})`],
    ['Correction de hauteur', capture.levelShift_m === undefined ? 'aucune' : `${cm(capture.levelShift_m)}, ${capture.floorConfirmed ? 'confirmée' : 'NON CONFIRMÉE'} par le sol détecté`],
    ['Angles visés', (capture.aimsAt ?? ['floor', 'floor']).map(a => (a === 'ceiling' ? 'plafond' : 'sol')).join(', ')],
    ['Dérive au retour', quality.drift_m === undefined ? 'non mesurée' : cm(quality.drift_m)],
    ['Pertes de suivi', capture.trackingLosses],
    ['Images', `${images.length}${images[0] ? `, ${images[0].size.join(' × ')}` : ''}`],
  ];
  if (capture.tiles) {
    // Same threshold as TileGrid.ENOUGH.
    const groups = Map.groupBy(capture.tiles, t => label(t.surface));
    rows.push(['Tuiles filmées', [...groups].map(([name, all]) => `${name} ${all.filter(t => t.seen >= 0.75).length}/${all.length}`).join(' · ')]);
  }
  writeFileSync(join(dir, 'report.html'), `<!doctype html><html lang="fr"><meta charset="utf-8"><title>${esc(capture.roomName)}</title><style>
body{font:15px system-ui;margin:24px;background:#fff;color:#222}td{padding:2px 16px 2px 0}main{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:16px;margin-top:20px}
figure{margin:0}svg{width:100%;display:block;background:#eee}path{stroke:#ffb020;stroke-width:5;fill:none}text{font:bold 48px system-ui;fill:#40e080;stroke:#000;stroke-width:2}</style>
<h1>${esc(capture.roomName)}</h1><p>${esc(capture.startedAt)}</p><table>${rows.map(([k, v]) => `<tr><td>${k}<td><b>${esc(v)}</b>`).join('')}</table>
<p>Les lignes doivent suivre les vrais angles et arêtes de la pièce. Le nom sous l’image doit être celui du mur visible, meubles compris.</p><main>${figures.join('')}</main></html>`);
  console.log(`${capture.roomName}: ${rows.map(([k, v]) => `${k} ${v}`).join(' | ')}\n  ${join(dir, 'report.html')}`);
}

const dirs = [folder, ...readdirSync(folder).map(n => join(folder, n))].filter(d => existsSync(join(d, 'capture.json')));
if (!dirs.length) { console.error(`No capture in ${folder}.`); process.exit(1); }
dirs.forEach(report);
