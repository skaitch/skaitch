import { finishWalls, floorOcclusion, oakFloor } from './interiorSurfaces';
import type { SunPosition } from '@skaitch/core/lib/solar';
import * as THREE from 'three';
import type { ItemsMap } from '@skaitch/core/types/ifc';

export function dressInterior(scene: THREE.Scene, items: ItemsMap, walking: boolean, realistic: boolean, selection: string[], simulate = false) {
  const background = scene.background;
  if (!realistic) scene.background = new THREE.Color(0xcbe3f5);
  const hidden: THREE.Object3D[] = [];
  const floors: [THREE.Mesh, THREE.Material | THREE.Material[], boolean][] = [];
  const ceilings = new THREE.Group();
  const map = oakFloor();
  const restoreWalls = realistic ? finishWalls(scene,items,selection) : undefined;
  const finishes = new Map<string, THREE.Mesh[]>();
  const materials: THREE.MeshStandardMaterial[] = [];
  const plaster = new THREE.MeshStandardMaterial({ color: 0xfffaf2, side: THREE.DoubleSide });
  // During a solar study, keep the ceiling in the shadow pass even in cutaway view.
  if (simulate && !walking) {
    plaster.colorWrite = false;
    plaster.depthWrite = false;
  }
  scene.updateMatrixWorld();
  scene.traverseVisible(obj => {
    const item = items[obj.userData.itemId];
    if (obj instanceof THREE.GridHelper || obj.name === 'viewer-grid' || obj.name.startsWith('background-plan-') ||
        (item?.type === 'Room' && obj instanceof THREE.Line)) {
      hidden.push(obj);
    }
    if (item?.type !== 'Room' || !(obj instanceof THREE.Mesh) || !(obj.geometry instanceof THREE.ShapeGeometry)) return;
    if (!walking && !simulate && selection.includes(item.id)) return;
    floors.push([obj, obj.material, obj.receiveShadow]);
    obj.receiveShadow = realistic;
    const storey = item.parentId ?? '';
    if (!finishes.has(storey)) finishes.set(storey,[]);
    finishes.get(storey)!.push(obj);
    if (!walking && !simulate) return;
    const ceiling = new THREE.Mesh(obj.geometry, plaster);
    ceiling.applyMatrix4(obj.matrixWorld);
    ceiling.position.y += (item.geom.height || 2.6) - 0.02;
    ceiling.castShadow = ceiling.receiveShadow = realistic;
    if (!walking) ceiling.raycast = () => {};
    ceilings.add(ceiling);
  });
  for (const rooms of finishes.values()) {
    const wood = new THREE.MeshStandardMaterial({
      map, bumpMap: realistic ? map : null, bumpScale:.002,
      roughness: realistic ? .47 : .8, side: THREE.DoubleSide,
      aoMap: realistic ? floorOcclusion(rooms,scene,items) : null,
    });
    materials.push(wood);
    for (const room of rooms) room.material = wood;
  }
  hidden.forEach(obj => obj.visible = false);
  scene.add(ceilings);
  return () => {
    if (!realistic) scene.background = background;
    restoreWalls?.();
    hidden.forEach(obj => obj.visible = true);
    floors.forEach(([mesh, material, receive]) => {
      mesh.material = material;
      mesh.receiveShadow = receive;
    });
    scene.remove(ceilings);
    for (const mat of materials) {
      mat.aoMap?.dispose();
      mat.dispose();
    }
    plaster.dispose();
    map.dispose();
  };
}

export function realisticLight(scene: THREE.Scene, renderer: THREE.WebGLRenderer) {
  const { background, environment, environmentIntensity } = scene;
  const { toneMapping, toneMappingExposure, shadowMap } = renderer;
  const { enabled, type } = shadowMap;
  const sky = document.createElement('canvas');
  sky.width = 512;
  sky.height = 256;
  const ctx = sky.getContext('2d')!;
  const daylight = ctx.createLinearGradient(0, 0, 0, sky.height);
  daylight.addColorStop(0, '#649dda');
  daylight.addColorStop(0.48, '#e3f2ff');
  daylight.addColorStop(0.52, '#ece6da');
  daylight.addColorStop(1, '#a39987');
  ctx.fillStyle = daylight;
  ctx.fillRect(0, 0, sky.width, sky.height);
  const texture = new THREE.CanvasTexture(sky);
  texture.mapping = THREE.EquirectangularReflectionMapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  scene.background = scene.environment = texture;
  scene.environmentIntensity = 0.65;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.12;
  shadowMap.enabled = true;
  shadowMap.type = THREE.PCFShadowMap;

  const original = scene.children.find((o): o is THREE.DirectionalLight => o instanceof THREE.DirectionalLight);
  const sun = new THREE.DirectionalLight(0xffebce, 2.45);
  const bounds = new THREE.Box3();
  const manual = scene.getObjectByName('manual-items');
  if (manual) bounds.setFromObject(manual);
  const center = bounds.getCenter(new THREE.Vector3());
  let radius = Math.max(5, bounds.getSize(new THREE.Vector3()).length() * 0.55);
  // IFC geometry can extend beyond the editable room footprints.
  if (original?.castShadow) {
    radius = Math.max(radius + center.distanceTo(original.target.position), original.shadow.camera.right * 1.5);
    center.copy(original.target.position);
  }
  const visible = original?.visible;
  if (original) original.visible = false;
  sun.target.position.copy(center);
  sun.position.set(1, 1.4, 0.65).multiplyScalar(radius).add(center);
  sun.castShadow = true;
  sun.shadow.mapSize.setScalar(Math.min(2048, renderer.capabilities.maxTextureSize));
  sun.shadow.normalBias = 0.012;
  sun.shadow.bias = -0.00015;
  sun.shadow.radius = 2;
  const camera = sun.shadow.camera;
  camera.left = camera.bottom = -radius;
  camera.right = camera.top = radius;
  camera.far = radius * 4;
  camera.updateProjectionMatrix();
  const backgroundIntensity = scene.backgroundIntensity;
  const lights = scene.children.filter((o): o is THREE.Light => o instanceof THREE.Light && o !== original)
    .map(light => ({light, intensity:light.intensity}));
  scene.add(sun, sun.target);
  function setSun(position: SunPosition) {
    const up = Math.max(0,position.direction[1]);
    const day = THREE.MathUtils.smoothstep(position.altitude,-6,16);
    const strength = Math.sqrt(up);
    sun.position.set(...position.direction).multiplyScalar(radius*2).add(center);
    sun.intensity = up > 0 ? 3.6 * strength : 0;
    sun.color.setHex(0xff9548).lerp(new THREE.Color(0xfff4df),THREE.MathUtils.smoothstep(up,0,.55));
    scene.backgroundIntensity = .008 + day*(.42+.58*strength);
    scene.environmentIntensity = .005 + day*(.15+.35*strength);
    for (const {light,intensity} of lights) {
      light.intensity = light instanceof THREE.DirectionalLight ? 0 : intensity*(.012+day*(.35+.55*strength));
    }
  }
  function dispose() {
    scene.backgroundIntensity = backgroundIntensity;
    for (const {light,intensity} of lights) light.intensity = intensity;
    scene.remove(sun, sun.target);
    sun.dispose();
    if (original) original.visible = visible!;
    scene.background = background;
    scene.environment = environment;
    scene.environmentIntensity = environmentIntensity;
    texture.dispose();
    renderer.toneMapping = toneMapping;
    renderer.toneMappingExposure = toneMappingExposure;
    shadowMap.enabled = enabled;
    shadowMap.type = type;
  }
  return { setSun, dispose };
}
