import {test} from 'node:test';
import assert from 'node:assert/strict';
import {accountCoverage} from '../src/coverage.mjs';
const start='2026-11-04T22:00:00Z',end='2026-11-05T06:00:00Z';
const options={facilityId:'A',role:'DUTY',start,end,openShiftGraceMinutes:60};
const req={facility_id:'A',duty_role_title:'DUTY',effective_from:start,effective_until:end,required_count:1};
const shift=(extra={})=>({id:'shift-1',scheduled_start:start,scheduled_end:end,facility_id:'A',duty_role_title:'DUTY',staff_user_id:'S1',clock_in_time:start,clock_out_time:end,breaks:[],...extra});
test('Coverage: overnight unpaid and paid breaks affect coverage separately from payroll',()=>{
 const s=shift({breaks:[{started_at:'2026-11-05T00:00Z',ended_at:'2026-11-05T00:30Z',is_paid:false},{started_at:'2026-11-05T02:00Z',ended_at:'2026-11-05T02:15Z',is_paid:true}]});
 const result=accountCoverage({...options,requirements:[req],shifts:[s]});
 assert.equal(result.gap_minutes,45);assert.equal(result.paid_minutes.S1,450);assert.equal(result.available_minutes.S1,435);assert.equal(result.unknown_minutes,0);
});
test('Coverage: overlapping breaks union, clip to shift and deduplicate same employee',()=>{
 const s=shift({breaks:[{started_at:'2026-11-05T00:00Z',ended_at:'2026-11-05T01:00Z',is_paid:false},{started_at:'2026-11-05T00:30Z',ended_at:'2026-11-05T02:00Z',is_paid:false},{started_at:'2026-11-05T05:30Z',ended_at:'2026-11-05T08:00Z',is_paid:false}]});
 const r=accountCoverage({...options,requirements:[{...req,required_count:2}],shifts:[s,s]});
 assert.equal(r.paid_minutes.S1,330);assert.equal(r.available_minutes.S1,330);assert.equal(r.gap_minutes,480);assert.ok(r.intervals.every(x=>x.actual<=1));
});
test('Coverage: replacement staff cover break; roster without clock-in and other facility do not count',()=>{
 const breaks=[{started_at:'2026-11-05T00:00Z',ended_at:'2026-11-05T01:00Z',is_paid:true}];
 const shifts=[shift({breaks}),shift({staff_user_id:'S2',clock_in_time:'2026-11-05T00:00Z',clock_out_time:'2026-11-05T01:00Z'}),shift({staff_user_id:'S3',clock_in_time:null}),shift({facility_id:'B'})];
 assert.equal(accountCoverage({...options,requirements:[req],shifts}).gap_minutes,0);
});
test('Coverage: unconfigured intervals UNKNOWN, explicit zero covered, conflicting requirements rejected',()=>{
 assert.equal(accountCoverage({...options}).unknown_minutes,480);
 assert.equal(accountCoverage({...options,requirements:[{...req,required_count:0}]}).gap_minutes,0);
 assert.throws(()=>accountCoverage({...options,requirements:[req,{...req,required_count:2}]}),/Conflicting/);
 const r=accountCoverage({...options,requirements:[{...req,effective_from:'2026-11-05T00:00Z'}]});assert.equal(r.unknown_minutes,120);assert.equal(r.gap_minutes,360);
});
test('Coverage: DST fall-back is elapsed UTC time, not wall clock subtraction',()=>{
 const start='2026-11-01T00:00:00-04:00',end='2026-11-01T04:00:00-05:00';
 const r=accountCoverage({...options,start,end,shifts:[shift({scheduled_start:start,scheduled_end:end,clock_in_time:start,clock_out_time:end})]});
 assert.equal(r.paid_minutes.S1,300);
 assert.equal(r.available_minutes.S1,300);
});

test('N2: a days-late clock-out cannot turn an intervening night into covered time', () => {
 const old = shift({
  scheduled_start:'2026-11-01T22:00Z', scheduled_end:'2026-11-02T06:00Z',
  clock_in_time:'2026-11-01T22:00Z', clock_out_time:null,
 });
 const evaluate = s => accountCoverage({...options, requirements:[req], shifts:[s]});
 const closed = evaluate({...old, clock_out_time:'2026-11-05T08:00Z'});
 assert.deepEqual(closed.intervals, evaluate(old).intervals);
 assert.equal(closed.unknown_minutes, 480);
 assert.equal(closed.available_minutes.S1, 0);
});

test('N2: a late endpoint leaves uncertainty until clock-out and permits independent coverage', () => {
 const late = shift({scheduled_end:'2026-11-05T01:00Z', clock_out_time:'2026-11-05T04:00Z'});
 const result = accountCoverage({...options, requirements:[req], shifts:[late]});
 assert.deepEqual(result.intervals.map(i => [i.status, i.minutes]), [
  ['COVERED', 240], ['UNKNOWN', 120], ['GAP', 120],
 ]);
 assert.equal(result.available_minutes.S1, 240);
 assert.equal(result.paid_minutes.S1, 360);
 const replacement = shift({staff_user_id:'S2', clock_in_time:'2026-11-05T02:00Z'});
 const staffed = accountCoverage({...options, requirements:[req], shifts:[late, replacement]});
 assert.ok(staffed.intervals.every(i => i.status === 'COVERED'));
});

test('N2: a clock-out cannot validate an old clock-in against a relabeled schedule', () => {
 const stale = shift({clock_in_time:'2026-11-01T22:00Z', clock_out_time:end});
 const result = accountCoverage({...options, requirements:[req], shifts:[stale]});
 assert.equal(result.unknown_minutes, 480);
 assert.equal(result.available_minutes.S1, 0);
});
test('Coverage: open shift and open break clipped to observation end; invalid input rejected',()=>{
 const r=accountCoverage({...options,requirements:[req],shifts:[shift({clock_out_time:null,breaks:[{started_at:'2026-11-05T05:00Z',ended_at:null,is_paid:false}]})]});assert.equal(r.paid_minutes.S1,420);assert.equal(r.gap_minutes,60);
 assert.throws(()=>accountCoverage({...options,start:'2026-11-04T22:00:00'}),/Timezone/);
 assert.throws(()=>accountCoverage({...options,shifts:[shift({clock_out_time:'2026-11-04T20:00Z'})]}),/precedes/);
});
test('Coverage: future open shifts, breaks and requirements do not corrupt a historical window',()=>{
 const r=accountCoverage({...options,shifts:[shift({staff_user_id:'FUTURE',clock_in_time:'2026-11-06T00:00Z',clock_out_time:null}),shift({breaks:[{started_at:'2026-11-06T00:00Z',ended_at:null,is_paid:false}]})],requirements:[req,{...req,effective_from:'2026-11-06T00:00Z',effective_until:null,required_count:2}]});
 assert.equal(r.gap_minutes,0);assert.equal(r.paid_minutes.S1,480);assert.equal(r.paid_minutes.FUTURE,undefined);
});
