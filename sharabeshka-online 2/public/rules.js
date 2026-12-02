'use strict';
/* ===== ПРАВИЛА ИГРЫ «ШАРАБЁШКА» =====
   Этот файл используют и браузер (одиночная игра), и сервер (сетевая игра).
   Здесь нет ничего про экран: только поле, фишки, кубики и правила. */
const N=48,LAP=48,LAST=52;          // p=0 старт, p=48 снова клетка старта (круг пройден), p=49..52 — клетки дома
const START={yellow:6,blue:18,red:30,green:42};
const NAME={yellow:'Жёлтый',blue:'Синий',red:'Красный',green:'Зелёный'};
const FL={4:44,44:4,8:16,16:8,20:28,28:20,32:40,40:32};
const FLID={4:'A',44:'A',8:'B',16:'B',20:'C',28:'C',32:'D',40:'D'};
const TX=[{ent:45,exit:0,cells:[[2,1],[1,1]]},{ent:9,exit:12,cells:[[1,10],[1,11]]},
 {ent:21,exit:24,cells:[[10,11],[11,11]]},{ent:33,exit:36,cells:[[11,2],[11,1]]}];
const TOI={45:0,9:1,21:2,33:3},NEED=[1,3,6];
const mod=(a,n)=>((a%n)+n)%n;

/* ===== состояние ===== */
let G=null,P=[],SIM=false,hist=[];
const nm=c=>(G&&G.names&&G.names[c])||NAME[c];
const cell=x=>mod(START[x.color]+x.p,N);
const ringAt=(cl,ex)=>P.find(y=>y!==ex&&y.st==='ring'&&cell(y)===cl);
const col=()=>G.pl[G.cur];
const isAI=c=>!!G&&G.ai===c;
const log=t=>{if(!SIM){G.log.unshift(t);G.logN=(G.logN||0)+1;if(G.online&&G.log.length>100)G.log.pop()}};
const die=()=>1+Math.floor(Math.random()*6);
function matches(m,x){return m.pc===x||((x.st==='off'||x.st==='pit')&&m.pc.color===x.color&&m.pc.st===x.st)}

