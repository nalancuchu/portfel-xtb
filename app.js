'use strict'
const $=id=>document.getElementById(id)
const labels=['1 dzień','3 dni','Tydzień','Miesiąc','Rok','Od początku']
const num=(n,signed=false,digits=2)=>Number.isFinite(n)?n.toLocaleString('pl-PL',{minimumFractionDigits:digits,maximumFractionDigits:digits,signDisplay:signed?'exceptZero':'auto'}):'—'
const color=n=>n>0?'up':n<0?'down':''
const fmt=d=>d?.split('-').reverse().join('.')||'—'
const sum=a=>a.reduce((s,n)=>s+n,0)
const change=(v,base)=>({delta:v-base,pct:base>0?(v/base-1)*100:NaN})
const percent=c=>Number.isFinite(c.pct)?num(c.pct,true)+'%':'—'
function el(tag,str,css=''){
 const e=document.createElement(tag);e.textContent=str;e.className=css;return e
}
let portfolio,initial,feed,feedKey,selected=0,sort=3,dir=-1,timer
async function decode(name,k){
 const res=await fetch(name+'.bin?v='+$('build').textContent,{cache:'no-store'})
 if(!res.ok)throw Error('Nie udało się pobrać danych.')
 const raw=new Uint8Array(await res.arrayBuffer())
 const bytes=Uint8Array.from(atob(k),x=>x.charCodeAt(0))
 const secret=await crypto.subtle.importKey('raw',bytes,'AES-GCM',false,['decrypt'])
 const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv:raw.slice(0,12)},secret,raw.slice(12))
 return JSON.parse(new TextDecoder().decode(plain))
}
function back(day,months,days=0){
 const d=new Date(day)
 const original=d.getUTCDate()
 d.setUTCDate(1);d.setUTCMonth(d.getUTCMonth()-months)
 const end=new Date(d);end.setUTCMonth(end.getUTCMonth()+1,0)
 d.setUTCDate(Math.min(end.getUTCDate(),original)-days)
 return d.toISOString().slice(0,10)
}
function valuation(p,feed,fixed){
 const {data}=feed
 const calendar=[...new Set(Object.keys(data).filter(s=>s.endsWith('.US')).flatMap(s=>Object.keys(data[s].prices)))].sort()
 const today=calendar.at(-1)
 if(!today)throw Error('Brak sesji USA.')
 const dates=[calendar.at(-2),calendar.at(-4),...[back(today,0,7),back(today,1),back(today,12)].map(d=>calendar.findLast(x=>x<=d))]
 const missing=new Set()
 function price(s,d){
  const q=data[s]
  let k=d
  for(let i=1;q&&!q.prices[k]&&i<=6;i++)k=back(d,0,i)
  if(!q?.prices[k]||(d===today&&s.endsWith('.US')&&d!==k)){missing.add(s);return NaN}
  const rate=q.currency==='USD'?1:q.currency==='GBp'?price('GBP',d)/100:['EUR','GBP','SEK'].includes(q.currency)?price(q.currency,d):NaN
  if(!Number.isFinite(rate))missing.add(s)
  return q.prices[k]*rate
 }
 function amounts(d){
  const a={}
  for(const [s,n,start,end] of p.lots){
   if(!fixed&&(start>d||end&&end<=d)||fixed&&end)continue
   const splits=(data[s]?.splits||[]).filter(([date])=>date>(end||p.date)).reduce((m,[,r])=>m*r,1)
   a[s]=(a[s]||0)+n*splits
  }
  return a
 }
 const cash=d=>sum(p.flows.filter(([t])=>t<=d).map(f=>f[1]))
 return {calendar,today,dates,price,amounts,cash,missing}
}
function historySeries(p,feed){
 const {calendar,today,dates,price,amounts,cash}=valuation(p,feed,false)
 const first=p.flows.reduce((d,[t])=>t<d?t:d,p.date)
 const transfers=p.flows.filter(f=>f[2])
 const points=calendar.filter(d=>d>=first).map(d=>{
  const asOf=d===today?p.date:d
  const value=cash(asOf)+sum(Object.entries(amounts(asOf)).map(([s,n])=>n*price(s,d)))
  const net=sum(transfers.filter(([t])=>t<=asOf).map(f=>f[1]))
  return {d,value,profit:value-net}
 })
 return {points,dates,first,truncated:first<calendar[0]}
}
function compute(p,feed,fixed){
 const {today,dates,price,amounts,cash,missing}=valuation(p,feed,fixed)
 const balance=cash(p.date)
 const now=amounts(p.date)
 const lines=Object.entries(now).map(([s,qty])=>({s,name:p.positions[s]?.name||s,qty,px:price(s,today),value:qty*price(s,today),changes:[]}))
 const total=balance+sum(lines.map(l=>l.value))
 const bySymbol=new Map(lines.map(l=>[l.s,l]))
 function includeClosed(s){
  if(bySymbol.has(s))return
  const line={s,name:'Sprzedane',qty:0,px:NaN,value:0,changes:[]}
  bySymbol.set(s,line)
  lines.push(line)
 }
 if(!fixed){
  for(const [s,,start,end] of p.lots)if(start<=p.date&&end>dates[4])includeClosed(s)
  for(const [t,,external,s] of p.flows)if(s&&!external&&t>dates[4]&&t<=p.date)includeClosed(s)
 }
 const periods=dates.map(d=>{
  const past=amounts(d)
  const opening=new Map(Object.entries(past).map(([s,n])=>[s,n*price(s,d)]))
  const base=(fixed?balance:cash(d))+sum([...opening.values()])
  const activity=new Map()
  if(!fixed)for(const [t,v,external,s,buy] of p.flows){
   if(!s||external||t<=d||t>p.date)continue
   const a=activity.get(s)??{cash:0,purchases:0}
   a.cash+=v
   if(buy)a.purchases-=v
   activity.set(s,a)
  }
  for(const l of lines){
   const start=opening.get(l.s)??0
   if(fixed){l.changes.push({...change(l.value,start),start});continue}
   const a=activity.get(l.s)
   // XTB records purchases as negative cash and sales as positive cash.
   const delta=l.value-start+(a?.cash??0)
   const basis=start+(a?.purchases??0)
   l.changes.push({delta,pct:basis>0?100*delta/basis:NaN,start})
  }
  const transfers=p.flows.filter(([t,,ext])=>ext&&t>d&&t<=p.date)
  const deposits=sum(transfers.map(([,v])=>Math.max(0,v)))
  const withdrawals=sum(transfers.map(([,v])=>Math.max(0,-v)))
  if(fixed)return {...change(total,base),d,base,deposits,withdrawals}
  const delta=total-base-deposits+withdrawals
  // Modified Dietz, with transfers booked at the end of each UTC day.
  const end=Date.parse(today>p.date?today:p.date)
  const capital=base+sum(transfers.map(([t,v])=>v*(end-Date.parse(t))/(end-Date.parse(d))))
  return {delta,pct:capital>0?100*delta/capital:NaN,d,base,deposits,withdrawals}
 })
 return {today,lines,total,periods,balance,missing}
}
function lifetime(p,total,lines){
 const bySymbol=new Map(lines.filter(l=>l.qty).map(l=>[l.s,{...l}]))
 let deposits=0,net=0,first
 for(const [d,amount,external,s,buy] of p.flows){
  if(!first||d<first)first=d
  if(external){
   net+=amount
   if(amount>0)deposits+=amount
   continue
  }
  if(!s)continue
  if(!bySymbol.has(s))bySymbol.set(s,{s,name:'Sprzedane',qty:0,value:0})
  const l=bySymbol.get(s)
  l.cash=(l.cash??0)+amount
  if(buy){
   l.paid=(l.paid??0)-amount
   if(!l.first||d<l.first)l.first=d
  }
 }
 for(const l of bySymbol.values()){
  l.cost=p.positions[l.s]?.cost
  l.open=change(l.value,l.cost)
  l.profit=change(l.value+l.cash+l.paid,l.paid)
 }
 return {d:first,delta:total-net,pct:deposits>0?(total-net)/deposits*100:NaN,base:0,deposits,withdrawals:deposits-net,rows:[...bySymbol.values()]}
}
function components(p,l,v,from){
 let realized=0,openingCost=0,dividend=0,fees=0,other=0
 for(const [s,,opened,closed,cost,profit] of p.lots){
  if(s!==l.s)continue
  if(closed&&closed>from&&closed<=p.date)realized+=profit
  if(opened<=from&&(!closed||closed>from))openingCost+=cost
 }
 for(const [date,value,external,s,,kind] of p.flows){
  if(s!==l.s||external||date<=from||date>p.date||kind==='trade')continue
  if(kind==='dividend')dividend+=value
  else if(kind==='fee')fees+=value
  else other+=value
 }
 const ending=l.value-(p.positions[l.s]?.cost??0)
 const opening=(v.start??0)-openingCost
 return {realized,unrealized:ending-opening,dividend,fees,other,opening,ending}
}
function inspectResult(l,v,period,from,today,mode){
 $('range').textContent=period
 $('positionName').textContent=l.s+' · '+l.name
 $('dates').textContent=fmt(from)+' – '+fmt(today)
 const parts=$('parts')
 parts.replaceChildren()
 const signed=n=>num(n,true)+' USD'
 function add(label,n,sign=true){
  const row=el('div',label,'line')
  row.append(el('b',sign?signed(n):num(n)+' USD',sign?color(n):''))
  parts.append(row)
 }
 let note=''
 if(mode==='fixed'||mode==='open'){
  add(mode==='fixed'?'Wartość początkowa':'Koszt otwartych partii',mode==='fixed'?v.start:l.cost,false)
  add('Bieżąca wartość',l.value,false)
  note=mode==='fixed'?'Symulacja dla stałej liczby akcji. Wybierz historyczny skład, aby zobaczyć rzeczywiste transakcje.':'Wynik tylko dla akcji nadal w portfelu. Pełne rozbicie znajdziesz w kolumnie „Wynik łącznie”.'
 }else if(!portfolio.detailVersion){
  note='Ta sesja pochodzi ze starszej wersji. Wczytaj ponownie raport XTB lub odblokuj dane startowe kluczem.'
 }else{
  const life=mode==='life'
  const a=components(portfolio,l,v,life?'':from)
  add('Wynik zrealizowany',a.realized)
  add(life?'Wynik niezrealizowany':'Zmiana wyniku niezrealizowanego',a.unrealized)
  if(!life)parts.append(el('p','Na początku '+signed(a.opening)+' · Na końcu '+signed(a.ending)))
  add('Dywidendy brutto',a.dividend)
  add('Podatki i opłaty',a.fees)
  if(Math.abs(a.other)>.004)add('Inne operacje',a.other)
  const gap=v.delta-a.realized-a.unrealized-a.dividend-a.fees-a.other
  if(Math.abs(gap)>.005)add('Różnica względem operacji XTB',gap)
  note=life?'Wynik obejmuje całą historię instrumentu. Procent liczymy względem sumy zakupów.':'Wynik sprzedaży obejmuje zysk lub stratę od zakupu. Odejmujemy stan niezrealizowany z początku okresu, aby wcześniejszy wynik uwzględnić tylko raz.'
 }
 if(!Number.isFinite(v.delta))note='Brakuje kursu potrzebnego do pełnej wyceny. '+note
 $('explanation').textContent=note
 $('positionTotal').replaceChildren(el('b','Łącznie'),el('b',signed(v.delta)+' · '+percent(v),color(v.delta)))
 $('position').showModal()
}
function activate(cell,l,v,period,from,today,mode){
 const button=el('button','','inspect')
 button.append(...cell.childNodes)
 button.setAttribute('aria-label',l.s+' · '+period+' · '+num(v.delta,true)+' USD · pokaż składniki')
 button.onclick=()=>inspectResult(l,v,period,from,today,mode)
 cell.append(button)
 cell.onclick=e=>{if(e.target===cell)button.click()}
 return cell
}
function resultCell(l,v,today,open=false){
 const cell=el('td',num(v.delta,true)+' $',color(v.delta))
 cell.append(el('span',percent(v)))
 const first=open?portfolio.lots.filter(([s,,,end])=>s===l.s&&!end).map(r=>r[2]).sort()[0]:l.first
 return activate(cell,l,v,open?'Otwarte partie':'Od początku',first,today,open?'open':'life')
}
let lifeSort=1,lifeDir=-1
function showLifetime(rows,today){
 const header=el('tr','')
 const columns=['Instrument','Wynik łącznie','Otwarte partie','Pierwszy zakup','Wartość $','Koszt otwartych $','Suma zakupów $']
 columns.forEach((name,i)=>{
  const th=el('th',name+(lifeSort===i?(lifeDir===1?' ↑':' ↓'):''))
  th.onclick=()=>{lifeDir=lifeSort===i?-lifeDir:-1;lifeSort=i;render()}
  header.append(th)
 })
 $('head').replaceChildren(header)
 const value=l=>[l.s,l.profit.delta,l.open.delta,l.first,l.value,l.cost,l.paid][lifeSort]
 const valid=x=>typeof x==='string'||Number.isFinite(x)
 rows.sort((a,b)=>{
  const x=value(a),y=value(b)
  if(!valid(x)||!valid(y))return Number(valid(y))-Number(valid(x))
  return lifeDir*(x>y?1:x<y?-1:0)
 })
 const query=$('search').value.toLowerCase().trim()
 $('rows').replaceChildren(...rows.filter(l=>(l.s+' '+l.name).toLowerCase().includes(query)).map(l=>{
  const row=el('tr',''),title=el('td',l.s)
  title.append(el('span',l.name))
  row.append(title,resultCell(l,l.profit,today),l.qty?resultCell(l,l.open,today,true):el('td','—'),el('td',fmt(l.first)),el('td',num(l.value)),el('td',num(l.cost)),el('td',num(l.paid)))
  return row
 }))
}
function render(){
 saveView()
 const fixed=$('mode').value==='fixed'
 const {today,lines,total,periods,balance,missing}=compute(portfolio,feed,fixed)
 renderCharts(portfolio,feed,lines,balance,total,today)
 const all=lifetime(portfolio,total,lines)
 periods.push(all)
 const c=periods[selected]
 $('mode').hidden=c===all
 $('total').textContent=num(total)+' USD'
 $('sum').className=color(c.delta)
 $('sum').textContent=num(c.delta,true)+' USD  ·  '+percent(c)+'  od '+fmt(c.d)
 $('info').textContent='Eksport '+fmt(portfolio.date)+'   ·   Sesja USA '+fmt(today)+'   ·   Pobrano '+new Date(feed.stamp).toLocaleString('pl-PL')
 const issues=[]
 if(Date.now()-feed.stamp>36*3600000||today<back(new Date().toISOString().slice(0,10),0,4))issues.push('Notowania mogą być nieaktualne.')
 if(portfolio.date>new Date(feed.stamp).toISOString().slice(0,10))issues.push('Eksport jest nowszy niż pobrana paczka.')
 if((!fixed||c===all)&&portfolio.date<today)issues.push('Od '+fmt(portfolio.date)+' przyjmujemy brak transakcji. Zaimportuj nowszy raport, jeśli skład się zmienił.')
 if(missing.size)issues.push('Niepełne notowania — '+[...missing].join(', ')+'. Brakujące wyceny oznaczono kreską. Nowe symbole dodaj do sekretu SYMBOLS na GitHubie.')
 $('warn').textContent=issues.join(' ')
 const simulation=fixed&&c!==all
 $('notes').textContent=simulation?'Zmiana cen przy stałej liczbie akcji.':'Wynik netto za wybrany okres.'
 const items=[
  [simulation?'Początkowa wartość stałego składu':'Wartość początkowa',c.base],
  ['Wpłaty',c.deposits],['Wypłaty',c.withdrawals],
  ['Gotówka na rachunku',balance],
  [simulation?'Zmiana cen':'Zysk / strata',c.delta]
 ]
 $('breakdown').replaceChildren(...items.map(([label,amount])=>{
  const line=el('div',label,'line')
  line.append(el('b',num(amount)+' USD'))
  return line
 }))
 $('method').textContent=simulation?'Wpłaty i wypłaty są pokazane informacyjnie. W symulacji saldo gotówki pozostaje stałe.':
  'Od zmiany wartości rachunku odejmujemy wpłaty i dodajemy wypłaty. '+(c===all?'Procent liczymy względem sumy wpłat.':'Procent liczymy metodą zmodyfikowanego Dietza. Każdy przepływ ważymy czasem od końca dnia operacji do końca okresu.')
 $('periods').replaceChildren(...periods.map((v,i)=>{
  const btn=el('button',labels[i],i===selected?'active':'')
  btn.append(el('b',percent(v),color(v.delta)),el('span',num(v.delta,true)+' USD'))
  btn.onclick=()=>{selected=i;$('details').open=false;render();document.querySelector('.scroll').scrollLeft=0}
  return btn
 }))
 if(c===all){
  $('sum').textContent='Wynik netto od '+fmt(c.d)+'  ·  '+num(c.delta,true)+' USD  ·  '+percent(c)
  $('notes').textContent='Wynik łącznie obejmuje sprzedane akcje i dywidendy. Procent w tabeli liczymy względem kosztu zakupów.'
  $('count').textContent='Wszystkie instrumenty ('+all.rows.length+')'
  return showLifetime(all.rows,today)
 }
 $('count').textContent='Pozycje ('+lines.filter(l=>l.qty).length+' otwartych)'
 const lifetimeBySymbol=new Map(all.rows.map(l=>[l.s,l]))
 for(const line of lines){
  const entry=lifetimeBySymbol.get(line.s)
  line.changes.push({...entry?.profit,first:entry?.first})
 }
 const h=el('tr','')
 ;['Instrument','Liczba','Kurs $','Wartość $',...labels].forEach((label,i)=>{
  const th=el('th',label+(sort===i?(dir>0?' ↑':' ↓'):''),i===selected+4?'selected':'')
  if(i===labels.length+3)th.title='Łączny wynik od pierwszego zakupu, w tym sprzedaże, dywidendy, podatki i opłaty. Sortuj według wyniku w USD.'
  th.onclick=()=>{dir=sort===i?-dir:-1;sort=i;render()}
  h.append(th)
 })
 $('head').replaceChildren(h)
 const val=l=>[l.s,l.qty,l.px,l.value,...l.changes.map(v=>v.delta)][sort]
 lines.sort((a,b)=>dir*(sort===0?val(a).localeCompare(val(b)):((val(a)||0)-(val(b)||0))))
 const query=$('search').value.toLowerCase().trim()
 $('rows').replaceChildren(...lines.filter(l=>(l.s+' '+l.name).toLowerCase().includes(query)).map(l=>{
  const row=el('tr',''),title=el('td',l.s)
  title.append(el('span',l.name))
  row.append(title,el('td',l.qty.toLocaleString('pl-PL',{maximumFractionDigits:6})),el('td',num(l.px)),el('td',num(l.value)))
  l.changes.forEach((v,i)=>{
   const td=el('td',percent(v),color(v.delta)+(i===selected?' selected':''))
   td.append(el('span',num(v.delta,true)+' $'))
   td.title=periods[i]===all?'Od pierwszego zakupu · '+fmt(v.first):fmt(periods[i].d)
   row.append(activate(td,l,v,labels[i],periods[i]===all?v.first:periods[i].d,today,periods[i]===all?'life':fixed?'fixed':'actual'))
  })
  return row
 }))
}

