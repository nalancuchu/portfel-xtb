const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const source = fs.readFileSync(__dirname + '/app.js', 'utf8')
const compute = vm.runInNewContext(source.split('function render(')[0] + '\ncompute')
const days = ['2025-12-30','2026-11-30','2026-12-23','2026-12-24','2026-12-28','2026-12-29','2026-12-30']
const quote = {currency:'USD', prices:Object.fromEntries(days.map(day=>[day,100]))}
const feed = {data:{'A.US':quote,'B.US':quote}}
const d = days.at(-1)
const p = {
 date:d,positions:{},
 lots:[['A.US',1,days[0],null],['A.US',2,d,null],['B.US',1,d,d]],
 flows:[
  [days[0],100,true],[days[0],-100,false,'A.US',true],
  [d,300,true],[d,-200,false,'A.US',true],
  [d,-100,false,'B.US',true],[d,125,false,'B.US',false],
  [d,4,false,'B.US',false],[d,-1,false,'B.US',false],[d,-2,false,'B.US',false],
  [d,-20,true]
 ]
}
const result = compute(p,feed,false)
assert.equal(result.lines.length,2)
for(const [i,period] of result.periods.entries()){
 assert.equal(result.lines[0].changes[i].delta,0,'Flat price and additional purchase')
 assert.equal(result.lines[1].changes[i].delta,26,'Round trip, dividend, tax and fee')
 assert.equal(result.lines[1].changes[i].pct,26)
 assert.equal(period.delta,26,'Exclude deposits and withdrawals')
}
assert.equal(compute(p,feed,true).periods[4].delta,0)