/* ===== правила: ходы ===== */
function blocked(c,q){
  if(q<=LAP)return !!ringAt(mod(START[c]+q,N));
  return P.some(y=>y.color===c&&y.st==='home'&&y.p===q);
}
function chainOK(x){
  if(x.s===2){const o=ringAt(TX[x.t].exit);return !(o&&o.color===x.color)}
  const o=P.find(y=>y.st==='toi'&&y.t===x.t&&y.s===x.s+1);
  return o?chainOK(o):true;
}
function moves(c,d,raw){
  const out=[],mine=P.filter(x=>x.color===c);
  if(d===6){
    const off=mine.find(x=>x.st==='off');
    if(off&&!G.placed){const o=ringAt(START[c]);if(!(o&&o.color===c))out.push({pc:off,k:'enter'})}
    const pit=mine.find(x=>x.st==='pit');if(pit)out.push({pc:pit,k:'unpit'});
  }
  for(const x of mine){
    if(x.st==='home'){
      const np=x.p+d;
      if(np<=LAST&&!P.some(y=>y!==x&&y.color===c&&y.st==='home'&&y.p===np)){
        let ok=true;for(let q=x.p+1;q<np;q++)if(blocked(c,q)){ok=false;break}
        if(ok)out.push({pc:x,k:'home'});
      }
    }else if(x.st==='ring'){
      const np=x.p+d;
      // До пересечения финишной черты проверяем занятые клетки маршрута.
      let ok=true;
      for(let q=x.p+1;q<Math.min(np,LAP+1);q++)if(blocked(c,q)){ok=false;break}
      if(!ok)continue;
      if(np<=LAP){
        const cl=mod(START[c]+np,N),o=ringAt(cl);
        if(o&&o.color===c)continue;
        // Нельзя остановиться на клетке полёта, если его выход занят своей фишкой.
        if(FL[cl]!==undefined){const exit=ringAt(FL[cl]);if(exit&&exit.color===c)continue}
        out.push({pc:x,k:'step'});
      }else{
        // При пересечении старта можно выбрать дом (если хватает броска)
        // либо начать следующий круг. При нехватке клеток для дома остаётся круг.
        // Путь в дом: клетки дома между стартом и целью должны быть свободны.
        let homeOk=np<=LAST&&!P.some(y=>y.color===c&&y.st==='home'&&y.p===np);
        for(let q=LAP+1;homeOk&&q<np;q++)if(blocked(c,q))homeOk=false;
        const dec=raw?undefined:G.lap[P.indexOf(x)];   // undefined — ещё не решено, true — на второй круг, false — только в дом
        // Второй круг: клетки за стартом до цели тоже нельзя перепрыгивать.
        const lapP=np-LAP,cl=mod(START[c]+lapP,N),o=ringAt(cl);
        let lapOk=!G.noLap&&!(o&&o.color===c);   // в режиме «без второго круга» второй круг недоступен
        for(let q=1;lapOk&&q<lapP;q++)if(blocked(c,q))lapOk=false;
        if(lapOk&&FL[cl]!==undefined&&ringAt(FL[cl])?.color===c)lapOk=false;
        if(homeOk&&(dec!==true||!lapOk))out.push({pc:x,k:'home',entry:true});
        if(lapOk&&dec!==false)out.push({pc:x,k:'step',lap:true});
      }
    }else if(x.st==='toi'&&NEED[x.s]===d&&chainOK(x))out.push({pc:x,k:'climb'});
  }
  return out;
}
/* Фишки, которые этим кубиком могут пойти на второй круг, а игрок ещё не решил, идти ли. */
function lapUndecided(c,d){
  const seen=new Set();
  for(const m of moves(c,d,true))if(m.lap){const i=P.indexOf(m.pc);if(G.lap[i]===undefined)seen.add(i)}
  return [...seen];
}
/* Компьютер оценивает второй круг, а не выбирает его автоматически. */
function aiLapChoice(i,d){
  const c=col(),x=P[i],q=G.queue[1];
  const all=moves(c,d,true);
  const home=m=>m.pc===x&&m.k==='home';
  // Дом имеет безусловный приоритет, в том числе если для него подходит второй кубик.
  if(all.some(home)||(q!==undefined&&moves(c,q,true).some(home)))return false;
  const lap=all.find(m=>m.pc===x&&m.k==='step'&&m.lap);
  if(!lap)return false;
  const alternatives=all.filter(m=>m!==lap&&!m.lap);
  const base=score(c);
  const lapScore=trial(lap,d,()=>score(c));
  const bestAlternative=alternatives.length
    ?Math.max(...alternatives.map(m=>trial(m,d,()=>score(c))))
    :base;
  // Второй круг выбирается лишь при явном преимуществе над обычным ходом
  // (или над сохранением позиции, если других ходов нет).
  return lapScore>bestAlternative+4;
}
function answerLap(yes){
  if(!G.askLap||!G.askLap.length)return;
  const i=G.askLap.shift();G.lap[i]=yes;
  log(`${nm(col())}: фишка ${yes?'идёт на второй круг':'идёт только в дом'}`);
  if(G.askLap.length){render();return}
  step();
}
function eat(cl,x){
  const o=ringAt(cl,x);
  if(o&&o.color!==x.color){o.st='pit';o.p=0;if(x.color===col())G.ate=true;   // дополнительный ход — только если съел игрок, чей сейчас ход, а не его выдавленная из туалета фишка соперника
  if(!SIM){G.stats[x.color].eats++;G.stats[o.color].eaten++}log(`${nm(x.color)} съедает фишку (${nm(o.color)} — в яму)`);fx('eat','СЪЕДЕНО!')}
}
function landing(x){
  const cl=cell(x);eat(cl,x);
  if(FL[cl]!==undefined){
    const c2=FL[cl],o=ringAt(c2,x);
    if(!(o&&o.color===x.color)){eat(c2,x);x.p+=mod(c2-cl+24,N)-24;if(!SIM)G.stats[x.color].flights++;log(`${nm(x.color)}: полёт ${FLID[cl]}`);fx('fly','ПОЛЁТ!')}
  }else if(TOI[cl]!==undefined){
    const t=TOI[cl];
    // При входе новая фишка занимает вход, а уже стоящая там сдвигается вперёд.
    const waiting=P.find(y=>y!==x&&y.st==='toi'&&y.t===t&&y.s===0);
    if(waiting)advanceToilet(waiting);
    x.st='toi';x.t=t;x.s=0;
    if(!SIM)G.stats[x.color].wc++;
    log(`${nm(x.color)} входит в туалет`);
    fx('wc','ТУАЛЕТ');
  }
}
function advanceToilet(x){
  if(x.s===2){
    x.st='ring';
    x.p+=3;
    log(`${nm(x.color)}: фишку вытолкнули из туалета`);
    eat(cell(x),x);
    return;
  }
  const next=P.find(y=>y!==x&&y.st==='toi'&&y.t===x.t&&y.s===x.s+1);
  if(next)advanceToilet(next);
  x.s++;
  if(!SIM)fx('move');
}
function climb(x){
  if(x.s===2){x.st='ring';x.p+=3;log(`${nm(x.color)} выходит из туалета`);eat(cell(x),x);return}
  const o=P.find(y=>y!==x&&y.st==='toi'&&y.t===x.t&&y.s===x.s+1);
  if(o)climb(o);x.s++;fx('move');
}
function apply(m,d){
  const x=m.pc,c=x.color;
  if(m.k==='enter'){x.st='ring';x.p=0;G.placed=true;log(`${nm(c)} выставляет фишку`);fx('enter');eat(START[c],x)}
  else if(m.k==='unpit'){x.st='off';log(`${nm(c)}: фишка выбралась из ямы`);fx('enter')}
  else if(m.k==='home'){
    x.p+=d;x.st='home';log(`${nm(c)}: фишка в доме`);fx('home','В ДОМЕ!');
  }else if(m.k==='step'){
    x.p+=d;
    if(m.lap)x.p-=LAP;
    x.st='ring';fx('move');landing(x);
  }else climb(x);
}
/* пробный ход без побочных эффектов */
function trial(m,d,fn){
  const sv=P.map(x=>({...x})),a=G.ate,pl=G.placed;SIM=true;
  try{apply(m,d);return fn()}finally{SIM=false;P.forEach((x,i)=>Object.assign(x,sv[i]));G.ate=a;G.placed=pl}
}

