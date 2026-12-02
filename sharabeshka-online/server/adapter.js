'use strict';
/* Этот код выполняется ВНУТРИ изолированной «коробки» (vm) вместе с public/rules.js.
   У каждой комнаты своя коробка, поэтому партии не могут повлиять друг на друга.
   Снаружи доступны только функции api_*, и каждая возвращает строку. */
let EVQ=[];
function render(){}                                           // рисовать на сервере нечего
function fx(kind,text){if(SIM)return;EVQ.push([kind||'',text||''])}   // звуки/надписи уйдут клиентам

function api_new(pair,names,noLap){newGame(pair,null,names,noLap,true);EVQ=[]}

function api_roll(color){
  if(!G||G.win||G.phase!=='roll')return 'phase';
  if(col()!==color)return 'turn';
  fx('roll');rollDice();return '';
}

/* choice: 'default' | 'home' | 'lap' | 'decline' — тот же выбор, что делает игрок в окне «второй круг» */
function api_move(color,i,choice){
  if(!G||G.win)return 'phase';
  if(col()!==color)return 'turn';
  if(G.phase!=='play'||G.stuck)return 'phase';
  const x=P[i];if(!x||x.color!==color)return 'bad';
  const d=G.queue[0];
  const choices=G.opts.filter(m=>matches(m,x)).map(m=>({...m,pc:x}));
  if(!choices.length)return 'illegal';
  const home=choices.find(m=>m.k==='home'),lap=choices.find(m=>m.k==='step'&&m.lap);
  if(lap){
    if(choice==='lap'){G.lap[i]=true;play(lap,false);return ''}
    if(choice==='home'&&home){G.lap[i]=false;play(home,false);return ''}
    if(choice==='decline'&&!home){
      // Добровольный отказ от второго круга: фиксируем для этой фишки.
      G.lap[i]=false;
      const alternatives=moves(color,d,false).filter(m=>m.pc!==x);
      if(alternatives.length){G.opts=alternatives;G.stuck=false;return ''}   // есть другие варианты — предлагаем их
      G.opts=[];G.queue.shift();                                              // иначе кубик пропущен
      log(`${nm(color)}: пропускает ${d} (отказ от второго круга)`);
      step();return '';
    }
    return 'bad';
  }
  if(choice!=='default')return 'bad';
  play(choices[0],false);return '';
}

function api_isStuck(){return !!(G&&!G.win&&G.phase==='play'&&G.stuck)}
function api_skipStuck(){if(!api_isStuck())return false;G.queue.shift();step();return true}
function api_over(){return G&&G.win?G.win:''}
function api_abandon(winner){G.win=winner;G.phase='over';G.stuck=false;G.opts=[];G.t1=Date.now();log(`Соперник не вернулся — победа: ${nm(winner)}`)}

function api_events(){const e=EVQ;EVQ=[];return JSON.stringify(e)}
function api_state(){
  return JSON.stringify({P,G:{
    pl:G.pl,names:G.names,cur:G.cur,phase:G.phase,queue:G.queue,dbl:G.dbl,ate:G.ate,dice:G.dice,lap:G.lap,win:G.win,stuck:G.stuck,
    noLap:G.noLap,lastIdx:G.lastIdx,turns:G.turns,t0:G.t0,t1:G.t1,stats:G.stats,logN:G.logN,log:G.log.slice(0,40),
    opts:(G.opts||[]).map(o=>({i:P.indexOf(o.pc),k:o.k,lap:!!o.lap,entry:!!o.entry}))
  }});
}
