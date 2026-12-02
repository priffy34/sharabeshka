'use strict';
'use strict';
/* ===== экран и интерфейс (правила игры — в rules.js) ===== */
const S=52;                                // размер клетки на рисунке
const esc=t=>String(t).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const HEX={yellow:'#f2c230',blue:'#3f6df0',red:'#e04458',green:'#25b07f'};
const OPP={yellow:'red',red:'yellow',green:'blue',blue:'green'};
const LANE={yellow:[[1,6],[2,6],[3,6],[4,6]],blue:[[6,11],[6,10],[6,9],[6,8]],
 red:[[11,6],[10,6],[9,6],[8,6]],green:[[6,1],[6,2],[6,3],[6,4]]};
const rc=i=>{i=mod(i,N);return i<=12?[0,i]:i<=24?[i-12,12]:i<=36?[12,12-(i-24)]:[12-(i-36),0]};
const $=id=>document.getElementById(id);
let V=null,timer=0,muted=false,ONLINE=false;   // ONLINE — идёт сетевая партия (см. net.js)
try{muted=localStorage.getItem('shar-mute')==='1'}catch(e){}
let allowLap=true;            // выбор в меню: разрешён ли второй круг в новой партии
try{allowLap=localStorage.getItem('shar-lap')!=='0'}catch(e){}

/* ===== звук и эффекты ===== */
let AC=null;
function tone(f,d=.12,type='sine',v=.12,to=null,delay=0){
  if(muted)return;
  try{AC=AC||new(window.AudioContext||window.webkitAudioContext)();
    const t=AC.currentTime+delay,o=AC.createOscillator(),g=AC.createGain();
    o.type=type;o.frequency.setValueAtTime(f,t);if(to)o.frequency.exponentialRampToValueAtTime(to,t+d);
    g.gain.setValueAtTime(v,t);g.gain.exponentialRampToValueAtTime(.001,t+d);
    o.connect(g);g.connect(AC.destination);o.start(t);o.stop(t+d)}catch(e){}
}
const SND={
  roll:()=>[0,1,2,3].forEach(i=>tone(180+i*30,.05,'square',.04,null,i*.06)),
  move:()=>tone(520,.08,'triangle',.1,380),
  eat:()=>{tone(200,.3,'sawtooth',.12,50);tone(120,.3,'square',.06,40,.05)},
  fly:()=>tone(300,.4,'sine',.1,1300),
  enter:()=>tone(660,.1,'triangle',.1,900),
  wc:()=>tone(260,.25,'sine',.1,140),
  home:()=>[523,659,784].forEach((f,i)=>tone(f,.15,'triangle',.1,null,i*.08)),
  win:()=>[523,659,784,1047,1319].forEach((f,i)=>tone(f,.3,'triangle',.12,null,i*.12)),
};
function toast(t){const e=$('toast');e.textContent=t;e.classList.remove('show');void e.offsetWidth;e.classList.add('show')}
function fx(kind,text){if(SIM)return;if(kind&&SND[kind])SND[kind]();if(text)toast(text)}

/* ===== ход игры ===== */
function start(pair,ai,names,noLap){
  clearTimeout(timer);hist=[];V=null;
  newGame(pair,ai,names,noLap);
  show('game');buildBoard();render();unInit();
}
const unInit=()=>requestAnimationFrame(()=>requestAnimationFrame(()=>pieceEls.forEach(g=>g.classList.remove('init'))));
function show(id){for(const k of ['setup','names','lobby','game'])$(k).hidden=k!==id}
function roll(){
  if(G.win)return toSetup();
  if(ONLINE){if(G.phase==='roll'&&V===null&&col()===G.me)net.send({t:'roll'});return}
  if(G.phase!=='roll'||V!==null)return;
  G.phase='rolling';let n=0;fx('roll');
  const t=setInterval(()=>{
    if(++n>8){clearInterval(t);rollDice()}
    else{G.dice=[die(),die()];render()}
  },70);
}
let undoBusy=false;
function canUndo(){
  return !!G&&!G.win&&V===null&&!undoBusy&&hist.length>0&&G.phase!=='rolling'&&!(G.askLap&&G.askLap.length)&&
    !(isAI(col())&&G.phase==='play'&&!G.aiPaused);   // пока компьютер «думает», отменять нельзя
}
/* Разрешение соперника. С компьютером — всегда «да».
   Для будущей сетевой игры достаточно заменить тело ветки G.online: отправить запрос
   сопернику и вернуть Promise, который выполнится его ответом. */