/* ===== ИИ ===== */
function score(c){
  let s=0;const en=P.filter(x=>x.color!==c&&x.st==='ring');
  for(const x of P){
    const sg=x.color===c?1:-.9;let v=0;
    if(x.st==='pit')v=-6;
    else if(x.st==='ring')v=12+x.p;
    else if(x.st==='toi')v=14+x.p+x.s*9;
    else if(x.st==='home')v=70+x.p;
    s+=sg*v;
  }
  for(const x of P.filter(y=>y.color===c&&y.st==='ring'))
    for(const e of en){const dist=mod(cell(x)-cell(e),N);if(dist>=1&&dist<=12)s-=(13-dist)*.45*(12+x.p)/30}
  return s;
}
function aiChoose(){
  const d=G.queue[0],c=col();let best=null,bs=-1e9;
  for(const m of G.opts){
    let priority=0;
    if(m.k==='home')priority=1000;             // завершить фишку важнее всего
    else if(m.lap)priority=-8;                 // второй круг — только при явной выгоде
    else if(m.k==='step'||m.k==='enter'||m.k==='climb'||m.k==='unpit')priority=20;
    const v=priority+trial(m,d,()=>score(c))+Math.random()*.2;
    if(v>bs){bs=v;best=m}
  }
  return best;
}

