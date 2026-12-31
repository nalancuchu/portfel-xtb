'use strict'
const renderCharts=(()=>{
 let lastBook,lastFeed,history,series=[],field,active,holdings=[],total,focus=-1,ready=false
 const tau=2*Math.PI
 const palette=['#087a68','#4473cf','#e99b38','#8462c4','#d25569','#45aaa9','#677c42','#ad638f']
 function surface(id){
  const c=$(id),w=c.clientWidth,h=c.clientHeight,k=Math.min(3,devicePixelRatio||1)
  if(!w||!h)return
  c.width=Math.round(w*k);c.height=Math.round(h*k)
  const g=c.getContext('2d')
  g.scale(k,k)
  return {g,w,h}
 }
 function choose(){
  field=$('gross').getAttribute('aria-pressed')==='true'?'value':'profit'
  const start=history.dates[+$('window').value]||history.first
  series=history.points.filter(p=>p.d>=start)
  active=series.length-1
  $('metric').textContent=field==='value'?'Wartość rachunku':'Wynik od początku'
  const gaps=series.filter(p=>!Number.isFinite(p.value)).length
  $('chartNote').textContent=(field==='value'?'Akcje i gotówka z uwzględnieniem wpłat i wypłat.':'Wartość rachunku pomniejszona o wpłaty netto od pierwszej sesji.')+
   ' Historyczny skład, sesje USA.'+(gaps?' Brak pełnej wyceny dla '+gaps+' sesji. Przerwy zaznaczono na osi.':'')+
   (history.truncated&&start===history.first?' Historia skrócona do dostępnych notowań.':'')
  draw()
 }
 function draw(){
  const ctx=surface('trend')
  if(!ctx)return
  const {g,w,h}=ctx,L=61,R=w-9,T=10,B=h-27
  const values=series.map(p=>p[field]).filter(Number.isFinite)
  const p=series[active]
  $('point').textContent=p?fmt(p.d)+' · '+(Number.isFinite(p[field])?num(p[field],field==='profit')+' USD':'brak wyceny'):'Brak sesji'
  if(!values.length)return
  const lo=Math.min(...values),hi=Math.max(...values),pad=Math.max(.02,(hi-lo)*.09)
  const raw=(hi-lo+2*pad)/4,scale=10**Math.floor(Math.log10(raw))
  const step=[1,1.5,2,2.5,3,4,5,6,8,10].find(v=>v*scale>=raw)*scale
  const bottom=Math.floor((field==='value'&&lo>=0?Math.max(0,lo-pad):lo-pad)/step)*step
  const ticks=Math.ceil((hi+pad-bottom)/step),top=bottom+ticks*step
  const x=i=>series.length===1?(L+R)/2:L+i*(R-L)/(series.length-1)
  const y=v=>B-(v-bottom)/(top-bottom)*(B-T)
  const stroke=(a,b,c,d,col)=>{
   g.beginPath();g.moveTo(a,b);g.lineTo(c,d);g.strokeStyle=col;g.lineWidth=1;g.stroke()
  }
  g.font='11px system-ui';g.fillStyle='#566e67';g.textAlign='right'
  for(let i=0;i<=ticks;i++){
   const v=bottom+step*i
   stroke(L,y(v),R,y(v),'#e1eae6')
   g.fillText(num(v,false,step<1?2:step%1?1:0),L-7,y(v)+4,L-8)
  }
  if(bottom<0&&top>0)stroke(L,y(0),R,y(0),'#829891')
  const count=Math.min(series.length,w<440?3:5)
  for(let j=0;j<count;j++){
   const i=Math.round(j*(series.length-1)/Math.max(1,count-1))
   g.textAlign=count===1?'center':!j?'left':j===count-1?'right':'center'
   g.fillText(fmt(series[i].d).slice(0,5)+(series.length>220?'.'+series[i].d.slice(2,4):''),x(i),h-6,Math.max(40,(R-L)/count-2))
  }
  const ink=field==='value'?'#345fba':'#007b66'
  let run=[]
  function trace(){
   if(!run.length)return
   g.beginPath()
   for(const i of run)g.lineTo(x(i),y(series[i][field]))
   g.lineWidth=2;g.lineJoin='round';g.strokeStyle=ink;g.stroke()
   if(run.length===1){g.fillStyle=ink;g.fillRect(x(run[0])-2,y(series[run[0]][field])-2,4,4)}
   g.lineTo(x(run.at(-1)),B);g.lineTo(x(run[0]),B)
   const wash=g.createLinearGradient(0,T,0,B)
   wash.addColorStop(0,ink+'30');wash.addColorStop(1,ink+'02')
   g.fillStyle=wash;g.fill();run=[]
  }
  series.forEach((v,i)=>{
   if(Number.isFinite(v[field]))run.push(i)
   else{trace();stroke(x(i),B-6,x(i),B+2,'#be6c22')}
  })
  trace()
  g.setLineDash([3,3]);stroke(x(active),T,x(active),B,'#63887f')
  if(Number.isFinite(p[field])){
   g.setLineDash([]);g.beginPath();g.arc(x(active),y(p[field]),4.5,0,tau)
   g.fillStyle=ink;g.fill();g.strokeStyle='white';g.lineWidth=1.5;g.stroke()
  }
 }
 function paint(){
  const ctx=surface('ring')
  if(!ctx)return
  const {g,w,h}=ctx,c=w/2,r=Math.min(c,h/2)
  g.translate(c,h/2)
  if(!holdings.length)return
  g.lineWidth=r*.235
  holdings.forEach((a,i)=>{
   const gap=Math.min(.006,(a.end-a.start)*.08)
   g.beginPath();g.arc(0,0,r*(i===focus ? .855 : .81),a.start+gap-Math.PI/2,a.end-gap-Math.PI/2)
   g.strokeStyle=a.ink;g.globalAlpha=focus<0||focus===i?1:.4;g.stroke()
  })
  g.globalAlpha=1
  const a=holdings[focus]
  g.textAlign='center';g.fillStyle='#526e66';g.font='600 12px system-ui'
  g.fillText(a?a.name:'Razem',0,-15,r*1.25)
  g.fillStyle='#133e35';g.font='bold 20px system-ui'
  g.fillText(a?num(a.share*100)+'%':num(total),0,10,r*1.25)
  g.font='12px system-ui';g.fillText(a?num(a.value)+' USD':'USD',0,30,r*1.25)
  Array.from($('legend').children).forEach((b,i)=>b.setAttribute('aria-pressed',String(i===focus)))
 }
 function highlight(i){
  focus=i;paint()
  if(i>=0){
   const list=$('legend'),b=list.children[i]
   if(b.offsetTop<list.scrollTop||b.offsetTop+b.offsetHeight>list.scrollTop+list.clientHeight)list.scrollTop=b.offsetTop-list.clientHeight/2
  }
 }
 function allocate(lines,balance,value,today){
  total=value;focus=-1
  $('asof').textContent=fmt(today)
  $('legend').replaceChildren()
  holdings=lines.filter(l=>l.qty>0).map(l=>({name:l.s,value:l.value})).sort((a,b)=>b.value-a.value)
  if(balance>0)holdings.push({name:'Gotówka',value:balance})
  if(!(total>0)||balance<0||!holdings.length){
   holdings=[];$('weights').textContent='Brak pełnej wyceny lub ujemne saldo gotówki.';paint();return
  }
  let angle=0
  holdings.forEach((a,i)=>{
   a.share=a.value/total;a.start=angle;angle+=tau*a.share;a.end=angle
   a.ink=a.name==='Gotówka'?'#7b8988':palette[i]||'hsl('+Math.round(i*137.5%360)+' 49% 45%)'
   const b=el('button',''),dot=document.createElementNS('http://www.w3.org/2000/svg','svg')
   dot.setAttribute('width',10);dot.setAttribute('height',10)
   const circle=document.createElementNS(dot.namespaceURI,'circle')
   for(const [k,v] of Object.entries({cx:5,cy:5,r:5,fill:a.ink}))circle.setAttribute(k,v)
   dot.append(circle)
   b.append(dot,el('span',a.name),el('b',num(a.share*100)+'%'))
   b.title=num(a.value)+' USD'
   b.onclick=()=>highlight(focus===i?-1:i)
   $('legend').append(b)
  })
  $('weights').textContent='Wybierz wycinek lub pozycję z listy, aby sprawdzić jej wartość.'
  paint()
 }
 function setup(){
  ready=true
  $('window').onchange=()=>{choose();saveView()}
  for(const id of ['gross','net'])$(id).onclick=()=>{
   for(const option of ['gross','net'])$(option).setAttribute('aria-pressed',String(option===id))
   choose();saveView()
  }
  function move(e){
   if(!series.length)return
   const c=$('trend'),pos=(e.clientX-c.getBoundingClientRect().left-61)/(c.clientWidth-70)
   active=Math.round(Math.min(1,Math.max(0,pos))*(series.length-1));draw()
  }
  $('trend').onpointermove=move;$('trend').onpointerdown=move
  $('trend').onpointerleave=e=>{if(e.pointerType==='mouse'){active=series.length-1;draw()}}
  $('trend').onkeydown=e=>{
   if(!['ArrowLeft','ArrowRight'].includes(e.key))return
   e.preventDefault();active=Math.max(0,Math.min(series.length-1,active+(e.key==='ArrowRight'?1:-1)));draw()
  }
  $('ring').onclick=e=>{
   const rect=e.currentTarget.getBoundingClientRect(),x=e.clientX-rect.left-rect.width/2,y=e.clientY-rect.top-rect.height/2
   const angle=(Math.atan2(y,x)+Math.PI/2+tau)%tau
   const i=Math.hypot(x,y)<rect.width*.33?-1:holdings.findIndex(a=>angle>=a.start&&angle<a.end)
   highlight(i===focus?-1:i)
  }
  const observer=new ResizeObserver(()=>{draw();paint()})
  observer.observe($('trend'));observer.observe($('ring'))
 }
 return (book,feed,lines,balance,value,today)=>{
  if(lastBook===book&&lastFeed===feed)return
  if(!ready)setup()
  history=historySeries(book,feed)
  choose();allocate(lines,balance,value,today)
  lastBook=book;lastFeed=feed
 }
})()
