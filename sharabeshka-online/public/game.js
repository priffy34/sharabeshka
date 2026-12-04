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
const renderedHTML=new WeakMap();
function renderHTML(element,html){
  if(renderedHTML.get(element)===html)return;
  element.innerHTML=html;
  renderedHTML.set(element,html);
}
function renderText(element,text){
  if(element.textContent!==text)element.textContent=text;
}
let V=null,timer=0,muted=false,ONLINE=false;   // ONLINE — идёт сетевая партия (см. net.js)
const reducedMotion=window.matchMedia('(prefers-reduced-motion: reduce)');
const rollAnimationMs=420;
let localRollGame=null;
let localDice=null;
const isRolling=()=>localRollGame===G||!!G.netRolling;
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
const canAnimate=()=>!reducedMotion.matches&&!document.hidden;
const tableLight=$('table-light');
const pointerLight=matchMedia('(any-hover: hover) and (any-pointer: fine)');
let lightFrame=0,lightX=0,lightY=0;
document.addEventListener('pointermove',event=>{
  if(event.pointerType!=='mouse'||!pointerLight.matches||!canAnimate())return;
  lightX=event.clientX;
  lightY=event.clientY;
  if(lightFrame)return;
  lightFrame=requestAnimationFrame(()=>{
    lightFrame=0;
    tableLight.style.setProperty('--light-position',`translate3d(${lightX}px, ${lightY}px, 0)`);
  });
},{passive:true});
function closeDialog(dialog){
  if(!dialog.open||dialog.hasAttribute('data-closing'))return Promise.resolve();
  if(!canAnimate()){dialog.close();return Promise.resolve()}
  dialog.setAttribute('data-closing','');
  return new Promise(resolve=>{
    const finish=()=>{
      clearTimeout(fallback);
      dialog.removeEventListener('animationend',onEnd);
      if(dialog.open)dialog.close();
      dialog.removeAttribute('data-closing');
      resolve();
    };
    const onEnd=event=>{if(event.target===dialog&&event.animationName==='interface-dialog-out')finish()};
    const fallback=setTimeout(finish,230);
    dialog.addEventListener('animationend',onEnd);
  });
}
document.addEventListener('cancel',event=>{
  if(event.target.tagName!=='DIALOG')return;
  event.preventDefault();
  if(event.target.id==='routeChoice')routePending=null;
  closeDialog(event.target);
},true);
function flashTableLight(){
  if(!canAnimate())return;
  tableLight.getAnimations().forEach(animation=>animation.cancel());
  tableLight.animate([{opacity:.55},{opacity:1,offset:.25},{opacity:.55}],{duration:420});
}
function toast(t){
  const e=$('toast');e.textContent=t;
  e.getAnimations().forEach(a=>a.cancel());
  e.animate([{opacity:1},{opacity:1,offset:.7},{opacity:0}],{duration:900});
}
let pendingFlight=null;
function fx(kind,text,detail){
  if(SIM)return;
  if(kind&&SND[kind])SND[kind]();
  if(kind==='roll')flashTableLight();
  if(kind==='fly'&&detail)pendingFlight=detail;
  if(text)toast(text);
}

