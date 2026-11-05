import{test}from'node:test';
import assert from'node:assert/strict';
import{projectClockEvents}from'../src/clock-events.mjs';
import{accountCoverage}from'../src/coverage.mjs';
const shift={id:'shift-1',facility_id:'A',staff_user_id:'S',duty_role_title:'DUTY',scheduled_start:'2026-11-04T22:00Z',scheduled_end:'2026-11-05T06:00Z'};
const event=(id,type,time,extra={})=>({id:String(id),event_number:String(id),shift_id:shift.id,facility_id:'A',staff_user_id:'S',recorded_by:'S',event_type:type,effective_at:time,...extra});
const run=events=>accountCoverage({facilityId:'A',role:'DUTY',start:shift.scheduled_start,end:shift.scheduled_end,openShiftGraceMinutes:60,shifts:[projectClockEvents(shift,events)],requirements:[{facility_id:'A',duty_role_title:'DUTY',effective_from:shift.scheduled_start,effective_until:shift.scheduled_end,required_count:1}]});
test('Clock history → overnight coverage: ordered break start/end produce 30-minute uncovered interval',()=>{
 const events=[event(1,'CLOCK_IN',shift.scheduled_start),event(2,'BREAK_START','2026-11-05T01:00Z',{is_paid:false}),event(3,'BREAK_END','2026-11-05T01:30Z'),event(4,'CLOCK_OUT',shift.scheduled_end)];
 const result=run(events);assert.equal(result.gap_minutes,30);assert.equal(result.paid_minutes.S,450);assert.equal(result.unknown_minutes,0);
});
test('Clock history: supervisor correction changes projection while original event remains intact',()=>{
 const original=event(1,'CLOCK_IN','2026-11-04T22:15Z'),end=event(2,'CLOCK_OUT',shift.scheduled_end);
 assert.equal(run([original,end]).gap_minutes,15);
 const correction=event(3,'CORRECTION',shift.scheduled_start,{recorded_by:'SUPERVISOR',correction_of:'1'});
 assert.equal(run([original,end,correction]).gap_minutes,0);assert.equal(original.effective_at,'2026-11-04T22:15Z');
});
test('Clock history: duplicate, unbalanced, self-corrected and timezone-less events fail closed',()=>{
 const start=event(1,'CLOCK_IN',shift.scheduled_start);
 for(const events of [[start,start],[event(1,'BREAK_END',shift.scheduled_start)],[start,event(2,'CORRECTION',shift.scheduled_start,{correction_of:'1'})],[event(1,'CLOCK_IN','2026-11-04T22:00:00')]])assert.throws(()=>projectClockEvents(shift,events));
});
