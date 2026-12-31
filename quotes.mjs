import fs from 'node:fs'
import crypto from 'node:crypto'
const local=process.argv.includes('--local')
const symbols=(local?fs.readFileSync('.local/list','utf8'):process.env.SYMBOLS).trim().split(/[\s,]+/)
const key=Buffer.from(local?JSON.parse(fs.readFileSync('Portfel.key'))[1]:process.env.FEED_KEY,'base64')
const fx={EUR:'EURUSD=X',GBP:'GBPUSD=X',SEK:'SEKUSD=X'}
const markets={US:'',UK:'.L',SE:'.ST',DE:'.DE',FR:'.PA',IT:'.MI'}
const data={},wait=ms=>new Promise(r=>setTimeout(r,ms))
async function quote(symbol){
 const [xtb,alias]=symbol.split(':')
 const market=xtb.split('.').pop()
 const ticker=alias||fx[xtb]||xtb.slice(0,-market.length-1).replaceAll('.','-')+markets[market]
 if(!/^[A-Z0-9.=-]{1,24}$/.test(ticker))return
 for(const host of ['query1','query2']){
  try{
   const url='https://'+host+'.finance.yahoo.com/v8/finance/chart/'+ticker+'?interval=1d&range=5y&events=splits'
   const r=await fetch(url,{headers:{'user-agent':'Mozilla/5.0'},signal:AbortSignal.timeout(12000)})
   if(!r.ok)throw Error()
   const {meta,timestamp,indicators,events}= (await r.json()).chart.result[0]
   const prices={},currency=meta.currency
   const date=t=>new Date(1000*t).toLocaleDateString('sv-SE',{timeZone:meta.exchangeTimezoneName})
   timestamp.forEach((t,i)=>{
    const price=indicators.quote[0].close[i]
    if(price>0)prices[date(t)]=+price.toFixed(5)
   })
   if(meta.regularMarketPrice>0)prices[date(meta.regularMarketTime)]=meta.regularMarketPrice
   if(!Object.keys(prices).length)throw Error()
   data[xtb]={currency,prices,time:meta.regularMarketTime,splits:Object.values(events?.splits||{}).map(e=>[date(e.date),e.numerator/e.denominator])}
   return
  }catch{await wait(500)}
 }
}
const queue=[...new Set([...symbols,...Object.keys(fx)])]
await Promise.all(Array.from({length:4},async()=>{
 while(queue.length){await quote(queue.shift());await wait(250)}
}))
if(local)console.log(symbols.filter(x=>!data[x.split(':')[0]]),Object.entries(data).filter(([k])=>k.endsWith('.US')).map(([k,v])=>Object.keys(v.prices).at(-1)).sort().slice(-3))
if(Object.keys(data).length<symbols.length*.75)throw Error('Zbyt mało notowań')
const iv=crypto.randomBytes(12),cipher=crypto.createCipheriv('aes-256-gcm',key,iv)
fs.writeFileSync('prices.bin',Buffer.concat([iv,cipher.update(JSON.stringify({data,stamp:Date.now()})),cipher.final(),cipher.getAuthTag()]))