/* ===== ход игры ===== */
function start(pair,ai,names,noLap,options){
  clearTimeout(timer);hist=[];V=null;
  const previous=options?.starter&&G?.win?P:null;
  newGame(pair,ai,names,noLap,false,options);
  $('drawPanel').open=false;
  show('game');buildBoard(previous);render();
}
function show(id){
  if(!$(id).hidden)return;
  for(const k of ['setup','names','lobby','game'])$(k).hidden=k!==id;
  if(id!=='game')tableLight.style.removeProperty('--turn-light');
  window.scrollTo(0,0);
}
function roll(){
  if(V!==null||isRolling())return;
  if(G.win){
    if(ONLINE)return net.send({t:'rematch'});
    return start(G.pl,G.ai,G.names,G.noLap,{groups:G.pl.map(colorsOf),mode:G.mode,starter:G.win,series:G.series});
  }
  if(ONLINE){if(canRoll()&&myTurn())net.send({t:'roll'});return}
  if(!canRoll())return;
  const game=G,draw=G.phase==='draw';
  const dice=[die(),die()];
  if(!draw)dice.sort((a,b)=>b-a);
  const finish=()=>{
    if(draw){drawDice(dice);G.dice=dice;render()}
    else rollDice(dice);
  };
  fx('roll');
  if(!canAnimate())return finish();
  localRollGame=game;localDice=dice;render({persist:false});
  setTimeout(()=>{
    if(localRollGame===game){localRollGame=null;localDice=null}
    if(G===game)finish();
  },rollAnimationMs);
}
const canRoll=()=>!isRolling()&&(G.phase==='roll'||G.phase==='draw');
let undoBusy=false;
function canUndo(){
  return !!G&&!G.win&&V===null&&!undoBusy&&hist.length>0&&!isRolling()&&!(G.askLap&&G.askLap.length)&&
    !(isAI(col())&&G.phase==='play'&&!G.aiPaused);   // пока компьютер «думает», отменять нельзя
}
function askUndoPermission(requester,opp){
  const last=G.frames[G.frames.length-1];
  $('undoText').innerHTML=`<b>${esc(nm(opp))}</b>, разрешаете игроку <b>${esc(nm(requester))}</b> отменить последний ход?`+
    (last?`<br><small>${esc(last.d)}</small>`:'');
  return new Promise(res=>{
    const d=$('undoAsk');let done=false;
    const fin=v=>{if(done)return;done=true;d.removeEventListener('close',onClose);closeDialog(d).then(()=>res(v))};
    const onClose=()=>fin(false);               // Esc = отказ
    $('undoYes').onclick=()=>fin(true);$('undoNo').onclick=()=>fin(false);
    d.addEventListener('close',onClose);d.showModal();
  });
}
async function undo(){
  if(!canUndo())return;
  const requester=G.pl[hist[hist.length-1].cur];
  undoBusy=true;clearTimeout(timer);
  const game=G;
  let declined;
  try{
    if(!G.ai)for(const opp of G.pl.filter(c=>c!==requester)){
      const ok=await askUndoPermission(requester,opp);
      if(G!==game)return;
      if(!ok){declined=opp;break}
    }
  }finally{undoBusy=false}
  if(G!==game||G.win)return;
  if(declined){log(`${nm(declined)} не разрешил отмену хода`);render();return}
  const h=hist.pop();
  h.P.forEach((s,i)=>Object.assign(P[i],s));
  Object.assign(G,{cur:h.cur,phase:h.phase,queue:[...h.queue],dice:h.dice,dbl:h.dbl,ate:h.ate,placed:h.placed,declined:h.declined,turns:h.turns,stats:JSON.parse(h.stats),lap:JSON.parse(h.lap),askLap:[]});
  G.frames.length=h.fn;G.log.splice(0,G.log.length-h.logn);G.log.unshift('↶ Ход отменён');
  // Вернулись на ход компьютера — не даём ему сразу переходить заново, пока игрок не решит.
  G.aiPaused=!!G.ai&&isAI(G.pl[h.cur]);
  step();
}
function toSetup(){
  if(ONLINE){if(G&&!confirm('Выйти и закрыть комнату для всех игроков?'))return;net.leave()}
  clearTimeout(timer);routePending=null;closeDialog($('routeChoice'));G=null;V=null;show('setup');refreshCont()
}
function schedule(){
  clearTimeout(timer);
  if(ONLINE)return;                      // в сетевой партии ходами управляет сервер
  if(!G||G.win||V!==null||G.aiPaused||isRolling())return;
  if(G.phase==='play'&&G.stuck){timer=setTimeout(()=>{takeDie();step()},1100);return}
  if(!isAI(col()))return;
  if(canRoll())timer=setTimeout(roll,1000);
  else if(G.phase==='play')timer=setTimeout(()=>play(aiChoose(),true),900);
}

/* ===== просмотр истории ===== */
function openView(){if(!G||isRolling())return;clearTimeout(timer);V=G.frames.length-1;render()}
function closeView(){V=null;paintedPositions=null;render({persist:false})}
function seek(i){if(V===null)return;V=Math.max(0,Math.min(G.frames.length-1,i));render()}

/* ===== сохранение ===== */
function save(){
  if(ONLINE||!G)return;
  try{localStorage.setItem('shar-save',JSON.stringify({P,G:{...G,opts:[]}}))}catch(e){}
}
function refreshCont(){
  const btn=$('cont');
  let game;
  try{game=JSON.parse(localStorage.getItem('shar-save'))?.G}catch(e){}
  btn.hidden=!game;
  btn.textContent=game?.win?'Продолжить серию и взять реванш':'Продолжить сохранённую партию';
}
function resume(){
  try{
    const s=JSON.parse(localStorage.getItem('shar-save'));if(!s.G||s.G.v!==4)throw 0;
    P=s.P;G=s.G;G.opts=[];G.lap=G.lap||{};G.series??=Object.fromEntries(G.pl.map(c=>[c,0]));G.askLap=[];hist=[];V=null;
    G.declined??=[];
    if(G.placed===true)G.placed=P[G.lastIdx]?.color??true;
    if(G.phase==='rolling')G.phase='roll';
    show('game');buildBoard();
    if(G.phase==='play')step();else render();
  }catch(e){try{localStorage.removeItem('shar-save')}catch(_){}refreshCont()}
}

