import { describe, expect, it } from 'vitest';
import {
  alignCapture, captureQuality, planToTracking, projectToImage, surfacesSeen, trackingToPlan, uprightTurn,
  type CaptureAlignment, type PosedImage, type RoomCapture, type Vec2, type Vec3,
} from '@skaitch/core/survey/capture';
import { captureInRoom, readCapture } from '@skaitch/core/survey/captureRoom';
import { addRectangleRoom, deleteRoomCapture, newSurvey, setRoomCapture, setWallLength } from '@skaitch/core/survey/edit';
import { readSurveyFile, surveyDocuments, withoutCaptures, writeSurveyFile } from '@skaitch/core/survey/surveyFile';

const polygon: Vec2[] = [[0, 0], [4, 0], [4, 3], [0, 3]];
const walls = [0, 1, 2, 3].map(i => ({ id: `w${i}`, from: i, to: (i + 1) % 4, label: `P${i + 1}` }));
const room = { polygon, walls, ceilingHeight_m: 2.5 };
/** An arbitrary tracking space: heading 40°, origin elsewhere, floor 1.4 m below the phone's start. */
const truth: CaptureAlignment = { angle: (40 * Math.PI) / 180, tx: 1.2, ty: -0.7, floorY: -1.4 };

/** Camera at a plan point, level, looking along a plan heading (radians). */
function camera(at: Vec2, height: number, heading: number, al = truth): PosedImage {
  const yaw = heading + al.angle - Math.PI / 2; // looking along -Z means plan heading 90°
  return {
    file: 'x.jpg', t: 0, position: planToTracking(al, at, height), rotation: [0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)],
    focal: [1400, 1400], principal: [960, 540], size: [1920, 1080], blurPx: 0, anchors: [[0, 0, 0], [0, 0, 0]],
  };
}
const aim = (i: number): Vec3 => planToTracking(truth, polygon[i]);

describe('capture alignment', () => {
  it('recovers the room from two aimed corners, in either order', () => {
    for (const [i, j] of [[0, 1], [2, 0], [3, 1]]) {
      const al = alignCapture([polygon[i], polygon[j]], [aim(i), aim(j)]);
      for (const p of polygon) planToTracking(al, p, 1).forEach((v, k) => expect(v).toBeCloseTo(planToTracking(truth, p, 1)[k], 9));
    }
  });
  it('is the inverse of trackingToPlan', () => {
    const [x, y, h] = trackingToPlan(truth, planToTracking(truth, [3, 2], 1.1));
    expect([x, y, h].map(v => +v.toFixed(9))).toEqual([3, 2, 1.1]);
  });
  it('does not mirror the room: north of an east-facing camera is on its left', () => {
    const al: CaptureAlignment = { angle: 0, tx: 0, ty: 0, floorY: 0 };
    const image = camera([1, 1.5], 1.5, 0, al);
    expect(projectToImage(image, planToTracking(al, [3, 2.5], 1.5))![0]).toBeLessThan(960);
    expect(projectToImage(image, planToTracking(al, [3, 1.5], 2.2))![1]).toBeLessThan(540);
    expect(projectToImage(image, planToTracking(al, [0, 1.5], 1.5))).toBeNull();
  });
  it('refuses two corners that are too close', () => {
    expect(() => alignCapture([[0, 0], [0, 0.05]], [[0, 0, 0], [1, 0, 0]])).toThrow();
  });
});

describe('surfaces seen', () => {
  it('names the wall in front of the camera', () => {
    ([[-Math.PI / 2, 'w0'], [0, 'w1'], [Math.PI / 2, 'w2'], [Math.PI, 'w3']] as const).forEach(([heading, id]) => {
      expect(surfacesSeen(camera([2, 1.5], 1.4, heading), room, truth)[0].surface).toEqual({ kind: 'wall', wallId: id });
    });
  });
  it('shares add up to 1 and include the floor', () => {
    const seen = surfacesSeen(camera([0.3, 1.5], 1, 0), room, truth);
    expect(seen.reduce((n, s) => n + s.share, 0)).toBeCloseTo(1);
    expect(seen.some(s => s.surface.kind === 'floor')).toBe(true);
  });
  it('stops at the nearest wall of an L-shaped room', () => {
    const L: Vec2[] = [[0, 0], [4, 0], [4, 2], [2, 2], [2, 4], [0, 4]];
    const l = { polygon: L, walls: L.map((_, i) => ({ id: `w${i}`, from: i, to: (i + 1) % 6, label: '' })), ceilingHeight_m: 2.5 };
    expect(surfacesSeen(camera([0.5, 3], 1.4, 0), l, truth)[0].surface).toEqual({ kind: 'wall', wallId: 'w3' });
  });
});

it('reports the distance error and the drift', () => {
  const capture = {
    ...room, corners: [0, 1], aims: [[0, 0, 0], [4.05, 0, 0]],
    returnAim: { aimed: [0.03, 0.2, 0.04], expected: [0, 0, 0] },
  } as unknown as RoomCapture;
  const q = captureQuality(capture);
  expect(q.difference_m).toBeCloseTo(0.05);
  expect(q.drift_m).toBeCloseTo(0.05);
});

