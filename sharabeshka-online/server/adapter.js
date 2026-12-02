'use strict';
/* Этот код выполняется ВНУТРИ изолированной «коробки» (vm) вместе с public/rules.js.
   У каждой комнаты своя коробка, поэтому партии не могут повлиять друг на друга.
   Снаружи доступны только функции api_*, и каждая возвращает строку. */
let EVQ=[];
function render(){}                                           // рисовать на сервере нечего
function fx(kind,text,detail){
  if(SIM)return;
  const event=[kind||'',text||''];
  if(detail)event.push(detail);
  EVQ.push(event);
}

function api_new(pair,names,noLap,options){newGame(pair,null,names,noLap,true,options);EVQ=[]}

function api_roll(color){
  if(!G||G.win||!['draw','roll'].includes(G.phase))return 'phase';
  if(col()!==color)return 'turn';
  if(G.phase==='draw'){EVQ.push(['roll','',drawDice()]);return ''}
  rollDice();EVQ.unshift(['roll','',G.dice]);return '';
}

/* choice: 'default' | 'home' | 'lap' | 'decline' — тот же выбор, что делает игрок в окне «второй круг» */
function api_move(color,i,choice){
  if(!G||G.win)return 'phase';
  if(col()!==color)return 'turn';
  if(G.phase!=='play'||G.stuck)return 'phase';
  const x=P[i];if(!x||owner(x.color)!==color)return 'bad';
  const choices=G.opts.filter(m=>matches(m,x)).map(m=>({...m,pc:x}));
  if(!choices.length)return 'illegal';
  const home=choices.find(m=>m.k==='home'),lap=choices.find(m=>m.k==='step'&&m.lap);
  if(lap){
    if(choice==='lap'){G.lap[i]=true;play(lap,false);return ''}
    if(choice==='home'&&home){G.lap[i]=false;play(home,false);return ''}
    if(choice==='decline'&&!home){declineLap(i);return ''}
    return 'bad';
  }
  if(choice!=='default')return 'bad';
  play(choices[0],false);return '';
}

function api_isStuck(){return !!(G&&!G.win&&G.phase==='play'&&G.stuck)}
function api_skipStuck(){if(!api_isStuck())return false;takeDie();step();return true}
function api_current(){return col()}
function api_skipAbsent(){
  const player=col();
  if(G.phase==='draw'){
    log(`${nm(player)} не в сети — бросок для жеребьёвки сделан автоматически`);
    EVQ.push(['roll','',drawDice()]);
    return;
  }
  log(`Ход игрока ${nm(player)} пропущен: игрок не в сети`);
  G.queue=[];G.dice=[];G.dbl=false;G.ate=false;G.stuck=false;G.declined=[];
  endTurn();
}
function api_over(){return G&&G.win?G.win:''}
function api_abandon(winner){finishGame(winner);log(`Соперник не вернулся — победа: ${nm(winner)}`)}

function api_events(){const e=EVQ;EVQ=[];return JSON.stringify(e)}
function api_series(){return JSON.stringify(G.series)}
function api_state(){
  return JSON.stringify({P,G:{
    pl:G.pl,teams:G.teams,mode:G.mode,draw:G.draw,series:G.series,names:G.names,cur:G.cur,phase:G.phase,queue:G.queue,dbl:G.dbl,ate:G.ate,placed:G.placed,declined:G.declined,dice:G.dice,lap:G.lap,win:G.win,stuck:G.stuck,
    noLap:G.noLap,lastIdx:G.lastIdx,turns:G.turns,t0:G.t0,t1:G.t1,stats:G.stats,logN:G.logN,log:G.log.slice(0,40),
    opts:(G.opts||[]).map(o=>({i:P.indexOf(o.pc),k:o.k,lap:!!o.lap,entry:!!o.entry}))
  }});
}
