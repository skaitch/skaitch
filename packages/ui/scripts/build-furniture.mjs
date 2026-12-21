// Run with node packages/ui/scripts/build-furniture.mjs. Dimensions are in metres.
import { writeFile } from 'node:fs/promises';
import * as T from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';

// GLTFExporter reads binary buffers through the browser FileReader interface.
globalThis.FileReader = class {
  async readAsArrayBuffer(blob) {
    this.result = await blob.arrayBuffer();
    this.onloadend();
  }
};

const scene = new T.Scene();
const materials = {};
for (const [name,color,roughness,metalness=0] of [
  ['linen',0x67807d,.93], ['pillow',0xf3ebdb,.95], ['throw',0xc48660,.92],
  ['oak',0xc99764,.46], ['walnut',0x795139,.5], ['iron',0x373733,.35,.74],
  ['brass',0xc9a468,.32,.82], ['lacquer',0xe8e5de,.37], ['stone',0x534f49,.32],
]) materials[name] = new T.MeshStandardMaterial({name,color,roughness,metalness});

let group;
function model(name) {
  group = new T.Group();
  group.name = name;
  scene.add(group);
}
// Project a subdivided box onto a superellipsoid. Its analytic normal
// stays continuous across the six UV seams and the extrema stay at +/- size/2.
function cushionGeometry(w,h,d,power) {
  const shape = new T.BoxGeometry(2,2,2,10,10,10);
  const {position,normal} = shape.attributes;
  const n = new T.Vector3();
  const slope = x => Math.sign(x)*Math.abs(x)**(power-1);
  for (let i=0;i<position.count;i++) {
    const x=position.getX(i), y=position.getY(i), z=position.getZ(i);
    const scale=.5 / Math.hypot(Math.abs(x)**(power/2),Math.abs(y)**(power/2),Math.abs(z)**(power/2))**(2/power);
    position.setXYZ(i,x*w*scale,y*h*scale,z*d*scale);
    n.set(slope(x)/w,slope(y)/h,slope(z)/d).normalize();
    normal.setXYZ(i,n.x,n.y,n.z);
  }
  return shape;
}

const geometries = new Map();
function piece(material, x,y,z, w,h,d, radius=.006, tilt=0) {
  const power = material==='throw' && h>.1 ? 3.2 :
    material==='pillow' && d<.5 ? 3.6 :
    material==='linen' && radius>=.06 ? 6 : 0;
  const key = [w,h,d,radius,power].join();
  if (!geometries.has(key)) {
    const shape = power ? cushionGeometry(w,h,d,power) : radius < 0 ? new T.CylinderGeometry(w/2,d/2,h,12)
      : mergeVertices(new RoundedBoxGeometry(w,h,d,radius > .025 ? 3 : 1,radius));
    geometries.set(key,shape);
  }
  const mesh = new T.Mesh(geometries.get(key),materials[material]);
  mesh.position.set(x,y,z);
  mesh.rotation.x = tilt;
  group.add(mesh);
  return mesh;
}
const signs = [-1,1];
function legs(w,d,height,diameter) {
  for (const i of signs) for (const j of signs) {
    piece('walnut',i*w/2,height/2,j*d/2,diameter,height,diameter*.65,-1);
    piece('brass',i*w/2,.014,j*d/2,diameter*.71,.028,diameter*.71,-1);
  }
}

