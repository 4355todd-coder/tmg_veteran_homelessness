// Reconstruct actual times from immutable events; corrections never mutate originals.
export function projectClockEvents(shift,events){
 const rows=events.filter(e=>e.facility_id===shift.facility_id&&e.shift_id===shift.id).sort((a,b)=>BigInt(a.event_number)<BigInt(b.event_number)?-1:1);
 const originals=new Map(),numbers=new Set();
 for(const e of rows){
  if(numbers.has(String(e.event_number)))throw Error('Duplicate clock event order');numbers.add(String(e.event_number));
  if(e.staff_user_id!==shift.staff_user_id)throw Error('Clock event staff mismatch');
  if(e.event_type==='CORRECTION'){
   const target=originals.get(e.correction_of);if(!target||target.event_type==='CORRECTION'||e.recorded_by===e.staff_user_id)throw Error('Invalid supervisor correction');
   target.effective_at=e.effective_at;
  }else{
   if(originals.has(e.id))throw Error('Duplicate clock event');originals.set(e.id,{...e});
  }
 }
 const result={...shift,clock_in_time:null,clock_out_time:null,breaks:[]};let previous=-Infinity,open=null;
 for(const e of originals.values()){
  if(typeof e.effective_at!=='string'||!/(?:Z|[+-]\d\d:\d\d)$/.test(e.effective_at))throw Error('Timezone-qualified clock event required');
  const ms=Date.parse(e.effective_at);if(!Number.isFinite(ms)||ms<previous)throw Error('Inconsistent clock event chronology');previous=ms;
  if(e.event_type==='CLOCK_IN'){
   if(result.clock_in_time!==null)throw Error('Duplicate clock-in');result.clock_in_time=e.effective_at;
  }else if(e.event_type==='CLOCK_OUT'){
   if(!result.clock_in_time||result.clock_out_time||open)throw Error('Unbalanced clock-out');result.clock_out_time=e.effective_at;
  }else if(e.event_type==='BREAK_START'){
   if(!result.clock_in_time||result.clock_out_time||open||typeof e.is_paid!=='boolean')throw Error('Unbalanced break start');open={started_at:e.effective_at,ended_at:null,is_paid:e.is_paid};result.breaks.push(open);
  }else if(e.event_type==='BREAK_END'){
   if(!open||result.clock_out_time)throw Error('Unbalanced break end');open.ended_at=e.effective_at;open=null;
  }else throw Error('Unknown clock event type');
 }
 return result;
}
