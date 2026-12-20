// IFC compound angles use degrees, minutes, seconds and millionths of a second.
export function compoundAngle(degrees: number): string {
  const total = Math.round(Math.abs(degrees)*3_600_000_000);
  const parts = [Math.floor(total/3_600_000_000),Math.floor(total/60_000_000)%60,
    Math.floor(total/1_000_000)%60,total%1_000_000];
  return '('+parts.map(n=>degrees<0?-n:n).join(',')+')';
}

export function decimalAngle(parts: number[]) {
  // Accept older files where only the degree component carries the sign.
  const [d,m=0,s=0,us=0] = parts.map(Math.abs);
  return (parts.some(n=>n<0)?-1:1)*(d+m/60+s/3600+us/3_600_000_000);
}
