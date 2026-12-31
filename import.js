async function readXtb(file){
 if(file.size>15e6)throw Error('Limit pliku to 15 MB.')
 const b=await file.arrayBuffer(), v=new DataView(b), u=i=>v.getUint16(i,true), n=i=>v.getUint32(i,true)
 const files=new Map(), dec=new TextDecoder()
 let p=b.byteLength-22
 while(p>=0&&n(p)!==0x06054b50)p--
 if(p<0)throw Error('Oczekiwano pliku XLSX.')
 let count=u(p+10),budget=60000000
 p=n(p+16)
 for(let i=0;i<count;i++){
  if(n(p)!==0x02014b50)throw Error('Błąd katalogu XLSX.')
  let a=n(p+42),start=a+30+u(a+26)+u(a+28)
  files.set(dec.decode(b.slice(p+46,p+46+u(p+28))),[start,n(p+20),u(p+10)])
  p+=46+u(p+28)+u(p+30)+u(p+32)
 }
 async function xml(path){
  const [offset,len,method]=files.get('xl/'+path)||[]
  if(!len)throw Error('Niekompletny XLSX.')
  let stream=new Blob([b.slice(offset,offset+len)]).stream()
  if(method)stream=stream.pipeThrough(new DecompressionStream('deflate-raw'))
  const reader=stream.getReader(),chunks=[]
  while(true){
   const {done,value}=await reader.read()
   if(done)break
   if((budget-=value.length)<0)throw Error('Za duży arkusz.')
   chunks.push(value)
  }
  const raw=await new Blob(chunks).text()
  if(/<!DOCTYPE/i.test(raw))throw Error('Niedozwolony XML.')
  const doc=new DOMParser().parseFromString(raw,'application/xml')
  if(doc.querySelector('parsererror'))throw Error('Błędny XML.')
  return doc
 }
 const strings=files.has('xl/sharedStrings.xml')?Array.from((await xml('sharedStrings.xml')).querySelectorAll('si'),x=>x.textContent):[]
 const sheets=(await xml('workbook.xml')).querySelectorAll('sheet')
 const rels=(await xml('_rels/workbook.xml.rels')).querySelectorAll('Relationship')
 async function rows(name){
  const id=[...sheets].find(s=>s.getAttribute('name')===name)?.getAttribute('r:id')
  const target=[...rels].find(r=>r.getAttribute('Id')===id)?.getAttribute('Target')
  if(!target)throw Error('Brak arkusza '+name)
  return Array.from((await xml(target.replace(/^\/?xl\//,''))).querySelectorAll('sheetData row'),r=>{
   let row=[]
   for(const c of r.querySelectorAll('c')){
    const i=c.getAttribute('r').match(/^[A-Z]+/)[0].split('').reduce((s,k)=>s*26+k.charCodeAt(0)-64,0)-1
    const t=c.getAttribute('t'),val=c.querySelector('v')?.textContent
    row[i]=t==='s'?strings[val]:t==='inlineStr'?c.textContent:val
   }
   return row
  })
 }
 function day(x){
  if(!(x>30000&&x<80000))throw Error('Błędna data XTB.')
  return new Date((Math.floor(x)-25569)*86400000).toISOString().slice(0,10)
 }
 const open=await rows('Open Positions'), closed=await rows('Closed Positions'), cash=await rows('Cash Operations')
 function body(rows,key,index){
  const i=rows.findIndex(r=>r[index]===key)
  if(i<0)throw Error('Inny układ kolumn XTB.')
  return rows.slice(i+1).filter(r=>r[0]&&r[0]!=='Total')
 }
 const totals=open.filter(r=>r[1]==='Open position value')
 if(!totals.length||totals.some(r=>r[3]!=='USD'))throw Error('Wymagany rachunek USD.')
 const date=day(open.find(r=>r[0]==='Data as of report generated')?.[1])
 const positions={},lots=[],flows=[]
 for(const r of body(open,'Ticker',2)){
  const s=r[2]
  if(!/^[A-Z0-9.-]+\.US$/.test(s)||r[3]&&!['STOCK','ETF'].includes(r[3])||!(+r[5]>0))throw Error('Obsługiwane są otwarte akcje i ETF z rynku USA.')
  if(!r[4]){
   if(r[13]==null||r[13]===''||!Number.isFinite(+r[13]))throw Error('Brak wyniku netto '+s)
   const a=positions[s]??={name:r[1],qty:0,value:0,cost:0}
   a.cost+=+r[6]-Number(r[13])
   a.qty+=+r[5];a.value+=+r[6]
  }else if(r[4]==='BUY')lots.push([s,+r[5],day(r[9]),null,money(r[6])-money(r[13])])
  else throw Error('Nieobsługiwany typ pozycji.')
 }
 for(const [s,a] of Object.entries(positions)){
  if(!(Math.abs(a.qty-lots.filter(l=>l[0]===s).reduce((v,l)=>v+l[1],0))<.00001))throw Error('Niezgodny wolumen '+s)
 }
 if(!Object.keys(positions).length||!(Math.abs(Object.values(positions).reduce((v,a)=>v+a.value,0)-totals.reduce((v,r)=>v+Number(r[2]),0))<.05))throw Error('Sprawdź sumę otwartych pozycji.')
 for(const r of body(closed,'Ticker',1)){
  if(r[0]==='Profit/loss'&&!r[1])continue
  if(r[3]!=='BUY'||!(r[4]>0))throw Error('Inny format historii pozycji.')
  lots.push([r[1],+r[4],day(r[6]),day(r[8]),money(r[12]),money(r[11])])
 }
 function money(value){
  if(value==null||value===''||!Number.isFinite(+value))throw Error('Brak kwoty w historii pozycji XTB.')
  return +value
 }
 for(const r of body(cash,'Amount',5)){
  if(!Number.isFinite(+r[5]))throw Error('Błędna operacja.')
  const kind=/purchase|sale/i.test(r[0])?'trade':/tax|duty|fee|commission/i.test(r[0])?'fee':/dividend/i.test(r[0])?'dividend':'other'
  flows.push([day(r[4]),+r[5],/deposit|withdrawal/i.test(r[0]),r[2]||null,/purchase/i.test(r[0]),kind])
 }
 const balance=+cash.find(r=>r[0]==='Total')?.[5]
 if(!(Math.abs(flows.reduce((v,f)=>v+f[1],0)-balance)<.01))throw Error('Niezgodne saldo operacji.')
 return {date,positions,lots,flows,detailVersion:1}
}