for (const [id,w,count] of [['fauteuil',.86,1],['canape',2,3],['canape-angle',2.6,3]]) {
  model('meuble-'+id);
  legs(w-.19,.7,.14,.065);
  const seat = (w-.28)/count;
  piece('linen',0,.211,0,w,.17,.89,.042);
  piece('linen',0,.49,-.375,w,.46,.15,.046);
  for (const i of signs) piece('linen',i*(w/2-.07),.39,.035,.14,.415,.83,.052);
  for (let i=0;i<count;i++) {
    const x = (i-(count-1)/2)*seat;
    const chaise = id==='canape-angle' && i===0;
    if (chaise) {
      piece('linen',x,.211,.787,seat,.17,.735,.04);
      for (const j of signs) piece('walnut',x+j*seat*.37,.07,1.04,.06,.14,.04,-1);
    }
    piece('linen',x,.37,chaise?.425:.075,seat-.006,.17,chaise?1.45:.75,.064);
    piece('linen',x,.59,-.193,seat-.005,.395,.215,.084,-.16);
  }
  if (count>1) for (const i of signs) {
    const cushion = piece(i<0?'throw':'pillow',i*(w/2-.36),.59,.055,.33,.32,.15,.074,-.25);
    cushion.rotation.z=i*.22;
  }
}
for (const [id,w] of [['simple',.9],['double',1.6],['king',1.8]]) {
  model('chambre-lit-'+id);
  legs(w-.2,1.8,.11,.08);
  piece('linen',0,.166,0,w,.16,2,.042);
  piece('pillow',0,.302,.015,w-.03,.15,1.95,.062);
  piece('linen',0,.29,-.954,w,.42,.092,.04);
  const n=w>1?2:1;
  for(let i=0;i<n;i++) piece('pillow',(i-(n-1)/2)*w/n,.433,-.65,w/n-.12,.13,.42,.065,-.075);
  piece('pillow',0,.38,.28,w,.12,1.44,.06);
  piece('throw',0,.44,.63,w,.044,.48,.02);
  piece('throw',0,.465,.434,w,.036,.105,.017);
}
for (const [id,w,h,d] of [['basse',1,.4,.6],['manger',1.6,.75,.9]]) {
  model('meuble-table-'+id);
  legs(w-.19,d-.19,h-.045,.078);
  piece('oak',0,h-.024,0,w,.048,d,.015);
  for(const i of signs) {
    piece('walnut',0,h-.078,i*(d-.19)/2,w-.19,.065,.028);
    piece('walnut',i*(w-.19)/2,h-.078,0,.028,.065,d-.19);
  }
}
model('meuble-chaise');
legs(.355,.35,.429,.046);
piece('oak',0,.427,0,.45,.042,.45,.018);
piece('linen',0,.465,.012,.43,.06,.407,.029);
for(const i of signs) piece('walnut',i*.177,.602,-.186,.038,.395,.038,.012,-.08);
piece('oak',0,.763,-.19,.45,.174,.065,.028,-.08);

model('cuisine-meuble-bas');
piece('iron',0,.055,-.032,.54,.11,.514);
piece('lacquer',0,.455,-.027,.598,.712,.546);
piece('stone',0,.83,0,.6,.04,.6);
for(const [y,h] of [[.25,.29],[.536,.271],[.742,.13]]) {
  piece('lacquer',0,y,.259,.592,h,.026,.004);
  for(const i of signs) piece('brass',i*.084,y+.026,.281,.012,.012,.025);
  piece('brass',0,y+.026,.293,.21,.014,.014);
}
// Bake short-range ambient occlusion into the upholstery once, so the
// creases retain their relief without a screen-space pass during the walk.
function shadeUpholstery(model) {
  model.updateMatrixWorld(true);
  const parts = model.children.map(mesh => {
    mesh.geometry.computeBoundingBox();
    const box = mesh.geometry.boundingBox.clone();
    const inset = Math.min(.022,box.getSize(new T.Vector3()).length()*.02);
    box.expandByScalar(-inset);
    return {mesh,box,inverse:mesh.matrixWorld.clone().invert()};
  });
  const samples = Array.from({length:64},(_,i) => {
    const y = (i+.5)/32-1;
    const r = Math.sqrt(1-y*y), angle = i*2.39996323;
    return new T.Vector3(r*Math.cos(angle),y,r*Math.sin(angle));
  });
  const ray = new T.Ray(), hit = new T.Vector3(), point = new T.Vector3(), normal = new T.Vector3();
  for (const mesh of model.children) {
    if (!['linen','pillow','throw'].includes(mesh.material.name)) continue;
    mesh.geometry = mesh.geometry.clone();
    const {position,normal:normals} = mesh.geometry.attributes;
    const color = new T.BufferAttribute(new Uint8Array(position.count*3),3,true);
    for (let i=0;i<position.count;i++) {
      point.fromBufferAttribute(position,i).applyMatrix4(mesh.matrixWorld);
      normal.fromBufferAttribute(normals,i).transformDirection(mesh.matrixWorld);
      let occlusion = 0, total = 0;
      for (const dir of samples) {
        const weight = dir.dot(normal);
        if (weight<=0) continue;
        total += weight;
        let distance = .28;
        for (const part of parts) {
          if (part.mesh===mesh || part.box.isEmpty()) continue;
          ray.set(point,dir).applyMatrix4(part.inverse);
          if (ray.intersectBox(part.box,hit)) distance = Math.min(distance,ray.origin.distanceTo(hit));
        }
        occlusion += weight*(1-distance/.28)**2;
      }
      const light = Math.max(.24,1-1.16*occlusion/total);
      color.setXYZ(i,light,light,light);
    }
    mesh.geometry.setAttribute('color',color);
  }
}
for (const model of scene.children) shadeUpholstery(model);

const data = await new GLTFExporter().parseAsync(scene,{binary:true});
await writeFile(new URL('../src/assets/furniture.glb',import.meta.url),new Uint8Array(data));
