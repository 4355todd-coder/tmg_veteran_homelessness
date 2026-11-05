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
export function accountCoverage({facilityId, role, start, end, shifts=[], requirements=[]}) {
  const [from,to]=range(start,end), staff=new Map(), paid=new Map();
  const clip=([a,b])=>[Math.max(a,from),Math.min(b,to)];
  for(const s of shifts) {
    if(s.facility_id!==facilityId || s.duty_role_title!==role || s.clock_in_time==null)continue;
    if(!s.staff_user_id)throw Error('Staff identity required');
    const a=instant(s.clock_in_time), b=s.clock_out_time==null?to:instant(s.clock_out_time);
    if(s.clock_out_time==null&&a>=to)continue;
    if(b<a)throw Error('Clock-out precedes clock-in');
    const work=[clip([a,b])].filter(([x,y])=>y>x), breaks=[], unpaid=[];
    for(const br of s.breaks??[]) {
      if(typeof br.is_paid!=='boolean')throw Error('Break paid status required');
      const x=instant(br.started_at),y=br.ended_at==null?to:instant(br.ended_at);
      if(br.ended_at==null&&x>=to)continue;
      if(y<x)throw Error('Break end precedes start');
      breaks.push([x,y]); if(!br.is_paid)unpaid.push([x,y]);
    }
    staff.set(s.staff_user_id,[...(staff.get(s.staff_user_id)??[]),...subtract(work,breaks)]);
    paid.set(s.staff_user_id,[...(paid.get(s.staff_user_id)??[]),...subtract(work,unpaid)]);
  }
  for(const [id,ints]of staff)staff.set(id,union(ints));
  const req=requirements.filter(r=>r.facility_id===facilityId&&r.duty_role_title===role).map(r=>{
    if(!Number.isInteger(r.required_count)||r.required_count<0)throw Error('Invalid coverage count');
    const a=instant(r.effective_from),b=r.effective_until==null?Infinity:instant(r.effective_until);
    if(b<=a)throw Error('Invalid requirement interval');return{a,b,count:r.required_count};
  });
  const points=[...new Set([from,to,...[...staff.values()].flat(2),...req.flatMap(r=>[r.a,r.b])].filter(x=>x>=from&&x<=to))].sort((a,b)=>a-b);
  const intervals=[];
  for(let i=0;i<points.length-1;i++){
    const a=points[i],b=points[i+1],configured=req.filter(r=>r.a<=a&&r.b>=b);
    const counts=new Set(configured.map(r=>r.count));
    if(counts.size>1)throw Error('Conflicting coverage requirements');
    const required=configured[0]?.count??null;
    const actual=[...staff.values()].filter(ints=>ints.some(([x,y])=>x<=a&&y>=b)).length;
    intervals.push({start:new Date(a).toISOString(),end:new Date(b).toISOString(),required,actual,status:required===null?'UNKNOWN':actual<required?'GAP':'COVERED',minutes:(b-a)/60000});
  }
  return {intervals,paid_minutes:Object.fromEntries([...paid].map(([id,ints])=>[id,minutes(ints)])),available_minutes:Object.fromEntries([...staff].map(([id,ints])=>[id,minutes(ints)])),gap_minutes:intervals.filter(x=>x.status==='GAP').reduce((n,x)=>n+x.minutes,0),unknown_minutes:intervals.filter(x=>x.status==='UNKNOWN').reduce((n,x)=>n+x.minutes,0)};
}