function askUndoPermission(requester){
  if(G.ai)return Promise.resolve(true);
  const opp=G.pl[0]===requester?G.pl[1]:G.pl[0],last=G.frames[G.frames.length-1];
  $('undoText').innerHTML=`<b>${esc(nm(opp))}</b>, разрешаете игроку <b>${esc(nm(requester))}</b> отменить последний ход?`+
    (last?`<br><small>${esc(last.d)}</small>`:'');
  return new Promise(res=>{
    const d=$('undoAsk');let done=false;
    const fin=v=>{if(done)return;done=true;d.removeEventListener('close',onClose);d.close();res(v)};
    const onClose=()=>fin(false);               // Esc = отказ
    $('undoYes').onclick=()=>fin(true);$('undoNo').onclick=()=>fin(false);
    d.addEventListener('close',onClose);d.showModal();
  });
}
async function undo(){
  if(!canUndo())return;
  const requester=G.pl[hist[hist.length-1].cur];
  undoBusy=true;clearTimeout(timer);
  let ok=false;
  try{ok=await askUndoPermission(requester)}finally{undoBusy=false}
  if(!G||G.win)return;
  if(!ok){log(`${nm(G.pl[G.pl[0]===requester?1:0])} не разрешил отмену хода`);render();return}
  const h=hist.pop();
  h.P.forEach((s,i)=>Object.assign(P[i],s));
  Object.assign(G,{cur:h.cur,phase:h.phase,queue:[...h.queue],dice:h.dice,dbl:h.dbl,ate:h.ate,placed:h.placed,turns:h.turns,stats:JSON.parse(h.stats),lap:JSON.parse(h.lap),askLap:[]});
  G.frames.length=h.fn;G.log.splice(0,G.log.length-h.logn);G.log.unshift('↶ Ход отменён');
  // Вернулись на ход компьютера — не даём ему сразу переходить заново, пока игрок не решит.
  G.aiPaused=!!G.ai&&isAI(G.pl[h.cur]);
  step();
}
function toSetup(){
  if(ONLINE){if(G&&!G.win&&!confirm('Выйти из партии? Соперник будет уведомлён.'))return;net.leave()}
  clearTimeout(timer);G=null;V=null;show('setup');refreshCont()
}
function schedule(){
  clearTimeout(timer);
  if(ONLINE)return;                      // в сетевой партии ходами управляет сервер
  if(!G||G.win||V!==null||G.aiPaused)return;
  if(G.phase==='play'&&G.stuck){timer=setTimeout(()=>{G.queue.shift();step()},1100);return}
  if(!isAI(col()))return;
  if(G.phase==='roll')timer=setTimeout(roll,1000);
  else if(G.phase==='play')timer=setTimeout(()=>play(aiChoose(),true),900);
}

/* ===== просмотр истории ===== */
function openView(){if(!G||G.phase==='rolling')return;clearTimeout(timer);V=G.frames.length-1;render()}
function closeView(){V=null;render()}
function seek(i){if(V===null)return;V=Math.max(0,Math.min(G.frames.length-1,i));render()}

/* ===== сохранение ===== */
function save(){
  if(ONLINE)return;
  try{if(G&&!G.win)localStorage.setItem('shar-save',JSON.stringify({P,G:{...G,opts:[]}}));
    else localStorage.removeItem('shar-save')}catch(e){}
}
function refreshCont(){let ok=false;try{ok=!!localStorage.getItem('shar-save')}catch(e){}$('cont').hidden=!ok}
function resume(){
  try{
    const s=JSON.parse(localStorage.getItem('shar-save'));if(!s.G||s.G.v!==4)throw 0;
    P=s.P;G=s.G;G.opts=[];G.lap=G.lap||{};G.askLap=[];hist=[];V=null;
    if(G.phase==='rolling')G.phase='roll';
    show('game');buildBoard();
    if(G.phase==='play')step();else render();
    unInit();
  }catch(e){try{localStorage.removeItem('shar-save')}catch(_){}refreshCont()}
}