const slot='portfel-xtb:session',timeout=15*60*1000
let expires=0,revision=0
function forget(){
 revision++
 clearTimeout(timer)
 try{sessionStorage.removeItem(slot);sessionStorage.removeItem(slot+':until')}catch{}
 try{history.replaceState(null,'')}catch{}
}
function lock(){
 $('position').close()
 feedKey=null
 $('dash').hidden=true
 forget()
 location.reload()
}
function checkExpiry(){
 if(!feedKey)return
 clearTimeout(timer)
 const left=expires-Date.now()
 if(left<=0)lock()
 else timer=setTimeout(checkExpiry,left)
}
function idle(){
 if(!feedKey)return
 if(Date.now()>=expires)return lock()
 expires=Date.now()+timeout
 try{sessionStorage.setItem(slot+':until',String(expires))}catch{}
 checkExpiry()
}
// Only keep the encrypted snapshot in sessionStorage. The wrapping key belongs
// to this history entry. The original portfolio key is never saved.
async function saveSession(){
 const ticket=++revision
 try{
  sessionStorage.removeItem(slot)
  const raw=crypto.getRandomValues(new Uint8Array(32))
  const iv=crypto.getRandomValues(new Uint8Array(12))
  const key=await crypto.subtle.importKey('raw',raw,'AES-GCM',false,['encrypt'])
  const payload=JSON.stringify({initial,imported:portfolio===initial?null:portfolio,feedKey})
  const encrypted=new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv},key,new TextEncoder().encode(payload)))
  if(ticket!==revision||!feedKey)return
  let binary=''
  for(let i=0;i<encrypted.length;i+=8192)binary+=String.fromCharCode(...encrypted.subarray(i,i+8192))
  history.replaceState({raw,iv},'')
  saveView()
  sessionStorage.setItem(slot,btoa(binary))
  sessionStorage.setItem(slot+':until',String(expires))
 }catch{
  if(ticket===revision)$('error').textContent='Przeglądarka nie zapisała sesji. Po odświeżeniu wybierz klucz ponownie.'
 }
}
function showDashboard(){
 render()
 $('gate').hidden=true;$('lock').hidden=$('dash').hidden=false;$('error').textContent=''
 checkExpiry()
}
async function restore(){
 try{
  const state=history.state
  expires=Number(sessionStorage.getItem(slot+':until'))
  if(!state?.raw||!(expires>Date.now())||performance.getEntriesByType('navigation')[0]?.type!=='reload')return forget()
  $('unlock').disabled=true
  $('unlock').textContent='Przywracanie sesji…'
  const cipher=Uint8Array.from(atob(sessionStorage.getItem(slot)),c=>c.charCodeAt(0))
  const key=await crypto.subtle.importKey('raw',state.raw,'AES-GCM',false,['decrypt'])
  const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv:state.iv},key,cipher)
  const saved=JSON.parse(new TextDecoder().decode(plain))
  feed=await decode('prices',saved.feedKey)
  if(Date.now()>=expires)return forget()
  initial=saved.initial;portfolio=saved.imported||initial;feedKey=saved.feedKey
  if(state.view){
   const v=state.view
   selected=v.selected;sort=v.sort;dir=v.dir;lifeSort=v.lifeSort;lifeDir=v.lifeDir
   $('mode').value=v.mode;$('search').value=v.query;$('details').open=v.open
   $('window').value=v.range??'4'
   $('gross').setAttribute('aria-pressed',String(!!v.gross))
   $('net').setAttribute('aria-pressed',String(!v.gross))
  }
  showDashboard()
 }catch{
  feedKey=null;forget()
  $('error').textContent='Nie udało się przywrócić sesji. Wybierz klucz ponownie.'
 }finally{
  $('unlock').disabled=false
  $('unlock').textContent='Wybierz klucz  →'
 }
}
function saveView(){
 if(!feedKey||!history.state?.raw)return
 const view={selected,sort,dir,lifeSort,lifeDir,mode:$('mode').value,query:$('search').value,open:$('details').open}
 view.range=$('window').value
 view.gross=$('gross').getAttribute('aria-pressed')==='true'
 try{history.replaceState({...history.state,view},'')}catch{}
}
$('details').querySelector('summary').onclick=e=>{
 e.preventDefault()
 $('details').open=!$('details').open
 saveView()
}
addEventListener('pagehide',()=>{$('dash').hidden=true})
addEventListener('pageshow',e=>{if(e.persisted)lock()})
document.addEventListener('visibilitychange',checkExpiry)
for(const ev of ['pointerdown','keydown','wheel','touchstart'])addEventListener(ev,idle)
$('closePosition').onclick=()=>$('position').close()
$('unlock').onclick=()=>$('key').click()
$('upload').onclick=()=>$('file').click()
$('lock').onclick=lock
$('key').onchange=async e=>{
 const f=e.target.files[0];e.target.value=''
 if(!f)return
 try{
  if(f.size>500)throw Error()
  const k=JSON.parse(await f.text())
  ;[initial,feed]=await Promise.all([decode('start',k[0]),decode('prices',k[1])])
  portfolio=initial;feedKey=k[1];expires=Date.now()+timeout
  showDashboard()
  await saveSession()
 }catch{$('error').textContent='Nie można odblokować. Sprawdź plik Portfel.key i połączenie.'}
}
$('file').onchange=async e=>{
 const f=e.target.files[0];e.target.value=''
 if(!f)return
 const prev=portfolio
 try{
  portfolio=await readXtb(f);$('search').value='';render();$('error').textContent=''
  await saveSession()
 }catch(err){portfolio=prev;render();$('error').textContent='Import odrzucony. '+err.message}
}
async function checkBuild(){
 try{
  const res=await fetch('build.txt?t='+Date.now(),{cache:'no-store'})
  if(!res.ok)return
  const next=(await res.text()).trim()
  if(!/^[a-f0-9]{8}$/.test(next)||next===$('build').textContent)return
  $('update').hidden=false
  $('update').onclick=()=>{
   const url=new URL(location.href)
   url.searchParams.set('v',next)
   history.replaceState(history.state,'',url)
   location.reload()
  }
 }catch{/* Keep the current version available when offline. */}
}
checkBuild()
document.addEventListener('visibilitychange',()=>{if(!document.hidden)checkBuild()})
$('reload').onclick=async()=>{
 checkBuild()
 try{feed=await decode('prices',feedKey);render();$('error').textContent=''}
 catch{$('error').textContent='Nie udało się odświeżyć notowań.'}
}
$('mode').onchange=$('search').oninput=render
$('reset').onclick=()=>{portfolio=initial;$('search').value='';render();saveSession()}
restore()