it('turns an image upright, however the phone was held', () => {
  // Rolled about the viewing axis: a phone held upright stores its image lying on its side.
  for (const [roll, turn] of [[0, 0], [90, 270], [180, 180], [-90, 90]]) {
    const r = (roll * Math.PI) / 360, y = 0.4;
    const rotation: PosedImage['rotation'] = [Math.sin(y) * Math.sin(r), Math.sin(y) * Math.cos(r), Math.cos(y) * Math.sin(r), Math.cos(y) * Math.cos(r)];
    expect(uprightTurn({ rotation }), `roll ${roll}`).toBe(turn);
    // The ceiling is on the side that ends up on top.
    const image = { ...camera([2, 1.5], 1.4, 0), rotation, position: [0, 0, 0] as Vec3 };
    const ahead: Vec3 = [-Math.sin(2 * y) * 3, 1, -Math.cos(2 * y) * 3], [u, v] = projectToImage(image, ahead)!;
    const top = { 0: 540 - v, 90: 960 - u, 180: v - 540, 270: u - 960 }[turn as 0];
    expect(top, `roll ${roll}`).toBeGreaterThan(100);
  }
});

describe('capture in the survey', () => {
  function filmed(aimsAt: RoomCapture['aimsAt'] = ['floor', 'floor']) {
    const s = newSurvey('Maison');
    const r = addRectangleRoom(s, s.levels[0].id, 'Cuisine', 0, 0, 4, 3);
    const id = (n: number) => `${r.roomId}_w${n}`;
    const current = (survey: typeof r.survey) => survey.levels[0].rooms[0];
    const drawn = current(r.survey);
    const capture = {
      version: 1, surveyId: s.id, roomId: r.roomId, roomName: 'Cuisine', startedAt: '', polygon: drawn.polygon, openings: [], ceilingHeight_m: 2.5,
      walls: drawn.walls.map(w => ({ id: w.id, from: w.from, to: w.to, label: '' })), shapeResolved: true, ceilingMeasured: true,
      corners: [0, 3], cornerWalls: [[id(4), id(1)], [id(3), id(4)]], aims: [aim(0), aim(3)], aimsAt, trackingLosses: 0,
      images: [{ ...camera([2, 1.5], 1.4, 0), file: 'images/0001.jpg', anchors: [aim(0), aim(3)] }],
    } as RoomCapture;
    return { survey: r.survey, roomId: r.roomId, id, current, capture };
  }

  it('follows a corrected cote: the far wall moves, without filming again', () => {
    const { survey, roomId, id, current, capture } = filmed();
    const longer = setWallLength(setWallLength(survey, roomId, id(1), 4.2, 'laser'), roomId, id(3), 4.2, 'laser');
    const now = captureInRoom(capture, current(longer), 2.5);
    expect(now.current).toBe(true);
    const at = (c: RoomCapture) => projectToImage(c.images[0], planToTracking(alignCapture([c.polygon[c.corners[0]], c.polygon[c.corners[1]]], c.images[0].anchors), c.polygon[1]))![0];
    // Seen from 2 m, then 2.2 m: that corner comes closer to the middle of the image.
    expect(Math.abs(at(capture) - 960)).toBeCloseTo((1400 * 1.5) / 2, 0);
    expect(Math.abs(at(now) - 960)).toBeCloseTo((1400 * 1.5) / 2.2, 0);
  });

  it('lowers the floor when the ceiling was aimed at and proves higher', () => {
    const { survey, current, capture } = filmed(['ceiling', 'ceiling']);
    const now = captureInRoom(capture, { ...current(survey), ceilingHeight_m: 2.6 }, 2.5);
    expect(now.images[0].anchors[0][1]).toBeCloseTo(aim(0)[1] - 0.1);
    expect(captureInRoom(filmed().capture, { ...current(survey), ceilingHeight_m: 2.6 }, 2.5).images[0].anchors[0][1]).toBeCloseTo(aim(0)[1]);
  });

  it('keeps the room as filmed when an aimed corner no longer exists', () => {
    const { survey, current, capture } = filmed();
    const room = current(survey);
    expect(captureInRoom(capture, { ...room, walls: room.walls.filter(w => w !== room.walls[3]) }, 2.5)).toEqual({ ...capture, current: false });
  });

  it('reads the file of a session, trials included, and nothing else', () => {
    const { capture } = filmed();
    const bytes = (c: unknown) => new TextEncoder().encode(JSON.stringify(c));
    expect(readCapture(bytes(capture))).toEqual(capture);
    expect(readCapture(bytes({ ...capture, version: 0 }))).not.toBeNull();
    expect(readCapture(bytes({ ...capture, version: 2 }))).toBeNull();
    expect(readCapture(bytes({ ...capture, images: [{ ...capture.images[0], file: '../../x.jpg' }] }))).toBeNull();
    expect(readCapture(new Uint8Array([1, 2, 3]))).toBeNull();
  });

  it('travels as a reference, and leaves surveys without one readable by older versions', () => {
    const { survey, roomId } = filmed();
    const version = (s: typeof survey) => JSON.parse(new TextDecoder().decode(surveyDocuments(s, '0')['manifest.json'])).formatVersion;
    const attached = setRoomCapture(survey, roomId, { id: 'cap_1', startedAt: '2026-12-22', images: 3 });
    expect(version(attached)).toBe(10);
    expect(version(survey)).toBe(9);
    expect(version(withoutCaptures(attached))).toBe(9);
    // Its files are not in the archive: the survey is read all the same.
    expect(readSurveyFile(writeSurveyFile(attached, '0')).levels[0].rooms[0].capture?.sessions[0].id).toBe('cap_1');
    expect(deleteRoomCapture(attached, roomId).levels[0].rooms[0]).not.toHaveProperty('capture');
    expect(() => surveyDocuments(setRoomCapture(survey, roomId, { id: '../x', startedAt: '2026', images: 3 }), '0')).toThrow(/captation/);
  });
});