/* ===== отрисовка ===== */
const NS='http://www.w3.org/2000/svg';
const el=(t,a={},p)=>{const e=document.createElementNS(NS,t);for(const k in a)e.setAttribute(k,a[k]);if(p)p.appendChild(e);return e};
const cx=q=>q*S+S/2;
const ROT={yellow:(x,y)=>[x,y],blue:(x,y)=>[13-y,x],red:(x,y)=>[13-x,13-y],green:(x,y)=>[y,13-x]};
const YARD=[[7.6,1.6],[8.4,1.6],[7.6,2.4],[8.4,2.4]];
const yardPos=(c,k)=>{const [x,y]=ROT[c](...YARD[k]);return[x*S,y*S]};
const ROAD=['#3d9bd1','#d17a3d','#8a5cd1','#2fb877'];
let pieceEls=[],ghost=null;
function buildBoard(){
  const w=13*S,svg=el('svg',{viewBox:`0 0 ${w} ${w}`});
  const defs=el('defs',{},svg);
  for(const c in HEX){const g=el('radialGradient',{id:'g'+c,cx:'.35',cy:'.3',r:'.8'},defs);
    el('stop',{offset:'0','stop-color':'#fff','stop-opacity':'.85'},g);el('stop',{offset:'.35','stop-color':HEX[c]},g);el('stop',{offset:'1','stop-color':'#000','stop-opacity':'.55'},g)}
  const f=el('filter',{id:'sh',x:'-30%',y:'-30%',width:'160%',height:'160%'},defs);
  el('feDropShadow',{dx:0,dy:2,stdDeviation:2,'flood-opacity':.55},f);
  el('rect',{width:w,height:w,fill:'#e9dcc0'},svg);
  const cellR=(r,q,fill,stroke='#b49e72',sw=1.5)=>el('rect',{x:q*S+1.5,y:r*S+1.5,width:S-3,height:S-3,rx:7,fill,stroke,'stroke-width':sw},svg);
  const txt=(r,q,t,sz=20,fill='#5a4a2e',dx=0,dy=0)=>{const e=el('text',{x:cx(q)+dx,y:cx(r)+dy,class:'lb','font-size':sz,fill},svg);e.textContent=t};
  el('rect',{x:5*S+4,y:5*S+4,width:3*S-8,height:3*S-8,rx:26,fill:'#3a2e22',stroke:'#7a6440','stroke-width':3},svg);
  txt(5.22,6,'ЯМА',14,'#a89066');
  [[4,44],[8,16],[20,28],[32,40]].forEach(([a,b],k)=>{const A=rc(a),B=rc(b);
    el('line',{x1:cx(A[1]),y1:cx(A[0]),x2:cx(B[1]),y2:cx(B[0]),stroke:ROAD[k],'stroke-width':S*.55,'stroke-linecap':'round',opacity:.16},svg);
    el('line',{x1:cx(A[1]),y1:cx(A[0]),x2:cx(B[1]),y2:cx(B[0]),stroke:ROAD[k],'stroke-width':2,'stroke-dasharray':'3 8',opacity:.7},svg)});
  for(const c in LANE)LANE[c].forEach(([r,q])=>cellR(r,q,HEX[c],'#0004'));
  // «дворы» — место фишек вне поля, рядом с их выходом
  for(const c of G.pl){
    const [x1,y1]=ROT[c](7.1,1.1),[x2,y2]=ROT[c](8.9,2.9);
    el('rect',{x:Math.min(x1,x2)*S,y:Math.min(y1,y2)*S,width:Math.abs(x2-x1)*S,height:Math.abs(y2-y1)*S,rx:16,fill:HEX[c],'fill-opacity':.14,stroke:HEX[c],'stroke-width':2.5,'stroke-dasharray':'6 5'},svg);
    for(let k=0;k<4;k++){const [px,py]=yardPos(c,k);el('circle',{cx:px,cy:py,r:S*.27,fill:'none',stroke:HEX[c],'stroke-opacity':.5,'stroke-width':2},svg)}
  }
  for(let i=0;i<N;i++){const [r,q]=rc(i),own=Object.keys(START).find(c=>START[c]===i);
    cellR(r,q,own?'#f6ecd2':'#f6efdc',own?HEX[own]:'#b49e72',own?4.5:1.5);
    if(own)txt(r,q,'6',26,own==='yellow'?'#a88414':HEX[own]);
    if(FL[i]!==undefined){const k=['A','B','C','D'].indexOf(FLID[i]);
      el('circle',{cx:cx(q),cy:cx(r),r:15,fill:ROAD[k],opacity:.9},svg);txt(r,q,FLID[i],17,'#fff')}}
  TX.forEach(t=>{
    const e=rc(t.ent), first=t.cells[0];
    // Направление входа вычисляется отдельно для каждого туалета.
    const ax=cx(e[1]), ay=cx(e[0]), dx=first[1]-e[1], dy=first[0]-e[0];
    const len=Math.hypot(dx,dy)||1, ux=dx/len, uy=dy/len, px=-uy, py=ux;
    const tip=[ax+ux*15,ay+uy*15], back=[ax-ux*10,ay-uy*10];
    el('polygon',{points:`${tip[0]},${tip[1]} ${back[0]+px*9},${back[1]+py*9} ${back[0]-px*9},${back[1]-py*9}`,fill:'#8a5a2e',stroke:'#f6efdc','stroke-width':1.5,'stroke-linejoin':'round'},svg);
    t.cells.forEach(([r,q],j)=>{cellR(r,q,'#d9b58c','#8a5a2e',2.5);txt(r,q,j?3:1,24,'#6b4220')});
    const x=rc(t.exit);txt(x[0],x[1],'6',13,'#8a5a2e',-17,-16);
  });
  const layer=el('g',{filter:'url(#sh)'},svg);
  ghost=el('circle',{id:'ghost',r:S*.36,cx:-99,cy:-99},svg);
  pieceEls=P.map((x,i)=>{
    const g=el('g',{class:'pc init','data-i':i},layer);
    el('circle',{class:'ring',r:S*.4},g);
    el('circle',{r:S*.33,fill:`url(#g${x.color})`,stroke:'#fff','stroke-width':2.5},g);
    return g});
  $('svgbox').replaceChildren(svg);
}
function matches(m,x){return m.pc===x||((x.st==='off'||x.st==='pit')&&m.pc.color===x.color&&m.pc.st===x.st)}
const myTurn=()=>!ONLINE||col()===G.me;
const isSel=x=>myTurn()&&(G.opts.some(m=>matches(m,x))||(G.askLap&&G.askLap[0]===P.indexOf(x)));
function pixel(x,L=P){
  if(x.st==='off'){const k=L.filter(y=>y.color===x.color).indexOf(x),[a,b]=yardPos(x.color,k);return[a,b,.8]}
  if(x.st==='ring'){const [r,q]=rc(cell(x));return[cx(q),cx(r),1]}
  if(x.st==='home'){const [r,q]=LANE[x.color][x.p-LAP-1];return[cx(q),cx(r),1]}
  if(x.st==='toi'){
    if(x.s>0){const [r,q]=TX[x.t].cells[x.s-1];return[cx(q),cx(r),1]}
    const e=rc(TX[x.t].ent),idx=L.filter(y=>y.st==='toi'&&y.t===x.t&&y.s===0).indexOf(x);
    const off=[[.24,.24],[-.24,.24],[.24,-.24],[-.24,-.24]][idx%4];
    return[cx(e[1])+off[0]*S,cx(e[0])+off[1]*S,.55];
  }
  const pit=L.filter(y=>y.st==='pit'),j=pit.indexOf(x);
  return[5.55*S+(j%4)*S*.62,6.35*S+Math.floor(j/4)*S*.62,.9];
}
function drawPieces(L,selFn,last){
  L.forEach((x,i)=>{const g=pieceEls[i],[a,b,s]=pixel(x,L);
    g.style.transform=`translate(${a}px,${b}px) scale(${s})`;
    const sel=selFn(x);g.classList.toggle('sel',sel);g.classList.toggle('last',i===last&&!sel)});
}
function playersHTML(L,active){
  return G.pl.map(c=>{
    const mine=L.filter(x=>x.color===c);
    return `<div class="pl${c===active?' act':''}${isAI(c)?' ai':''}${ONLINE&&c===G.me?' me':''}${G.offline&&G.offline[c]?' offl':''}" style="--c:${HEX[c]}"><i></i><span class="nm">${esc(nm(c))}<small>${NAME[c]}</small></span>
      <div class="st"><span>Вне поля: ${mine.filter(x=>x.st==='off').length}</span><span>Яма: ${mine.filter(x=>x.st==='pit').length}</span><span>Дом: ${mine.filter(x=>x.st==='home').length}/4</span></div></div>`}).join('');
}
const FACES=[[4],[0,8],[0,4,8],[0,2,6,8],[0,2,4,6,8],[0,2,3,5,6,8]];
const diceHTML=(dice,cls)=>dice.map((v,i)=>`<div class="die${cls(i)}">`+Array.from({length:9},(_,k)=>FACES[v-1].includes(k)?'<b></b>':'<span></span>').join('')+'</div>').join('');
function render(){
  if(V!==null)return renderView();
  const d=G.queue[0],ai=isAI(col());
  drawPieces(P,isSel,G.lastIdx);
  $('players').innerHTML=playersHTML(P,G.win?null:col());
  $('turn').innerHTML=G.win?`🏆 Победил: ${esc(nm(G.win))}`:`<i style="--c:${HEX[col()]}"></i>Ходит: ${esc(nm(col()))}`;
  $('turn').insertAdjacentHTML('beforeend',`<span class="modetag">${lapLabel(G.noLap)}</span>`);
  const ci=G.phase==='play'?G.dice.length-G.queue.length:-1;
  $('dice').innerHTML=diceHTML(G.dice,i=>(G.phase==='rolling'?' rolling':'')+(i===ci?' cur':'')+(G.phase==='play'&&i<ci?' done':''));
  $('hint').textContent=G.win?'Игра окончена':ONLINE&&!myTurn()?(G.phase==='roll'?'Соперник бросает кубики…':'Ходит соперник…'):G.askLap&&G.askLap.length&&!ai?'Выберите путь для подсвеченной фишки':G.aiPaused?'Ход компьютера отменён. Отмените ещё ход или нажмите «Пусть компьютер ходит»':G.phase==='roll'?(ai?'Компьютер бросает…':'Бросьте кубики (пробел)'):
    G.phase==='play'?(G.stuck?`С числом ${d} ходов нет — пропускаю…`:ai?'Компьютер думает…':`Сыграйте ${d}: выберите подсвеченную фишку${G.forced?' (нужно сыграть оба кубика)':''}`):'';
  const asking=!G.win&&G.askLap&&G.askLap.length>0&&!ai;
  $('roll').hidden=asking;$('viewbar').hidden=true;$('lapask').hidden=!asking;
  if(asking){const x=P[G.askLap[0]];
    $('laptext').textContent=`Выпало ${d}: подсвеченная фишка (${NAME[x.color].toLowerCase()}) может пойти на второй круг. Идти?${G.askLap.length>1?' Таких фишек несколько — спрошу про каждую.':''}`}
  $('roll').textContent=G.win?'Играть снова':G.aiPaused?'▶ Пусть компьютер ходит':'Бросить кубики';
  $('roll').disabled=!G.win&&!G.aiPaused&&(G.phase!=='roll'||ai||!myTurn());
  $('undo').disabled=!canUndo();
  $('undo').title=G.ai?'Отменить последний ход (можно отменить ход компьютера и свой предыдущий)':'Отменить последний ход — нужно согласие соперника';
  $('histbtn').disabled=G.phase==='rolling'||G.frames.length<2;
  $('mute').textContent=muted?'🔇':'🔊';
  $('log').innerHTML=G.log.slice(0,40).map(t=>`<div>${esc(t)}</div>`).join('');
  renderStats();save();schedule();
}
function renderView(){
  const f=G.frames[V],n=G.frames.length;
  drawPieces(f.P,()=>false,f.idx);
  $('players').innerHTML=playersHTML(f.P,G.pl[f.cur]);
  $('turn').innerHTML='⏪ Просмотр истории';
  $('dice').innerHTML=diceHTML(f.dice,()=>'');
  $('hint').textContent=`Шаг ${V+1} из ${n}: ${f.d}`;
  $('roll').hidden=true;$('lapask').hidden=true;$('viewbar').hidden=false;
  $('vrange').max=n-1;$('vrange').value=V;
  $('undo').disabled=true;$('histbtn').disabled=true;
}
/* ===== статистика и картинка ===== */
function statRows(){
  const [a,b]=G.pl,s=G.stats,home=c=>P.filter(x=>x.color===c&&x.st==='home').length;
  const row=(l,k)=>[l,s[a][k],s[b][k]];
  return[row('Бросков','rolls'),row('Ходов сыграно','moves'),row('Клеток пройдено','steps'),row('Съел чужих фишек','eats'),
    row('Съедено у него','eaten'),row('Полётов','flights'),row('Заходов в туалет','wc'),row('Дублей','doubles'),row('Шестёрок','sixes'),
    ['Фишек в доме',home(a),home(b)]];
}
function awards(){
  const [a,b]=G.pl,s=G.stats,out=[];
  const cmp=(k,txt,ico)=>{if(s[a][k]!==s[b][k]){const w=s[a][k]>s[b][k]?a:b;out.push(`${ico} ${txt}: ${nm(w)} (${s[w][k]})`)}};
  cmp('eats','Главный хищник','🦈');cmp('flights','Любимец полётов','✈️');cmp('doubles','Везунчик на дублях','🎲');cmp('wc','Постоянный гость туалета','🚽');
  if(!out.length)out.push('🤝 Абсолютно равная борьба');
  return out.slice(0,3);
}
const fmtDur=ms=>{const t=Math.round(ms/1000),m=Math.floor(t/60);return `${m}:${String(t%60).padStart(2,'0')}`};
function renderStats(){
  const box=$('stats');box.hidden=!G.win;if(!G.win)return;
  const [a,b]=G.pl;
  box.innerHTML=`<b>Итоги партии</b> · ${fmtDur(G.t1-G.t0)} · бросков всего: ${G.turns}
   <table><tr><th></th><th style="color:${HEX[a]}">${esc(nm(a))}</th><th style="color:${HEX[b]}">${esc(nm(b))}</th></tr>
   ${statRows().map(r=>`<tr><td>${r[0]}</td><td>${r[1]}</td><td>${r[2]}</td></tr>`).join('')}</table>
   ${awards().map(t=>`<div class="aw">${esc(t)}</div>`).join('')}
   <button id="share" class="primary">📷 Скачать картинку результата</button>`;
}
function rr(g,x,y,w,h,r){g.beginPath();g.moveTo(x+r,y);g.arcTo(x+w,y,x+w,y+h,r);g.arcTo(x+w,y+h,x,y+h,r);g.arcTo(x,y+h,x,y,r);g.arcTo(x,y,x+w,y,r);g.closePath()}
function boardCanvas(g,x0,y0,u){
  const k=u/S,X=q=>x0+q*u,Y=r=>y0+r*u;
  rr(g,x0,y0,13*u,13*u,14);g.fillStyle='#e9dcc0';g.fill();
  rr(g,X(5)+3,Y(5)+3,3*u-6,3*u-6,18);g.fillStyle='#3a2e22';g.fill();
  const cellC=(r,q,fill,stroke,lw)=>{rr(g,X(q)+1.5,Y(r)+1.5,u-3,u-3,6);g.fillStyle=fill;g.fill();g.strokeStyle=stroke;g.lineWidth=lw;g.stroke()};
  for(const c in LANE)LANE[c].forEach(([r,q])=>cellC(r,q,HEX[c],'#0004',1));
  for(const c of G.pl){const [x1,y1]=ROT[c](7.1,1.1),[x2,y2]=ROT[c](8.9,2.9);
    rr(g,X(Math.min(x1,x2)),Y(Math.min(y1,y2)),Math.abs(x2-x1)*u,Math.abs(y2-y1)*u,12);g.fillStyle=HEX[c]+'30';g.fill();g.strokeStyle=HEX[c];g.lineWidth=2;g.stroke()}
  for(let i=0;i<N;i++){const [r,q]=rc(i),own=Object.keys(START).find(c=>START[c]===i);
    cellC(r,q,'#f6efdc',own?HEX[own]:'#b49e72',own?3.5:1);
    if(FL[i]!==undefined){const kk=['A','B','C','D'].indexOf(FLID[i]);g.fillStyle=ROAD[kk];g.beginPath();g.arc(X(q)+u/2,Y(r)+u/2,u*.28,0,7);g.fill()}}
  TX.forEach(t=>t.cells.forEach(([r,q])=>cellC(r,q,'#d9b58c','#8a5a2e',2)));
  P.forEach(x=>{const [a,b,s]=pixel(x),px=x0+a*k,py=y0+b*k,r=u*.33*s;
    const gr=g.createRadialGradient(px-r*.3,py-r*.35,r*.1,px,py,r);gr.addColorStop(0,'#fff');gr.addColorStop(.35,HEX[x.color]);gr.addColorStop(1,'#00000099');
    g.fillStyle=gr;g.beginPath();g.arc(px,py,r,0,7);g.fill();g.strokeStyle='#fff';g.lineWidth=2;g.stroke()});
}
function exportImage(){
  const W=1080,H=1560,cv=document.createElement('canvas');cv.width=W;cv.height=H;const g=cv.getContext('2d');
  const bg=g.createLinearGradient(0,0,0,H);bg.addColorStop(0,'#2a2420');bg.addColorStop(1,'#14110f');g.fillStyle=bg;g.fillRect(0,0,W,H);
  const F='system-ui,"Segoe UI",Roboto,Arial,sans-serif';g.textAlign='center';g.textBaseline='middle';
  g.fillStyle='#f1e9dc';g.font=`800 64px ${F}`;g.fillText('ШАРАБЁШКА',W/2,80);
  const w=G.win,[a,b]=G.pl;
  rr(g,90,140,W-180,130,26);g.fillStyle=HEX[w]+'33';g.fill();g.strokeStyle=HEX[w];g.lineWidth=4;g.stroke();
  g.fillStyle='#a39888';g.font=`600 24px ${F}`;g.fillText('ПОБЕДИТЕЛЬ',W/2,175);
  g.fillStyle=HEX[w];g.font=`800 54px ${F}`;g.fillText('🏆 '+nm(w),W/2,230);
  boardCanvas(g,(W-624)/2,300,48);
  let y=968;
  g.font=`700 34px ${F}`;g.fillStyle=HEX[a];g.fillText(nm(a),W/2-300,y);g.fillStyle=HEX[b];g.fillText(nm(b),W/2+300,y);y+=44;
  statRows().forEach((r,i)=>{
    if(i%2===0){rr(g,90,y-20,W-180,40,10);g.fillStyle='#ffffff0d';g.fill()}
    g.fillStyle='#f1e9dc';g.font=`700 26px ${F}`;g.fillText(r[1],W/2-300,y);g.fillText(r[2],W/2+300,y);
    g.fillStyle='#a39888';g.font=`500 24px ${F}`;g.fillText(r[0],W/2,y);y+=42});
  y+=18;g.fillStyle='#e9b44c';g.font=`600 28px ${F}`;
  awards().forEach(t=>{g.fillText(t,W/2,y);y+=42});
  g.fillStyle='#a39888';g.font=`500 22px ${F}`;
  g.fillText(`Партия: ${fmtDur(G.t1-G.t0)} · бросков: ${G.turns} · ${lapLabel(G.noLap)} · ${new Date(G.t1).toLocaleDateString('ru-RU')}`,W/2,H-40);
  cv.toBlob(bl=>{const l=document.createElement('a');l.href=URL.createObjectURL(bl);l.download='sharabeshka-result.png';l.click();setTimeout(()=>URL.revokeObjectURL(l.href),3000)});
}
function dest(x){
  const m=G.opts.find(m=>matches(m,x));if(!m)return null;const c=x.color,d=G.queue[0];
  if(m.k==='enter')return rc(START[c]);
  if(m.k==='home')return LANE[c][m.pc.p+d-LAP-1];
  if(m.k==='step'){const np=m.pc.p+d-(m.lap?LAP:0);return rc(mod(START[c]+np,N))}
  if(m.k==='climb')return m.pc.s===2?rc(TX[m.pc.t].exit):TX[m.pc.t].cells[m.pc.s];
  return null;
}
function pick(i){
  if(!G||G.phase!=='play'||V!==null||isAI(col())||!myTurn()||(G.askLap&&G.askLap.length))return;
  const choices=G.opts.filter(m=>matches(m,P[i])).map(m=>({...m,pc:P[i]}));
  if(!choices.length)return;
  ghost.setAttribute('cx',-99);
  const home=choices.find(m=>m.k==='home'),lap=choices.find(m=>m.k==='step'&&m.lap);
  // Если текущий (первый) кубик слишком велик для входа домой,
  // но второй кубик подходит, разрешаем выбрать «домой позже».
  const second=G.queue[1];
  const homeWithSecond=second!==undefined&&moves(col(),second,true).some(m=>m.pc===P[i]&&m.k==='home');
  // Второй круг всегда доброволен: спрашиваем даже тогда, когда вход в дом
  // сейчас невозможен. В таком случае отказ означает пропуск именно этого кубика.
  if(lap){
    routePending={home,lap,deferred:!home&&homeWithSecond,pc:P[i]};
    $('routeHome').textContent=home?'Войти в дом':homeWithSecond?'Не идти на второй круг (дом возможен следующим кубиком)':'Не идти на второй круг';
    $('routeLap').textContent='Продолжить второй круг';
    $('routeChoice').showModal();return;
  }
  if(ONLINE)return net.send({t:'move',i,choice:'default'});
  play(choices[0],false);
}

