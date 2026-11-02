export function capitalReportEnd(period:string):string|null {
  if (/^\d{4}$/.test(period)) return `${period}-12-31`;
  const match=/^FY(\d{4})-(\d{2})$/.exec(period);
  if (!match) return null;
  const year=Number(match[1]), month=Number(match[2]);
  if (month<1||month>12) return null;
  return new Date(Date.UTC(year,month,0)).toISOString().slice(0,10);
}
export function capitalDateInRange(date:string|null,from:string,to:string):boolean {
  return Boolean(date && date>=from && date<=to);
}