/* ===== отрисовка ===== */
const NS='http://www.w3.org/2000/svg';
const el=(t,a={},p)=>{const e=document.createElementNS(NS,t);for(const k in a)e.setAttribute(k,a[k]);if(p)p.appendChild(e);return e};
const cx=q=>q*S+S/2;
const ROT={yellow:(x,y)=>[x,y],blue:(x,y)=>[13-y,x],red:(x,y)=>[13-x,13-y],green:(x,y)=>[y,13-x]};
const YARD=[[7.6,1.6],[8.4,1.6],[7.6,2.4],[8.4,2.4]];
const yardPos=(c,k)=>{const [x,y]=ROT[c](...YARD[k]);return[x*S,y*S]};
const ROAD={A:'#337699',B:'#a05226',C:'#7452a3',D:'#207451'};
const flightPaths=Object.entries(FL).filter(([a,b])=>+a<b).map(([a,b])=>{
  const [ay,ax]=rc(+a).map(q=>q+.5),[by,bx]=rc(b).map(q=>q+.5);
  const mx=(ax+bx)/2,my=(ay+by)/2;
  // Все четыре дуги отведены от лестниц к центру на одинаковое расстояние.
  return {from:+a,to:b,ax,ay,bx,by,mx:mx+Math.sign(6.5-mx)*.95,my:my+Math.sign(6.5-my)*.95,color:ROAD[FLID[a]]};
});
let pieceEls=[],ghost=null,paintedPositions=null,restarting=false,paintedWinner=null;
const flightTrails=new Map(),homeTiles=new Map();
function buildBoard(previous=null){
  paintedPositions=previous?piecePositions(previous):null;restarting=!!previous;paintedWinner=null;
  flightTrails.clear();homeTiles.clear();
  const w=13*S,svg=el('svg',{viewBox:`0 0 ${w} ${w}`,role:'group','aria-label':'Игровое поле'});
  const defs=el('defs',{},svg);
  for(const c in HEX){const g=el('radialGradient',{id:'g'+c,cx:'.35',cy:'.3',r:'.8'},defs);
    el('stop',{offset:'0','stop-color':'#fff','stop-opacity':'.85'},g);el('stop',{offset:'.35','stop-color':HEX[c]},g);el('stop',{offset:'1','stop-color':'#000','stop-opacity':'.55'},g)}
  el('rect',{width:w,height:w,fill:'#e9dcc0'},svg);
  const cellR=(r,q,fill,stroke='#b49e72',sw=1.5)=>el('rect',{x:q*S+1.5,y:r*S+1.5,width:S-3,height:S-3,rx:7,fill,stroke,'stroke-width':sw},svg);
  const txt=(r,q,t,sz=20,fill='#5a4a2e',dx=0,dy=0)=>{const e=el('text',{x:cx(q)+dx,y:cx(r)+dy,class:'lb','font-size':sz,fill},svg);e.textContent=t};
  el('rect',{x:5*S+4,y:5*S+4,width:3*S-8,height:3*S-8,rx:26,fill:'#3a2e22',stroke:'#7a6440','stroke-width':3},svg);
  txt(5.22,6,'ЯМА',17,'#ddc497');
  for(const {from,ax,ay,bx,by,mx,my,color} of flightPaths){
    const d=`M ${ax*S} ${ay*S} Q ${mx*S} ${my*S} ${bx*S} ${by*S}`;
    el('path',{d,fill:'none',stroke:color,'stroke-width':S*.24,opacity:.15},svg);
    el('path',{d,fill:'none',stroke:color,'stroke-width':2.5,'stroke-dasharray':'4 7','stroke-linecap':'round',opacity:.82},svg);
    flightTrails.set(from,el('path',{d,fill:'none',stroke:color,'stroke-width':5,'stroke-linecap':'round',
      pathLength:100,'stroke-dasharray':'20 100',opacity:0,'pointer-events':'none'},svg));
  }
  for(const c in LANE)homeTiles.set(c,LANE[c].map(([r,q])=>{
    cellR(r,q,HEX[c],'#0004');
    return el('rect',{x:q*S+2,y:r*S+2,width:S-4,height:S-4,rx:7,fill:'#fff2a1',opacity:0,'pointer-events':'none'},svg);
  }));
  // «дворы» — место фишек вне поля, рядом с их выходом
  for(const c of G.pl.flatMap(colorsOf)){
    const [x1,y1]=ROT[c](7.1,1.1),[x2,y2]=ROT[c](8.9,2.9);
    el('rect',{x:Math.min(x1,x2)*S,y:Math.min(y1,y2)*S,width:Math.abs(x2-x1)*S,height:Math.abs(y2-y1)*S,rx:16,fill:HEX[c],'fill-opacity':.14,stroke:HEX[c],'stroke-width':2.5,'stroke-dasharray':'6 5'},svg);
    for(let k=0;k<4;k++){const [px,py]=yardPos(c,k);el('circle',{cx:px,cy:py,r:S*.27,fill:'none',stroke:HEX[c],'stroke-opacity':.5,'stroke-width':2},svg)}
  }
  for(let i=0;i<N;i++){const [r,q]=rc(i),own=Object.keys(START).find(c=>START[c]===i);
    cellR(r,q,own?'#f6ecd2':'#f6efdc',own?HEX[own]:'#b49e72',own?4.5:1.5);
    if(own)txt(r,q,'6',26,own==='yellow'?'#a88414':HEX[own]);
    if(FL[i]!==undefined){
      el('circle',{cx:cx(q),cy:cx(r),r:17,fill:ROAD[FLID[i]]},svg);txt(r,q,FLID[i],22,'#fff')}}
  TX.forEach(t=>{
    const e=rc(t.ent), first=t.cells[0];
    // Направление входа вычисляется отдельно для каждого туалета.
    const ax=cx(e[1]), ay=cx(e[0]), dx=first[1]-e[1], dy=first[0]-e[0];
    const len=Math.hypot(dx,dy), ux=dx/len, uy=dy/len, px=-uy, py=ux;
    const tip=[ax+ux*15,ay+uy*15], back=[ax-ux*10,ay-uy*10];
    el('polygon',{points:`${tip[0]},${tip[1]} ${back[0]+px*9},${back[1]+py*9} ${back[0]-px*9},${back[1]-py*9}`,fill:'#8a5a2e',stroke:'#f6efdc','stroke-width':1.5,'stroke-linejoin':'round'},svg);
    t.cells.forEach(([r,q],j)=>{cellR(r,q,'#d9b58c','#8a5a2e',2.5);txt(r,q,j?3:1,24,'#6b4220')});
    const [r,q]=rc(t.exit);
    txt(r,q,'6',16,'#8a5a2e',Math.sign(q-6)*14,Math.sign(r-6)*14);
  });
  const layer=el('g',{},svg);
  ghost=el('circle',{id:'ghost',r:S*.36,cx:-99,cy:-99},svg);
  pieceEls=P.map((x,i)=>{
    const g=el('g',{class:'pc','data-i':i,role:'button',tabindex:'-1','aria-disabled':'true',
      'aria-label':`${NAME[x.color]} · фишка ${i%4+1}`},layer);
    el('circle',{cy:2.5,r:S*.34,fill:'#000','fill-opacity':.26,'pointer-events':'none'},g);
    el('circle',{r:S*.43,fill:'transparent'},g);
    el('circle',{class:'ring',r:S*.4},g);
    el('circle',{r:S*.33,fill:`url(#g${x.color})`,stroke:'#fff','stroke-width':2.5},g);
    return g});
  $('svgbox').replaceChildren(svg);
}
const myTurn=()=>!ONLINE||col()===G.me;
const isSel=x=>!isRolling()&&myTurn()&&!isAI(col())&&(G.opts.some(m=>matches(m,x))||(G.askLap&&G.askLap[0]===P.indexOf(x)));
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
  return[5.55*S+(j%4)*S*.62,6.05*S+Math.floor(j/4)*S*.62,.8];
}
const pieceTransform=([x,y,s])=>`translate(${x}px, ${y}px) scale(${s})`;
const piecePositions=pieces=>pieces.map(x=>({position:pixel(x,pieces),st:x.st,s:x.s}));
function flightFrames(previous,next,flight){
  const road=flightPaths.find(path=>path.from===Math.min(flight.from,flight.to));
  const reverse=road.from!==flight.from;
  const frames=[{transform:pieceTransform(previous),offset:0}];
  for(let i=0;i<=6;i++){
    const t=reverse?1-i/6:i/6,u=1-t;
    const x=(u*u*road.ax+2*u*t*road.mx+t*t*road.bx)*S;
    const y=(u*u*road.ay+2*u*t*road.my+t*t*road.by)*S;
    frames.push({transform:pieceTransform([x,y,1+.18*Math.sin(Math.PI*t)]),offset:.19+i*.125});
  }
  frames.push({transform:pieceTransform(next),offset:1});
  const trail=flightTrails.get(road.from);
  trail.animate([{opacity:0,strokeDashoffset:reverse?-100:20},{opacity:.9,offset:.18},
    {opacity:.85,offset:.8},{opacity:0,strokeDashoffset:reverse?20:-100}],{duration:420});
  return frames;
}
function drawPieces(L,selFn,last){
  const previous=paintedPositions,flight=pendingFlight,live=V===null;
  const positions=piecePositions(L);
  pendingFlight=null;
  L.forEach((x,i)=>{const g=pieceEls[i],next=positions[i].position,transform=pieceTransform(next);
    if(g.style.transform!==transform){
      g.getAnimations().forEach(animation=>animation.cancel());
      g.style.transform=transform;
      if(previous&&live&&canAnimate()){
        const old=previous[i],from=old.position;
        if(pieceTransform(from)!==transform){
          const positions=[{transform:pieceTransform(from)},{transform}];
          let frames=positions,delay=0,duration=190;
          if(flight?.i===i){
            frames=flightFrames(from,next,flight);duration=420;
          }else if(!restarting&&x.st==='pit'&&old.st!=='pit'){
            frames=[positions[0],{transform:pieceTransform([next[0],next[1],.38]),opacity:.6,offset:.77},positions[1]];
            duration=280;delay=flight?220:55;
          }else if(!restarting&&x.st==='toi'&&old.st!=='toi'){
            const [r,q]=rc(TX[x.t].ent);
            frames=[positions[0],{transform:pieceTransform([cx(q),cx(r),.85]),offset:.72},positions[1]];
            duration=260;delay=old.st==='ring'?90:0;
          }else if(!restarting&&old.st==='toi'){
            delay=(2-old.s)*45;
          }else if(restarting){
            delay=(i%4)*24;
          }
          g.animate(frames,{duration,delay,fill:'backwards',easing:'ease-out'});
        }
      }
    }else if(!live){
      g.getAnimations().forEach(animation=>animation.cancel());
    }
    const sel=selFn(x);
    if(g.classList.toggle('sel',sel)!==(g.getAttribute('tabindex')==='0')){
      g.setAttribute('tabindex',sel?'0':'-1');g.setAttribute('aria-disabled',String(!sel));
    }
    g.classList.toggle('last',i===last&&!sel);
  });
  paintedPositions=positions;
  restarting=false;
}
const colorDots=colors=>colors.map(c=>`<i style="--c:${HEX[c]}" title="${NAME[c]}"></i>`).join('');
function playersHTML(L,active){
  return G.pl.map(c=>{
    const colors=colorsOf(c),mine=L.filter(x=>colors.includes(x.color));
    return `<div class="pl${c===active?' act':''}${isAI(c)?' ai':''}${ONLINE&&c===G.me?' me':''}${G.offline?.[c]?' offl':''}" style="--c:${HEX[c]}"><div class="colorDots">${colorDots(colors)}</div><span class="nm">${esc(nm(c))}<small>${colors.map(k=>NAME[k]).join(' · ')}</small></span>
      <div class="st"><span>Вне поля: ${mine.filter(x=>x.st==='off').length}</span><span>Яма: ${mine.filter(x=>x.st==='pit').length}</span><span>Дом: ${mine.filter(x=>x.st==='home').length}/${mine.length}</span></div></div>`}).join('');
}
function renderDraw(){
  const box=$('drawResults');
  $('drawPanel').hidden=!G.draw;
  if(!G.draw)return;
  const {round,eligible,rolls}=G.draw;
  renderHTML(box,(round>1?`<b>Переброс · раунд ${round}</b>`:'')+eligible.map(c=>{
    const dice=rolls[c];
    return `<div>${esc(nm(c))} · ${dice?`${dice.join(' + ')} = <b>${dice[0]+dice[1]}</b>`:'ожидает броска'}</div>`;
  }).join(''));
}
const FACES=[[4],[0,8],[0,4,8],[0,2,6,8],[0,2,4,6,8],[0,2,3,5,6,8]];
const diceHTML=(dice,cls)=>(dice.length?dice:[null,null]).map((v,i)=>{
  const classes=cls(i);
  if(v===null)return `<div class="die${classes} idle" role="img" aria-label="Кубик ещё не брошен"></div>`;
  const pips=Array.from({length:9},(_,k)=>FACES[v-1].includes(k)?'<b></b>':'<span></span>').join('');
  return `<div class="die${classes}" role="img" aria-label="Кубик: ${v}">${pips}</div>`;
}).join('');
function renderMatchStatus(drawing){
  renderHTML($('players'),playersHTML(P,G.win?null:col()));
  renderHTML($('turn'),(G.win?`<span>🏆 Победил: ${esc(nm(G.win))}</span>`:
    `<span class="turn-name"><span class="colorDots">${colorDots(colorsOf(col()))}</span><span>${drawing?'Жеребьёвка':'Ходит'}: ${esc(nm(col()))}</span></span>`)+
    `<span class="modetag">${lapLabel(G.noLap)}</span>`);
  renderHTML($('series'),'<span>Счёт</span>'+G.pl.map(c=>`<span class="score-player">${colorDots(colorsOf(c))} ${esc(nm(c))} <b data-score="${c}">${G.series[c]}</b></span>`).join(''));
  const light=HEX[G.win||col()];
  if(tableLight.style.getPropertyValue('--turn-light')!==light){
    tableLight.style.setProperty('--turn-light',light);
    if(canAnimate()){
      const accent=$('turn-flash');
      accent.style.setProperty('--active-color',light);
      accent.getAnimations().forEach(animation=>animation.cancel());
      accent.animate([{opacity:0,transform:'scaleX(.22)'},{opacity:.9,offset:.36},{opacity:0,transform:'scaleX(1)'}],
        {duration:420,easing:'ease-out'});
    }
  }
  if(G.win&&paintedWinner!==G.win){
    paintedWinner=G.win;
    if(canAnimate()){
      for(const color of colorsOf(G.win)){
        homeTiles.get(color).forEach((tile,i)=>tile.animate([{opacity:0},{opacity:.74},{opacity:0}],
          {duration:460,delay:150+i*64}));
      }
      $('series').querySelector(`[data-score="${G.win}"]`).animate(
        [{transform:'scale(1)'},{transform:'scale(1.42)',color:'#ffe3a2'},{transform:'scale(1)'}],
        {duration:470,delay:150});
    }
  }
}
function renderControls(rolling){
  const d=G.queue[0],ai=isAI(col());
  const ci=G.phase==='play'?G.dice.length-G.queue.length:-1;
  const tray=$('dice'),faces=(localRollGame===G&&localDice)||G.netDice||G.dice;
  renderHTML(tray,diceHTML(faces,i=>rolling?' rolling':(i===ci?' cur':'')+(G.phase==='play'&&i<ci?' done':'')));
  renderText($('hint'),G.win&&ONLINE?`Реванш: ${G.rematch.length} из ${G.pl.length}`:'');
  const asking=!G.win&&G.askLap&&G.askLap.length>0&&!ai;
  $('viewbar').hidden=true;$('lapask').hidden=!asking;
  if(asking){const x=P[G.askLap[0]];
    $('laptext').textContent=`Выпало ${d}: подсвеченная фишка (${NAME[x.color].toLowerCase()}) может пойти на второй круг. Идти?${G.askLap.length>1?' Таких фишек несколько — спрошу про каждую.':''}`}
  const accepted=G.rematch?.includes(G.meSlot);
  renderText($('roll'),G.win?(accepted?'Реванш подтверждён':'Реванш'):G.aiPaused?'▶ Пусть компьютер ходит':'Бросить кубики');
  $('roll').disabled=G.win?!!accepted:asking||!G.aiPaused&&(!canRoll()||ai||!myTurn());
  $('undo').disabled=!canUndo();
  $('undo').title=ONLINE?'Отмена хода доступна за одним экраном':G.ai?'Отменить последний ход (можно отменить ход компьютера и свой предыдущий)':'Для отмены хода нужно согласие остальных игроков';
  $('histbtn').disabled=rolling||G.frames.length<2;
}
function renderMute(){
  renderText($('mute'),muted?'🔇':'🔊');$('mute').setAttribute('aria-label',muted?'Включить звук':'Выключить звук');
}
function render({persist=true}={}){
  if(V!==null)return renderView();
  const drawing=G.phase==='draw',rolling=isRolling();
  drawPieces(P,isSel,G.lastIdx);
  renderMatchStatus(drawing);
  renderDraw();
  renderControls(rolling);
  renderMute();
  renderHTML($('log'),G.log.slice(0,40).map(t=>`<div>${esc(t)}</div>`).join(''));
  renderStats();
  if(persist)save();
  schedule();
}
function renderView(){
  const f=G.frames[V],n=G.frames.length;
  drawPieces(f.P,()=>false,f.idx);
  renderHTML($('players'),playersHTML(f.P,G.pl[f.cur]));
  renderHTML($('turn'),'⏪ Просмотр истории');
  renderHTML($('dice'),diceHTML(f.dice,()=>''));
  $('hint').textContent=`Шаг ${V+1} из ${n}: ${f.d}`;
  $('roll').disabled=true;$('drawPanel').hidden=true;$('lapask').hidden=true;$('viewbar').hidden=false;
  $('vrange').max=n-1;$('vrange').value=V;
  $('undo').disabled=true;$('histbtn').disabled=true;
}
/* ===== статистика и картинка ===== */
function statRows(){
  const s=G.stats,home=c=>P.filter(x=>owner(x.color)===c&&x.st==='home').length;
  const row=(l,k)=>[l,...G.pl.map(c=>s[c][k])];
  return[row('Бросков','rolls'),row('Ходов сыграно','moves'),row('Клеток пройдено','steps'),row('Съел чужих фишек','eats'),
    row('Съедено у него','eaten'),row('Полётов','flights'),row('Заходов в туалет','wc'),row('Дублей','doubles'),row('Шестёрок','sixes'),
    ['Фишек в доме',...G.pl.map(home)]];
}
function awards(){
  const s=G.stats,out=[];
  const cmp=(k,txt,ico)=>{
    const high=Math.max(...G.pl.map(c=>s[c][k])),leaders=G.pl.filter(c=>s[c][k]===high);
    if(leaders.length===1)out.push(`${ico} ${txt}: ${nm(leaders[0])} (${high})`);
  };
  cmp('eats','Главный хищник','🦈');cmp('flights','Любимец полётов','✈️');cmp('doubles','Везунчик на дублях','🎲');cmp('wc','Постоянный гость туалета','🚽');
  return out.slice(0,3);
}
const fmtDur=ms=>{const t=Math.round(ms/1000),m=Math.floor(t/60);return `${m}:${String(t%60).padStart(2,'0')}`};
function renderStats(){
  const box=$('stats');box.hidden=!G.win;if(!G.win)return;
  renderHTML(box,`<b>Итоги партии</b> · ${fmtDur(G.t1-G.t0)} · бросков всего: ${G.turns}
   <table><tr><th></th>${G.pl.map(c=>`<th style="color:${HEX[c]}">${esc(nm(c))}</th>`).join('')}</tr>
   ${statRows().map(r=>`<tr>${r.map(v=>`<td>${v}</td>`).join('')}</tr>`).join('')}</table>
   ${awards().map(t=>`<div class="aw">${esc(t)}</div>`).join('')}
   <button id="share" class="primary">📷 Скачать картинку результата</button>`);
}
function rr(g,x,y,w,h,r){g.beginPath();g.moveTo(x+r,y);g.arcTo(x+w,y,x+w,y+h,r);g.arcTo(x+w,y+h,x,y+h,r);g.arcTo(x,y+h,x,y,r);g.arcTo(x,y,x+w,y,r);g.closePath()}
function boardCanvas(g,x0,y0,u){
  const k=u/S,X=q=>x0+q*u,Y=r=>y0+r*u;
  rr(g,x0,y0,13*u,13*u,14);g.fillStyle='#e9dcc0';g.fill();
  rr(g,X(5)+3,Y(5)+3,3*u-6,3*u-6,18);g.fillStyle='#3a2e22';g.fill();
  for(const {ax,ay,bx,by,mx,my,color} of flightPaths){
    g.save();g.strokeStyle=color;g.lineWidth=2;g.setLineDash([4,7]);
    g.beginPath();g.moveTo(X(ax),Y(ay));g.quadraticCurveTo(X(mx),Y(my),X(bx),Y(by));g.stroke();g.restore();
  }
  const cellC=(r,q,fill,stroke,lw)=>{rr(g,X(q)+1.5,Y(r)+1.5,u-3,u-3,6);g.fillStyle=fill;g.fill();g.strokeStyle=stroke;g.lineWidth=lw;g.stroke()};
  for(const c in LANE)LANE[c].forEach(([r,q])=>cellC(r,q,HEX[c],'#0004',1));
  for(const c of G.pl.flatMap(colorsOf)){const [x1,y1]=ROT[c](7.1,1.1),[x2,y2]=ROT[c](8.9,2.9);
    rr(g,X(Math.min(x1,x2)),Y(Math.min(y1,y2)),Math.abs(x2-x1)*u,Math.abs(y2-y1)*u,12);g.fillStyle=HEX[c]+'30';g.fill();g.strokeStyle=HEX[c];g.lineWidth=2;g.stroke()}
  for(let i=0;i<N;i++){const [r,q]=rc(i),own=Object.keys(START).find(c=>START[c]===i);
    cellC(r,q,'#f6efdc',own?HEX[own]:'#b49e72',own?3.5:1);
    if(FL[i]!==undefined){
      g.fillStyle=ROAD[FLID[i]];g.beginPath();g.arc(X(q+.5),Y(r+.5),u*.31,0,2*Math.PI);g.fill();
      g.fillStyle='#fff';g.font=`800 ${Math.round(u*.36)}px system-ui`;g.fillText(FLID[i],X(q+.5),Y(r+.5));
    }}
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
  const w=G.win;
  rr(g,90,140,W-180,130,26);g.fillStyle=HEX[w]+'33';g.fill();g.strokeStyle=HEX[w];g.lineWidth=4;g.stroke();
  g.fillStyle='#a39888';g.font=`600 24px ${F}`;g.fillText('ПОБЕДИТЕЛЬ',W/2,175);
  g.fillStyle=HEX[w];g.font=`800 54px ${F}`;g.fillText('🏆 '+nm(w),W/2,230);
  boardCanvas(g,(W-624)/2,300,48);
  let y=968;
  const width=630/G.pl.length,x=i=>390+width*(i+.5);
  g.font=`700 30px ${F}`;
  G.pl.forEach((c,i)=>{g.fillStyle=HEX[c];g.fillText(nm(c),x(i),y,width-12)});y+=44;
  statRows().forEach((r,i)=>{
    if(i%2===0){rr(g,90,y-20,W-180,40,10);g.fillStyle='#ffffff0d';g.fill()}
    g.fillStyle='#f1e9dc';g.font=`700 26px ${F}`;r.slice(1).forEach((value,j)=>g.fillText(value,x(j),y));
    g.fillStyle='#a39888';g.font=`500 24px ${F}`;g.fillText(r[0],240,y,286);y+=42});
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
  if(!G||G.phase!=='play'||isRolling()||V!==null||isAI(col())||!myTurn()||(G.askLap&&G.askLap.length))return;
  const choices=G.opts.filter(m=>matches(m,P[i])).map(m=>({...m,pc:P[i]}));
  if(!choices.length)return;
  ghost.setAttribute('cx',-99);
  const home=choices.find(m=>m.k==='home'),lap=choices.find(m=>m.k==='step'&&m.lap);
  // Если текущий (первый) кубик слишком велик для входа домой,
  // но второй кубик подходит, разрешаем выбрать «домой позже».
  const second=G.queue[1];
  const homeWithSecond=second!==undefined&&turnMoves(second,true).some(m=>m.pc===P[i]&&m.k==='home');
  // Второй круг всегда доброволен: спрашиваем даже тогда, когда вход в дом
  // сейчас невозможен. В таком случае отказ означает пропуск именно этого кубика.
  if(lap){
    routePending={home,lap,i};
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
const setupModeTitles={
  'yellow,red':'Жёлтый и красный','green,blue':'Зелёный и синий',
  teams:'Два выхода',three:MODE_LABELS.three,four:MODE_LABELS.four
};
function renderModePickers(){
  const markerGroup=colors=>`<span class="colorDots">${colorDots(colors)}</span>`;
  const cards=Object.entries(MODES).map(([mode,groups])=>{
    const teams=groups.some(colors=>colors.length>1);
    const colors=groups.flat();
    const markers=teams?groups.map(markerGroup).join(''):markerGroup(colors);
    const title=setupModeTitles[mode];
    const description=teams?groups.map(group=>group.map(color=>NAME[color].toLowerCase()).join(' и ')).join(' против '):
      colors.length>2?colors.map(color=>NAME[color].toLowerCase()).join(', '):'';
    const klass=colors.length===2?'mode-option mode-pair':'mode-option';
    return {mode,klass,markers,title,description};
  });
  for(const picker of document.querySelectorAll('[data-mode-picker]')){
    const action=picker.dataset.modePicker;
    const options=action==='me'?['yellow','red','green','blue'].map(color=>({
      mode:color,klass:'mode-option',markers:markerGroup([color]),title:NAME[color]
    })):cards;
    renderHTML(picker,options.map(({mode,klass,markers,title,description})=>
      `<button type="button" class="${klass}" data-${action}="${mode}"${description?` aria-description="${esc(description)}"`:''}>
        <span class="mode-colors" aria-hidden="true">${markers}</span><span>${esc(title)}</span>
      </button>`).join(''));
  }
}
function syncLapUI(){
  document.querySelectorAll('#lapmode [data-lap]').forEach(b=>{const on=(b.dataset.lap==='1')===allowLap;b.classList.toggle('on',on);b.setAttribute('aria-pressed',on)});
  if(pending)$('modeNote').textContent=[MODE_LABELS[pending.mode],lapLabel(!allowLap)].join(' · ');
}
function toNames(mode,ai,groups=MODES[mode]){
  pending={mode,groups,ai};show('names');syncLapUI();
  $('nameFields').innerHTML=groups.map((colors,i)=>`<label class="nrow"><span class="colorDots">${colorDots(colors)}</span>
    <input id="n${i}" maxlength="14" aria-label="Имя игрока ${i+1}" autocomplete="off"></label>`).join('');
  groups.forEach((colors,i)=>{
    const input=$('n'+i),computer=colors[0]===ai;
    let name='Игрок '+(i+1);
    try{name=localStorage.getItem('shar-n'+i)||name}catch(e){}
    input.value=computer?'Компьютер':name;
    input.disabled=computer;
  });
  $('n0').focus();
}
function go(){
  const {mode,groups,ai}=pending,pair=groups.map(colors=>colors[0]);
  const names=Object.fromEntries(pair.map((c,i)=>{
    const name=$('n'+i).value.trim()||'Игрок '+(i+1);
    try{if(c!==ai)localStorage.setItem('shar-n'+i,name)}catch(e){}
    return[c,name];
  }));
  start(pair,ai,names,!allowLap,{mode,groups});
}

/* ===== события ===== */
document.addEventListener('click',e=>{
  const t=e.target;
  if(t.closest('dialog[data-closing]'))return;
  const setup=t.closest('[data-setup]');
  if(setup){
    const mode=setup.getAttribute('aria-expanded')==='true'?null:setup.dataset.setup;
    $('setup-settings').hidden=!mode;
    document.querySelectorAll('[data-setup]').forEach(button=>{
      const selected=button.dataset.setup===mode;
      button.setAttribute('aria-expanded',selected);
      $('setup-'+button.dataset.setup).hidden=!selected;
    });
    return;
  }
  const lm=t.closest&&t.closest('[data-lap]');
  if(lm){allowLap=lm.dataset.lap==='1';try{localStorage.setItem('shar-lap',allowLap?'1':'0')}catch(_){}return syncLapUI()}
  const pair=t.closest('[data-pair]');if(pair)return toNames(pair.dataset.pair,null);
  const me=t.closest('[data-me]');
  if(me){const c=me.dataset.me,mode=['yellow','red'].includes(c)?'yellow,red':'green,blue';return toNames(mode,OPP[c],[[c],[OPP[c]]])}
  if(t.id==='go')return go();
  const routeButton=t.closest&&t.closest('#routeHome, #routeLap');
  if(routeButton){
    if(!routePending)return;
    const choice=routePending,kind=routeButton.id==='routeHome'?'home':'step';
    const m=kind==='home'?choice.home:choice.lap;
    const {i}=choice;
    routePending=null;closeDialog($('routeChoice'));
    if(ONLINE){net.send({t:'move',i,choice:kind==='step'?'lap':(m?'home':'decline')});return}
    if(kind==='home'&&!m)return declineLap(i);
    if(i>=0)G.lap[i]=kind==='step';
    if(m)play(m,false);return;
  }
  if(t.id==='lapYes')return answerLap(true);
  if(t.id==='lapNo')return answerLap(false);
  if(t.id==='routeCancel'){routePending=null;return closeDialog($('routeChoice'))}
  if(t.id==='back')return show('setup');
  if(t.id==='cont')return resume();
  if(t.id==='rulesbtn'||t.id==='rulesbtn2')return $('rules').showModal();
  if(t.id==='rulesclose')return closeDialog($('rules'));
  if(t.id==='mute'){muted=!muted;try{localStorage.setItem('shar-mute',muted?'1':'0')}catch(e){}return renderMute()}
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
  if(t.id==='roll'){if(G.aiPaused){G.aiPaused=false;render();return}if(!$('roll').disabled)roll();return}
  const p=t.closest('[data-i]');if(p)pick(+p.dataset.i);
});
document.addEventListener('input',e=>{if(e.target.id==='vrange')seek(+e.target.value)});
document.addEventListener('mouseover',e=>{
  if(!G||!ghost)return;
  const t=e.target.closest&&e.target.closest('[data-i]');
  const d=t&&G.phase==='play'&&!isRolling()&&V===null&&!isAI(col())&&myTurn()?dest(P[+t.dataset.i]):null;
  ghost.setAttribute('cx',d?cx(d[1]):-99);ghost.setAttribute('cy',d?cx(d[0]):-99);
});
document.addEventListener('keydown',e=>{
  if(e.key==='Enter'&&pending&&!$('names').hidden&&e.target.matches('#nameFields input'))return go();
  if(!G||$('game').hidden)return;
  if(document.querySelector('dialog[open]'))return;
  if(V!==null){
    if(e.target.matches('input'))return;
    if(e.key==='ArrowLeft')seek(V-1);if(e.key==='ArrowRight')seek(V+1);if(e.key==='Escape')closeView();return;
  }
  if((e.key==='Enter'||e.code==='Space')&&e.target.matches('.pc.sel')){
    e.preventDefault();pick(+e.target.dataset.i);return;
  }
  if(e.code==='Space'&&canRoll()&&!isAI(col())&&myTurn()&&!e.target.matches('input, button, summary')){
    e.preventDefault();roll();
  }
  if((e.ctrlKey||e.metaKey)&&e.key==='z'){e.preventDefault();undo()}
});
const desktopDetails=window.matchMedia('(min-width: 821px) and (min-height: 541px)');
const syncDetails=()=>{$('match-details').open=desktopDetails.matches};
desktopDetails.addEventListener('change',syncDetails);
syncDetails();refreshCont();renderModePickers();syncLapUI();
