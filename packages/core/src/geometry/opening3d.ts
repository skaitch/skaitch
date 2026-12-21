import * as THREE from 'three';
import type { IfcDoorEntity, IfcWindowEntity } from '../types/ifc.js';
import { openingSwing } from '../lib/openingOrientation.js';

/**
 * 3D model of a door or window (frame, leaves, glazing, hardware), as the editor's 3D view draws it.
 * Shared with the IFC export so both show the same geometry (ADR 0002).
 *
 * Local frame (three.js, Y up): origin at the centre of the opening at mid-height, X along the
 * host wall's drawing direction, Z towards the wall's right side. Callers place and rotate it.
 * Returns null for a passage without a leaf (OperationType NONE). No DOM or WebGL.
 */
export function buildOpeningModel(item: IfcDoorEntity | IfcWindowEntity, wallThickness: number): THREE.Group | null {
  const { width, height } = (item as any).geom;
  const wThick = wallThickness;
  const op = ((item as any).OperationType || '').toUpperCase();
  if (op === 'NONE') return null; // Passage without a door leaf; the host wall still gets its void.
  const upperName = String((item as any).name || (item as any).Name || '').toUpperCase();
  const isDouble = op.includes('DOUBLE') || upperName.includes('DBL');
  const isGlassSlidingDoor = item.type === 'Door' && (op.includes('SLIDING') || op.includes('BAY') || upperName.includes('COULISS') || upperName.includes('BAIE') || upperName.includes('VITR') || upperName.includes('GLASS'));
  const isWin = item.type === 'Window' || isGlassSlidingDoor;

  const groupObj = new THREE.Group();

  // Visible profile widths are independent of wall depth. Leave the wall
  // reveal exposed instead of lining the entire opening in frame material.
  const frameThick = 0.03;
  const frameDepth = Math.min(0.09, wThick + 0.006);
  groupObj.userData.frameThick = frameThick;
  const frameMat = new THREE.MeshPhongMaterial({ color: 0x2d3238, flatShading: true }); // Slate grey frame
  const glassMat = new THREE.MeshPhongMaterial({ color: 0x88ccee, transparent: true, opacity: 0.3, flatShading: true });
  const doorMat = new THREE.MeshPhongMaterial({ color: 0x6a4f3b, flatShading: true }); // Warm natural oak leaf

  if (isWin) {
    const rawName = String((item as any).name || (item as any).Name || '').toUpperCase();
    const matName = String((item as any).Material || (item as any).material || '').toUpperCase();
    const isSliding = op.includes('SLIDING') || op.includes('BAY') || rawName.includes('BAIE') || rawName.includes('COULISS');
    const outerDepth = isSliding ? 0.098 : 0.068;
    const sashDepth = isSliding ? 0.038 : 0.046;
    const isFixed = op.includes('FIXED') || rawName.includes('FIXE') || rawName.includes('FIXED');
    groupObj.userData.fixed = isFixed;
    groupObj.userData.sliding = isSliding;
    const isTiltTurn = op.includes('TILT') || op.includes('TURN') || rawName.includes('OSCILLO') || rawName.includes('BATTANT');
    const isDoubleWin = isDouble || op.includes('DOUBLE') || rawName.includes('DOUBLE') || rawName.includes('2V');
    const isWood = matName.includes('BOIS') || matName.includes('WOOD');
    const isDark = matName.includes('ANTHR') || matName.includes('NOIR') || matName.includes('BLACK');
    const frameColor = isWood ? 0xb47a3c : isDark ? 0x2f3438 : 0x3a3f45;
    const frameMatWin = new THREE.MeshStandardMaterial({ color: frameColor, roughness: isWood ? 0.5 : 0.28, metalness: isWood ? 0.05 : 0.45 });
    const handleMat = new THREE.MeshStandardMaterial({ color: 0xd0d4d8, roughness: 0.22, metalness: 0.75 });
    const glassPhys = new THREE.MeshPhysicalMaterial({
      color: 0x9fd4f0,
      roughness: 0.04,
      metalness: 0,
      transmission: 0.55,
      transparent: true,
      opacity: 0.34,
      thickness: 0.035,
      ior: 1.45,
      clearcoat: 0.7,
      clearcoatRoughness: 0.06,
      side: THREE.DoubleSide,
    });

    const addBox = (name: string, sx: number, sy: number, sz: number, x = 0, y = 0, z = 0, mat: THREE.Material = frameMatWin) => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(Math.max(0.005, sx), Math.max(0.005, sy), Math.max(0.005, sz)), mat);
      mesh.name = name;
      mesh.position.set(x, y, z);
      mesh.castShadow = mat !== glassPhys;
      mesh.receiveShadow = true;
      groupObj.add(mesh);
      return mesh;
    };
    const addPanel = (panelW: number, panelH: number, x: number, z: number, openAngle = 0, hinge: 'left' | 'right' | 'none' = 'none') => {
      const panel = new THREE.Group();
      panel.name = 'opening-panel';
      panel.userData.width = panelW;
      panel.position.set(x, 0, z);
      if (hinge !== 'none') {
        panel.position.x += hinge === 'right' ? panelW / 2 : -panelW / 2;
        panel.rotation.y = openAngle;
      }
      const localX = hinge === 'none' ? 0 : (hinge === 'right' ? -panelW / 2 : panelW / 2);
      const rail = isSliding ? 0.024 : 0.023;
      const depth = sashDepth;
      panel.userData.depth = depth;
      panel.userData.rail = rail;
      const glassW = Math.max(0.05, panelW - rail * 2);
      const glassH = Math.max(0.05, panelH - rail * 2);
      const glass = new THREE.Mesh(new THREE.BoxGeometry(glassW, glassH, 0.018), glassPhys);
      glass.position.set(localX, 0, 0);
      panel.add(glass);
      const pieces: [number, number, number, number, number, number][] = [
        [panelW, rail, depth, localX, panelH / 2 - rail / 2, 0],
        [panelW, rail, depth, localX, -panelH / 2 + rail / 2, 0],
        [rail, panelH - 2 * rail, depth, localX - panelW / 2 + rail / 2, 0, 0],
        [rail, panelH - 2 * rail, depth, localX + panelW / 2 - rail / 2, 0, 0],
      ];
      for (const [sx, sy, sz, px, py, pz] of pieces) {
        const piece = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), frameMatWin);
        piece.position.set(px, py, pz);
        piece.castShadow = piece.receiveShadow = true;
        panel.add(piece);
      }
      if (!isFixed) {
        const sign = isSliding ? (x < 0 ? 1 : -1) : Math.sign(localX);
        const side = (item.geom.side ?? 1) >= 0 ? 1 : -1;
        const face = isSliding && item.type === 'Window' ? -sign : side;
        const name = isSliding ? (x < 0 ? 'sliding-handle-left' : 'sliding-handle-right')
          : isDoubleWin ? (x < 0 ? 'double-left-handle' : 'double-right-handle') : 'casement-handle';
        const handle = new THREE.Mesh(new THREE.BoxGeometry(.018,.15,.032),handleMat);
        handle.name = name;
        handle.position.set(localX + sign * (panelW - rail) / 2, -.04, face * (depth + .032) / 2);
        panel.add(handle);
      }
      groupObj.add(panel);
      return panel;
    };

    const outer = isFixed ? 0.032 : 0.028;
    const sill = item.type === 'Window' ? item.geom.sillHeight : 0;
    addBox('window-head', width, outer, outerDepth, 0, (height - outer) / 2);
    addBox('window-sill-frame', width, outer, outerDepth, 0, -(height - outer) / 2);
    for (const sign of [-1, 1]) {
      addBox(sign < 0 ? 'window-left-jamb' : 'window-right-jamb',
        outer, height - 2 * outer, outerDepth, sign * (width - outer) / 2);
    }
    if (sill > 0.15) {
      const projection = 0.04;
      addBox('exterior-sill', width + 0.08, 0.025, wThick + projection, 0,
        -height / 2 - 0.0125, projection / 2,
        new THREE.MeshStandardMaterial({ color: 0xc8c9c7, roughness: 0.55, metalness: 0.05 }));
    }

    const innerW = Math.max(0.1, width - outer * 2);
    const innerH = Math.max(0.1, height - outer * 2);
    groupObj.userData.clearWidth = innerW;
    if (isSliding) {
      addPanel(innerW / 2 + 0.015, innerH, -innerW / 4, -0.022, 0, 'none');
      addPanel(innerW / 2 + 0.015, innerH, innerW / 4, 0.022, 0, 'none');
    } else if (isDoubleWin) {
      const side = Number((item as any).geom.side ?? 1) >= 0 ? 1 : -1;
      const open = isFixed ? 0 : side * Math.PI / 10;
      addPanel(innerW / 2, innerH, -innerW / 4, 0, open, 'left');
      addPanel(innerW / 2, innerH, innerW / 4, 0, -open, 'right');
    } else if (isFixed) {
      const glass = new THREE.Mesh(new THREE.BoxGeometry(innerW, innerH, 0.02), glassPhys);
      groupObj.add(glass);
    } else {
      const side = Number((item as any).geom.side ?? 1) >= 0 ? 1 : -1;
      const hinge = ((item as any).geom.swing || '').toLowerCase() === 'right' ? 'right' : 'left';
      const open = (hinge === 'right' ? -1 : 1) * side * (isTiltTurn ? Math.PI / 8 : Math.PI / 12);
      addPanel(innerW, innerH, 0, 0, open, hinge);
    }
  } else {
    // ── Porte : cadre + panneau ──
    // Cadre haut
    const tf = new THREE.Mesh(new THREE.BoxGeometry(width, frameThick, frameDepth), frameMat);
    tf.position.y = height / 2 - frameThick / 2;
    groupObj.add(tf);
    // Cadre gauche
    const lf = new THREE.Mesh(new THREE.BoxGeometry(frameThick, height, frameDepth), frameMat);
    lf.position.x = -width / 2 + frameThick / 2;
    groupObj.add(lf);
    // Cadre droit
    const rf = new THREE.Mesh(new THREE.BoxGeometry(frameThick, height, frameDepth), frameMat);
    rf.position.x = width / 2 - frameThick / 2;
    groupObj.add(rf);

    // The leaf origin is its centre, not the hinge. Both levers point inward.
    const addHandles = (leaf: THREE.Mesh<THREE.BoxGeometry>, latchSide: number) => {
      const { width: span, depth } = leaf.geometry.parameters;
      const x = latchSide * (span / 2 - Math.min(0.08, span / 4));
      const y = Math.min(1, height / 2) - height / 2 - leaf.position.y;
      const length = Math.min(0.12, span / 3);
      const metal = new THREE.MeshStandardMaterial({ color: 0xbfc4c8, metalness: 0.65, roughness: 0.32 });
      for (const face of [-1, 1]) {
        const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.045, 12), metal);
        stem.name = 'door-handle-stem';
        stem.rotation.x = Math.PI / 2;
        stem.position.set(x, y, face * (depth / 2 + 0.0225));
        const lever = new THREE.Mesh(new THREE.BoxGeometry(length, 0.02, 0.02), metal);
        lever.name = 'door-handle';
        lever.position.set(x - latchSide * (length / 2 - 0.01), y, face * (depth / 2 + 0.045));
        leaf.add(stem, lever);
      }
    };

    // Panneau de porte (avec animation d'ouverture)
    if (op === 'ROLLINGUP' || op === 'SECTIONAL' || op === 'TILT_UP') {
      const leaf = new THREE.Mesh(new THREE.BoxGeometry(width - frameThick * 2, height - frameThick, 0.04), frameMat);
      leaf.name = 'lifting-leaf';
      groupObj.add(leaf);
    } else if (isDouble && !op.includes('SLIDING')) {
      const side = Number((item as any).geom.side ?? 1) >= 0 ? 1 : -1;
      const leafW = (width - frameThick * 2) / 2;
      for (const hinge of [-1, 1]) {
        const pivot = new THREE.Group();
        pivot.position.x = hinge * (width / 2 - frameThick);
        pivot.name = 'opening-panel';
        pivot.rotation.y = -hinge * side * Math.PI / 2;
        const leaf = new THREE.Mesh(new THREE.BoxGeometry(leafW, height - frameThick, 0.04), doorMat);
        leaf.position.y = -frameThick / 2;
        leaf.position.x = -hinge * leafW / 2;
        addHandles(leaf, -hinge);
        pivot.add(leaf);
        groupObj.add(pivot);
      }
    } else if (!op.includes('SLIDING')) {
      const swing = openingSwing(op, (item as any).geom.swing);
      const isRight = swing === 'right';
      const side = Number((item as any).geom.side ?? 1) >= 0 ? 1 : -1;
      const angleOpen = (isRight ? -1 : 1) * side * Math.PI / 2;
      const pivot = new THREE.Group();
      pivot.position.x = isRight ? width / 2 - frameThick : -width / 2 + frameThick;
      pivot.name = 'opening-panel';
      pivot.rotation.y = angleOpen;

      const leafW = width - frameThick * 2;
      const leaf = new THREE.Mesh(new THREE.BoxGeometry(leafW, height - frameThick, 0.04), doorMat);
      leaf.position.y = -frameThick / 2;
      leaf.position.x = isRight ? -leafW / 2 : leafW / 2;
      pivot.add(leaf);

      addHandles(leaf, isRight ? -1 : 1);
      groupObj.add(pivot);
    } else {
      // Porte coulissante
      const leafW = width - frameThick * 2;
      const leaf = new THREE.Mesh(new THREE.BoxGeometry(leafW, height - frameThick, 0.04), doorMat);
      groupObj.add(leaf);
    }
  }

  return groupObj;
}