/* ===== меню и имена ===== */
let pending=null,routePending=null;
const lapLabel=noLap=>noLap?'без второго круга':'со вторым кругом';
function syncLapUI(){
  document.querySelectorAll('#lapmode [data-lap]').forEach(b=>{const on=(b.dataset.lap==='1')===allowLap;b.classList.toggle('on',on);b.setAttribute('aria-pressed',on)});
  const n=$('modeNote');if(n)n.textContent='Режим: '+lapLabel(!allowLap);
}
function toNames(pair,ai){
  pending={pair,ai};show('names');syncLapUI();
  let n0='Игрок 1',n1='Игрок 2';
  try{n0=localStorage.getItem('shar-n0')||n0;n1=localStorage.getItem('shar-n1')||n1}catch(e){}
  $('d0').style.setProperty('--c',HEX[pair[0]]);$('d1').style.setProperty('--c',HEX[pair[1]]);
  $('n0').value=n0;$('n1').value=ai?'Компьютер':n1;$('n1').disabled=!!ai;$('n0').focus();
}
function go(){
  const {pair,ai}=pending;
  const n0=$('n0').value.trim()||'Игрок 1',n1=ai?'Компьютер':($('n1').value.trim()||'Игрок 2');
  try{localStorage.setItem('shar-n0',n0);if(!ai)localStorage.setItem('shar-n1',n1)}catch(e){}
  start(pair,ai,{[pair[0]]:n0,[pair[1]]:n1},!allowLap);
}

