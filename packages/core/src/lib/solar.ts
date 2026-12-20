const rad = Math.PI / 180;
export const wrapAngle = (degrees: number) => ((degrees % 360) + 360) % 360;

// Clockwise from plan +Y (screen up) to geographic north.
export function northAngle(x: number, y: number) {
  return wrapAngle(Math.atan2(x, y) / rad);
}

export function northVector(degrees: number) {
  return [Math.sin(degrees * rad), Math.cos(degrees * rad)] as const;
}

// NOAA fractional-year approximation, https://gml.noaa.gov/grad/solcalc/solareqns.PDF
export function solarPosition(instant: Date, lat: number, lon: number, rotation: number) {
  const year = instant.getUTCFullYear();
  const start = Date.UTC(year, 0, 1);
  const duration = Date.UTC(year + 1, 0, 1) - start;
  const g = 2 * Math.PI * (instant.getTime() - start - 43200000) / duration;
  const { sin, cos } = Math;
  const correction = 229.18 * (.000075 + .001868*cos(g) - .032077*sin(g)
    - .014615*cos(2*g) - .040849*sin(2*g));
  const decl = .006918 - .399912*cos(g) + .070257*sin(g) - .006758*cos(2*g)
    + .000907*sin(2*g) - .002697*cos(3*g) + .00148*sin(3*g);
  const minutes = instant.getUTCHours()*60 + instant.getUTCMinutes();
  const hour = ((minutes + correction)/4 + lon - 180)*rad;
  const phi = lat*rad;
  const east = -cos(decl)*sin(hour);
  const north = cos(phi)*sin(decl) - sin(phi)*cos(decl)*cos(hour);
  const up = sin(phi)*sin(decl) + cos(phi)*cos(decl)*cos(hour);
  const [s,c] = northVector(rotation);
  return {
    azimuth: northAngle(east,north),
    altitude: Math.atan2(up,Math.hypot(north,east))/rad,
    // Plan (x,y) maps to Three.js (x,height,-y).
    direction: [east*c + north*s, up, east*s - north*c] as [number,number,number],
  };
}
export type SunPosition = ReturnType<typeof solarPosition>;
