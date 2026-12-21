import * as THREE from 'three';
import type { ItemsMap } from '@skaitch/core/types/ifc';

// A repeatable oak finish in metre-based room UVs. Keep the CPU image across
// selection changes, but let each scene dispose its own GPU texture.
let boards: HTMLCanvasElement | undefined;
export function oakFloor() {
  if (!boards) {
    boards = document.createElement('canvas');
    const size = 1024;
    boards.width = boards.height = size;
    const ctx = boards.getContext('2d')!;
    const image = ctx.createImageData(size,size);
    let seed = 113;
    const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
    const { sin, exp } = Math;
    for (let row=0; row<16; row++) {
      const shift = Math.floor(random()*512);
      for (let board=0; board<2; board++) {
        const base = random()*27 - 14;
        const knot = 80 + random()*350;
        const phase = random()*6;
        const bend = random()*5;
        for (let u=0; u<512; u++) {
          const x = (u+shift+board*512)%size;
          const curve = bend*sin(u*.009+phase) + 1.4*sin(u*.032+phase);
          const bulge = 5*exp(-((u-knot)**2)/2400);
          for (let v=0; v<64; v++) {
            const fibre = v + curve + bulge*sin(v*.085+phase);
            const rings = sin(fibre*.66+phase) + .5*sin(fibre*1.41);
            const seam = v===0 || u===0 ? -40 : v===1 || u===1 ? 9 : 0;
            const tone = base + seam + 2.5*rings + 2*sin(fibre*3.1) + 12*(random()-.5);
            const i = ((row*64+v)*size+x)*4;
            image.data[i]=193+tone; image.data[i+1]=154+tone; image.data[i+2]=112+tone;
            image.data[i+3]=255;
          }
        }
      }
    }
    ctx.putImageData(image,0,0);
  }
  const map = new THREE.CanvasTexture(boards);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.repeat.setScalar(1/3.2);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  return map;
}

// Cached soft rectangular falloff for both small feet and broad furniture bases.
const stamps = new Map<number,HTMLCanvasElement>();
function contactStamp(blur: number) {
  const cached = stamps.get(blur);
  if (cached) return cached;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  ctx.filter = 'blur('+blur+'px)';
  ctx.fillRect(32,32,64,64);
  stamps.set(blur,canvas);
  return canvas;
}

// Bake only indirect contact shading. The directional shadow pass still follows
// the sun, moving doors and blinds. One texture per visible storey.
export function floorOcclusion(rooms: THREE.Mesh[], scene: THREE.Scene, items: ItemsMap) {
  const bounds = new THREE.Box3();
  for (const room of rooms) {
    room.geometry.computeBoundingBox();
    bounds.union(room.geometry.boundingBox!);
  }
  const {min,max} = bounds;
  const width=max.x-min.x, depth=max.y-min.y;
  if (!(width>0 && depth>0)) return null;
  const scale = Math.min(100, 1024/Math.max(width,depth));
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(width*scale);
  canvas.height = Math.ceil(depth*scale);
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0,0,canvas.width,canvas.height);
  ctx.setTransform(scale,0,0,scale,-min.x*scale,-min.y*scale);
  const floor = rooms[0].getWorldPosition(new THREE.Vector3()).y;
  for (const room of rooms) {
    const item = items[room.userData.itemId];
    if (item?.type !== 'Room' || !item.geom.polygon?.length) continue;
    ctx.beginPath();
    for (const [x,y] of item.geom.polygon) ctx.lineTo(x,-y);
    ctx.closePath();
    ctx.lineJoin = 'round';
    ctx.globalAlpha = .08;
    for (const size of [.65,.45,.30,.19,.12,.07,.04]) {
      ctx.lineWidth = size;
      ctx.stroke();
    }
  }
  const manual = scene.getObjectByName('manual-items');
  const box = new THREE.Box3();
  manual?.traverseVisible(obj => {
    if (!(obj instanceof THREE.Mesh)) return;
    const item = items[obj.userData.itemId];
    if (item?.type !== 'Furniture') return;
    if (!obj.geometry.boundingBox) obj.geometry.computeBoundingBox();
    const local = obj.geometry.boundingBox;
    if (!local) return;
    box.copy(local).applyMatrix4(obj.matrixWorld);
    const gap = box.min.y-floor;
    if (gap<-.08 || gap>.45 || box.max.y<floor) return;
    const m = obj.matrixWorld.elements;
    const w=local.max.x-local.min.x, d=local.max.z-local.min.z;
    ctx.save();
    ctx.transform(m[0],m[2],m[8],m[10],m[12],m[14]);
    const cx=(local.max.x+local.min.x)/2, cz=(local.max.z+local.min.z)/2;
    const spread = .012+Math.max(0,gap)*.6;
    ctx.globalAlpha = .60/(1+Math.max(0,gap)*6);
    ctx.drawImage(contactStamp(12),cx-w-spread,cz-d-spread,2*(w+spread),2*(d+spread));
    ctx.restore();
  });
  const map = new THREE.CanvasTexture(canvas);
  map.flipY = false;
  map.repeat.set(scale/canvas.width,scale/canvas.height);
  map.offset.set(-min.x*map.repeat.x,-min.y*map.repeat.y);
  return map;
}

// Secondary UVs cover the entire wall, including the pieces above and below
// openings. This avoids drawing a dark seam around each cutout.
export function finishWalls(scene: THREE.Scene, items: ItemsMap, selected: string[]) {
  const walls: [THREE.Mesh, THREE.Material][] = [];
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  const image = ctx.createImageData(256,256);
  let seed = 41;
  for (let y=0;y<256;y++) for (let x=0;x<256;x++) {
    seed = seed * 16807 % 2147483647;
    const edge = Math.min(x,255-x);
    const value = 238 - 36*Math.exp(-edge/15) - 25*Math.exp(-y/26)
      - 58*Math.exp(-(255-y)/23) + (seed%9-4);
    const i = (256*y+x)*4;
    image.data[i]=value; image.data[i+1]=value-3; image.data[i+2]=value-10; image.data[i+3]=255;
  }
  ctx.putImageData(image,0,0);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.channel = 1;
  const plaster = new THREE.MeshStandardMaterial({map:texture,roughness:.89});
  scene.getObjectByName('manual-items')?.traverseVisible(obj=>{
    if (!(obj instanceof THREE.Mesh) || !(obj.geometry instanceof THREE.BoxGeometry) ||
        obj.geometry.hasAttribute('uv1') || obj.material.transparent) return;
    const item = items[obj.userData.itemId];
    if (item?.type !== 'Wall' || selected.includes(item.id)) return;
    const {x1,y1,x2,y2,height} = item.geom;
    const width = Math.hypot(x2-x1,y2-y1);
    if (!(width>0 && height>0)) return;
    const positions = obj.geometry.getAttribute('position');
    const uv = new THREE.BufferAttribute(new Float32Array(2*positions.count),2);
    for (let i=0;i<positions.count;i++) {
      uv.setXY(i,(positions.getX(i)+obj.position.x)/width,(positions.getY(i)+obj.position.y)/height);
    }
    walls.push([obj,obj.material]);
    obj.geometry.setAttribute('uv1',uv);
    obj.material = plaster;
  });
  return () => {
    for (const [mesh,material] of walls) {
      mesh.material = material;
      mesh.geometry.deleteAttribute('uv1');
    }
    plaster.dispose();
    texture.dispose();
  };
}
