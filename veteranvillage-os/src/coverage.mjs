const instant = value => {
  if (typeof value !== 'string' || !/(?:Z|[+-]\d\d:\d\d)$/.test(value)) throw Error('Timezone-qualified instant required');
  const ms = Date.parse(value); if (!Number.isFinite(ms)) throw Error('Invalid instant'); return ms;
};
function range(start,end) { const a=instant(start),b=instant(end); if(b<=a)throw Error('Invalid interval'); return [a,b]; }
function union(intervals) {
  const result=[];
  for(const [a,b] of intervals.sort((a,b)=>a[0]-b[0])) {
    const last=result.at(-1); if(last && a<=last[1])last[1]=Math.max(last[1],b);else result.push([a,b]);
  }
  return result;
}
function subtract(intervals,breaks) {
  let result=intervals;
  for(const [x,y] of union(breaks)) result=result.flatMap(([a,b])=> y<=a||x>=b?[[a,b]]:[[a,Math.max(a,x)],[Math.min(b,y),b]].filter(([s,e])=>e>s));
  return result;
}
const minutes = intervals => union(intervals).reduce((sum,[a,b])=>sum+(b-a)/60000,0);
export function accountCoverage({facilityId, role, start, end, shifts=[], requirements=[],openShiftGraceMinutes}) {
  if(!Number.isInteger(openShiftGraceMinutes)||openShiftGraceMinutes<0||openShiftGraceMinutes>120)throw Error('Explicit facility open-shift grace (0..120 minutes) required');
  const [from,to]=range(start,end), staff=new Map(), paid=new Map(),stale=[];
  const clip=([a,b])=>[Math.max(a,from),Math.min(b,to)];
  for(const s of shifts) {
    if(s.facility_id!==facilityId || s.duty_role_title!==role || s.clock_in_time==null)continue;
    if(!s.staff_user_id)throw Error('Staff identity required');
    if(!s.id||!s.scheduled_start||!s.scheduled_end)throw Error('Clock must belong to a scheduled shift');
    const [scheduledStart,scheduledEnd]=range(s.scheduled_start,s.scheduled_end);
    if(scheduledEnd-scheduledStart>24*60*60000)throw Error('Scheduled shift exceeds 24 hours');
    const a = instant(s.clock_in_time);
    const open = s.clock_out_time == null;
    const recordedEnd = open ? to : instant(s.clock_out_time);
    if (!open && recordedEnd < a) throw Error('Clock-out precedes clock-in');
    const grace = openShiftGraceMinutes * 60000;
    const expiry = scheduledEnd + grace;
    const scheduleMismatch = a < scheduledStart - grace;
    // A late clock-out records an endpoint but does not verify continuous presence.
    const coverageEnd = scheduleMismatch ? a : Math.min(recordedEnd, expiry);
    const uncertain = clip([Math.max(a, coverageEnd), recordedEnd]);
    if (uncertain[1] > uncertain[0]) stale.push(uncertain);
    if (open && coverageEnd <= a) continue;
    const coverageWork = [clip([a, coverageEnd])].filter(([x,y]) => y > x);
    const paidEnd = open ? coverageEnd : recordedEnd;
    const paidWork = [clip([a, paidEnd])].filter(([x,y]) => y > x);
    const breaks=[], unpaid=[];
    for(const br of s.breaks??[]) {
      if(typeof br.is_paid!=='boolean')throw Error('Break paid status required');
      const x=instant(br.started_at),y=br.ended_at==null?to:instant(br.ended_at);
      if(br.ended_at==null&&x>=to)continue;
      if(y<x)throw Error('Break end precedes start');
      breaks.push([x,y]); if(!br.is_paid)unpaid.push([x,y]);
    }
    staff.set(s.staff_user_id,[...(staff.get(s.staff_user_id)??[]),...subtract(coverageWork,breaks)]);
    paid.set(s.staff_user_id,[...(paid.get(s.staff_user_id)??[]),...subtract(paidWork,unpaid)]);
  }
  for(const [id,ints]of staff)staff.set(id,union(ints));
  const req=requirements.filter(r=>r.facility_id===facilityId&&r.duty_role_title===role).map(r=>{
    if(!Number.isInteger(r.required_count)||r.required_count<0)throw Error('Invalid coverage count');
    const a=instant(r.effective_from),b=r.effective_until==null?Infinity:instant(r.effective_until);
    if(b<=a)throw Error('Invalid requirement interval');return{a,b,count:r.required_count};
  });
  const points=[...new Set([from,to,...stale.flat(),...[...staff.values()].flat(2),...req.flatMap(r=>[r.a,r.b])].filter(x=>x>=from&&x<=to))].sort((a,b)=>a-b);
  const intervals=[];
  for(let i=0;i<points.length-1;i++){
    const a=points[i],b=points[i+1],configured=req.filter(r=>r.a<=a&&r.b>=b);
    const counts=new Set(configured.map(r=>r.count));
    if(counts.size>1)throw Error('Conflicting coverage requirements');
    const required=configured[0]?.count??null;
    const actual=[...staff.values()].filter(ints=>ints.some(([x,y])=>x<=a&&y>=b)).length;
    const uncertain=stale.some(([x,y])=>x<=a&&y>=b);
    intervals.push({start:new Date(a).toISOString(),end:new Date(b).toISOString(),required,actual,status:required===null?'UNKNOWN':actual>=required?'COVERED':uncertain?'UNKNOWN':'GAP',stale_open_clock:uncertain,minutes:(b-a)/60000});
  }
  return {intervals,paid_minutes:Object.fromEntries([...paid].map(([id,ints])=>[id,minutes(ints)])),available_minutes:Object.fromEntries([...staff].map(([id,ints])=>[id,minutes(ints)])),gap_minutes:intervals.filter(x=>x.status==='GAP').reduce((n,x)=>n+x.minutes,0),unknown_minutes:intervals.filter(x=>x.status==='UNKNOWN').reduce((n,x)=>n+x.minutes,0)};
}
