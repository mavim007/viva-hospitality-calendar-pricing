const test = require('node:test');
const assert = require('node:assert/strict');
const c = require('./calendar-boundary-merge');
const p = require('./price-schedule');
const row = (a,b,price=100,currency='EUR') => ({tarih1:a,tarih2:b,fiyat:price,paraBirimi:currency});
const r = (a,b,price=100) => row('2030-04-'+a,'2030-04-'+b,price);
test('English month labels',()=>assert.equal(c.monthNumber('April'),4));
test('Turkish month labels',()=>assert.equal(c.monthNumber('Ağustos'),8));
test('Invalid month rejected',()=>assert.equal(c.monthNumber(13),null));
test('Timestamp seconds and milliseconds agree',()=>{const ms=Date.UTC(2030,5,1);assert.equal(c.calendarYearFromSourceTimestamp(ms),2030);assert.equal(c.calendarYearFromSourceTimestamp(ms/1000),2030);});
test('Invalid timestamp rejected',()=>assert.equal(c.calendarYearFromSourceTimestamp(-1),null));
test('Incomplete calendar rejected',()=>assert.equal(c.mergeCalendarBoundaryGroups([]).ok,false));
function annualGroups(year){
  return Array.from({length:4},(_,g)=>{
    const months=Array.from({length:3},(_,i)=>{
      const m=g*3+i+1;
      return {month_number:m,day_one_weekday:new Date(Date.UTC(year,m-1,1)).getUTCDay()||7,boundaries:m===4?[{day:3,shape:'slash',confidence:.99,occupied_before:false,occupied_after:true},{day:8,shape:'slash',confidence:.99,occupied_before:true,occupied_after:false}]:[]};
    });
    const count=months.reduce((n,m)=>n+m.boundaries.length,0);
    return {expectedMonths:months.map(m=>m.month_number),result:{layout_supported:true,all_boundaries_complete:true,months,boundary_count_detected:count,boundary_count_extracted:count}};
  });
}
test('Complete calendar yields booking boundaries',()=>{const result=c.mergeCalendarBoundaryGroups(annualGroups(2030),{sourceYear:2030});assert.equal(result.ok,true);assert.equal(result.ranges[0].baslangic,'2030-04-03');assert.equal(result.ranges[0].bitis,'2030-04-08');});
test('Conflicting declared year rejected',()=>assert.equal(c.mergeCalendarBoundaryGroups(annualGroups(2030),{sourceYear:2030,declaredYear:2031}).ok,false));
test('Boundary counts must match',()=>{const groups=annualGroups(2030);groups[0].result.boundary_count_detected=5;assert.equal(c.mergeCalendarBoundaryGroups(groups,{sourceYear:2030}).ok,false);});
test('Leap day validation',()=>{assert.equal(p.isValidIsoDate('2032-02-29'),true);assert.equal(p.isValidIsoDate('2031-02-29'),false);});
test('Date arithmetic crosses month',()=>assert.equal(p.addDays('2030-04-30',1),'2030-05-01'));
test('Price schedule validates',()=>assert.equal(p.validateSchedule([r('01','10')]).ok,true));
test('Reversed dates rejected',()=>assert.equal(p.validateSchedule([r('10','01')]).ok,false));
test('Nonpositive rates rejected',()=>assert.equal(p.validateSchedule([r('01','10',0)]).ok,false));
test('Shared date belongs to preceding period',()=>{const result=p.normalizeSharedBoundaryOverlaps([r('01','10'),r('10','20',120)]);assert.equal(result.periods[1].tarih1,'2030-04-11');assert.equal(p.validateSchedule(result.periods).ok,true);});
test('Multi-day overlap not silently removed',()=>{const result=p.normalizeSharedBoundaryOverlaps([r('01','12'),r('10','20')]);assert.equal(p.validateSchedule(result.periods).ok,false);});
test('One-day gap within a month is reported',()=>{const result=p.normalizeSeasonPeriodGaps([r('01','10'),r('12','20')]);assert.equal(result.periods[1].tarih1,'2030-04-11');assert.equal(result.adjustments.length,1);});
test('Covered days split the remaining period',()=>{const result=p.subtractCoveredPeriods([r('01','20')],[r('05','08')]);assert.deepEqual(result.map(x=>[x.tarih1,x.tarih2]),[['2030-04-01','2030-04-04'],['2030-04-09','2030-04-20']]);});
test('Equal adjacent new rates coalesce',()=>assert.equal(p.coalesceAdjacentEqualPriceRows([r('01','10'),r('11','20')]).rows.length,1));
test('Rate override preserves both outer segments',()=>{const result=p.applyPricePeriod([r('01','20')],r('05','08',150));assert.equal(result.length,3);assert.deepEqual(result.map(x=>x.fiyat),[100,150,100]);});
test('Currency overlap rejected',()=>assert.throws(()=>p.applyPricePeriod([r('01','20')],row('2030-04-05','2030-04-08',100,'USD')),/currency_overlap/));
test('Currency validation rejects unknown code',()=>assert.equal(p.validateSchedule([row('2030-04-01','2030-04-10',100,'XYZ')]).ok,false));
test('TRY minimum is optional and configurable',()=>{const rows=[row('2030-04-01','2030-04-10',50,'TRY')];assert.equal(p.validateSchedule(rows).ok,true);assert.equal(p.validateSchedule(rows,{minimumTryPrice:100}).ok,false);});
test('TRY whole-lira adapter preserves input',()=>{const rows=[row('2030-04-01','2030-04-10',123.6,'TRY')];assert.equal(p.siteCompatiblePriceRows(rows).rows[0].fiyat,124);assert.equal(rows[0].fiyat,123.6);});
test('Cross-year coverage',()=>assert.deepEqual(p.yearsCoveredByPricePeriod(row('2030-12-31','2031-01-02')),[2030,2031]));