/* ===== ход игры ===== */
const clone=l=>l.map(x=>({...x}));
const newStats=()=>({rolls:0,moves:0,steps:0,eats:0,eaten:0,flights:0,wc:0,doubles:0,sixes:0});
function snapshot(){return{P:clone(P),cur:G.cur,phase:G.phase,queue:[...G.queue],dice:[...G.dice],dbl:G.dbl,ate:G.ate,placed:G.placed,logn:G.log.length,fn:G.frames.length,stats:JSON.stringify(G.stats),turns:G.turns,lap:JSON.stringify(G.lap)}}
function recFrame(desc){if(G.online)return;G.frames.push({P:clone(P),cur:G.cur,dice:[...G.dice],d:desc,idx:G.lastIdx})}
/* Создаёт новую партию: фишки, состояние, жеребьёвка. Ничего не рисует. */
function newGame(pair,ai,names,noLap,online){
  P=[];for(const c of pair)for(let i=0;i<4;i++)P.push({color:c,st:'off',p:0,t:0,s:0});
  G={v:4,pl:pair,ai:ai||null,names,noLap:!!noLap,online:!!online,cur:0,phase:'roll',queue:[],dbl:false,ate:false,placed:false,dice:[],opts:[],log:[],logN:0,win:null,
     stuck:false,forced:false,lap:{},askLap:[],lastIdx:-1,frames:[],turns:0,t0:Date.now(),t1:0,stats:{[pair[0]]:newStats(),[pair[1]]:newStats()}};
  let a,b;do{a=die()+die();b=die()+die();log(`Жеребьёвка: ${nm(pair[0])} ${a}, ${nm(pair[1])} ${b}`)}while(a===b);
  G.cur=a>b?0:1;log(`Первым ходит: ${nm(col())}`);recFrame('Начало партии');
}
/* Бросок кубиков (после анимации на экране или сразу на сервере). */
function rollDice(){
  const a=die(),b=die(),s=G.stats[col()];
  G.dice=[Math.max(a,b),Math.min(a,b)];G.queue=[...G.dice];G.dbl=a===b;G.ate=false;G.placed=false;G.lap={};G.phase='play';
  s.rolls++;G.turns++;if(a===b)s.doubles++;s.sixes+=(a===6)+(b===6);
  hist=G.ai?hist.filter(h=>h.turns>=G.turns-1):[];
  log(`${nm(col())} бросил ${a} и ${b}`);recFrame(`${nm(col())} бросил ${a} и ${b}`);step();
}
function step(){
  G.stuck=false;G.forced=false;G.askLap=[];
  if(!G.queue.length)return endTurn();
  const d=G.queue[0];
  const und=lapUndecided(col(),d);
  // Компьютер выбирает путь автоматически. Человеку задаём вопрос только
  // после выбора конкретной фишки в pick(), чтобы он мог сыграть другой фишкой.
  if(und.length&&isAI(col()))und.forEach(i=>{G.lap[i]=aiLapChoice(i,d)});
  // Каждый кубик разыгрывается отдельно. Не отбрасываем допустимый ход
  // текущим кубиком только потому, что после него второй кубик может стать неиграбельным.
  const ms=moves(col(),d,!isAI(col()));
  G.opts=ms;
  if(!ms.length){G.stuck=true;log(`${nm(col())}: ${d} сыграть нельзя`);fx(null,'НЕТ ХОДОВ')}
  render();
}
function play(m,byAI){
  if(!G.online)hist.push(snapshot());G.aiPaused=false;
  const d=G.queue.shift(),x=m.pc,c=col(),n0=G.log.length;
  G.opts=[];apply(m,d);G.lastIdx=P.indexOf(x);
  G.stats[c].moves++;if(m.k==='step')G.stats[c].steps+=d;
  const lines=G.log.slice(0,G.log.length-n0).reverse().join('; ');
  recFrame(`${nm(c)} · ${d}${lines?' — '+lines:''}`);
  if(P.filter(y=>y.color===c).every(y=>y.st==='home')){
    G.win=c;G.phase='over';G.t1=Date.now();log(`Победа: ${nm(c)}!`);fx('win','ПОБЕДА!');render();return}
  step();
}
function endTurn(){
  const extra=G.dbl||G.ate;
  if(extra){log(`${nm(col())} ходит ещё раз (${[G.dbl&&'дубль',G.ate&&'съедание'].filter(Boolean).join(' и ')})`);fx('home','ЕЩЁ ХОД!')}
  else G.cur^=1;
  G.phase='roll';G.opts=[];render();
}