/* ===== события ===== */
document.addEventListener('click',e=>{
  const t=e.target;
  const lm=t.closest&&t.closest('[data-lap]');
  if(lm){allowLap=lm.dataset.lap==='1';try{localStorage.setItem('shar-lap',allowLap?'1':'0')}catch(_){}return syncLapUI()}
  const pair=t.closest('[data-pair]');if(pair)return toNames(pair.dataset.pair.split(','),null);
  const me=t.closest('[data-me]');if(me){const c=me.dataset.me;return toNames([c,OPP[c]],OPP[c])}
  if(t.id==='go')return go();
  const routeButton=t.closest&&t.closest('#routeHome, #routeLap');
  if(routeButton){
    if(!routePending)return;
    const choice=routePending,kind=routeButton.id==='routeHome'?'home':'step';
    const m=kind==='home'?choice.home:choice.lap;
    const i=P.indexOf(choice.pc||m?.pc);
    const d=G.queue[0];
    routePending=null;$('routeChoice').close();
    if(ONLINE){net.send({t:'move',i,choice:kind==='step'?'lap':(m?'home':'decline')});return}
    if(kind==='home'&&!m){
      // Отказ от второго круга — это окончательный пропуск текущего кубика
      // именно для выбранной фишки. Не пересчитываем её же ход: это могло
      // повторно открыть тот же диалог и зациклить отказ.
      hist.push(snapshot());
      if(i>=0)G.lap[i]=false;
      const alternatives=moves(col(),d,false).filter(move=>move.pc!==choice.pc);
      if(alternatives.length){
        G.opts=alternatives;G.stuck=false;render();return;
      }
      // Других фишек, способных сыграть этот кубик, нет: пропускаем его
      // и сразу переходим к следующему кубику (например, к входу в дом).
      G.opts=[];G.queue.shift();
      log(`${nm(col())}: пропускает ${d} (отказ от второго круга)`);
      recFrame(`${nm(col())} пропускает ${d}`);
      step();return;
    }
    if(i>=0)G.lap[i]=kind==='step';
    if(m)play(m,false);return;
  }
  if(t.id==='lapYes')return answerLap(true);
  if(t.id==='lapNo')return answerLap(false);
  if(t.id==='routeCancel'){routePending=null;$('routeChoice').close();return}
  if(t.id==='back')return show('setup');
  if(t.id==='cont')return resume();
  if(t.id==='rulesbtn'||t.id==='rulesbtn2')return $('rules').showModal();
  if(t.id==='rulesclose')return $('rules').close();
  if(t.id==='mute'){muted=!muted;try{localStorage.setItem('shar-mute',muted?'1':'0')}catch(e){}return G&&render()}
  if(!G)return;
  if(t.id==='newgame')return toSetup();
  if(t.id==='undo')return undo();
  if(t.id==='histbtn')return openView();
  if(t.id==='vclose')return closeView();
  if(t.id==='vfirst')return seek(0);
  if(t.id==='vprev')return seek(V-1);
  if(t.id==='vnext')return seek(V+1);
  if(t.id==='vlast')return seek(G.frames.length-1);
  if(t.id==='share')return exportImage();
  if(t.id==='roll'){if(G.aiPaused){G.aiPaused=false;render();return}if(!isAI(col())||G.win)roll();return}
  const p=t.closest('[data-i]');if(p)pick(+p.dataset.i);
});
document.addEventListener('input',e=>{if(e.target.id==='vrange')seek(+e.target.value)});
document.addEventListener('mouseover',e=>{
  if(!G||!ghost)return;
  const t=e.target.closest&&e.target.closest('[data-i]');
  const d=t&&G.phase==='play'&&V===null&&!isAI(col())&&myTurn()?dest(P[+t.dataset.i]):null;
  ghost.setAttribute('cx',d?cx(d[1]):-99);ghost.setAttribute('cy',d?cx(d[0]):-99);
});
document.addEventListener('keydown',e=>{
  if(e.key==='Enter'&&pending&&!$('names').hidden)return go();
  if(!G||$('game').hidden)return;
  if(V!==null){if(e.key==='ArrowLeft')seek(V-1);if(e.key==='ArrowRight')seek(V+1);if(e.key==='Escape')closeView();return}
  if(e.code==='Space'&&G.phase==='roll'&&!isAI(col())&&!$('rules').open&&document.activeElement.tagName!=='INPUT'){e.preventDefault();roll()}
  if((e.ctrlKey||e.metaKey)&&e.key==='z'){e.preventDefault();undo()}
});
refreshCont();syncLapUI();
