'use strict';
/* Сетевые тесты: настоящий сервер и два независимых клиента (как два браузера). */
process.env.SHAR_STUCK_MS='5';process.env.SHAR_ABANDON_SEC='1';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('crypto');
const S=require('../server/server');

const tok=()=>crypto.randomBytes(16).toString('hex');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
let server,base;
test.before(async()=>{server=await S.start(0);base='http://127.0.0.1:'+server.address().port});
test.after(()=>{server.closeAllConnections();server.close()});
test.beforeEach(()=>{S.resetLimits();S.CFG.actMax=1e6;S.CFG.ipMax=1e6;S.CFG.createMax=10;S.CFG.joinMax=30});

const post=async(p,b)=>{const r=await fetch(base+p,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(b)});return{status:r.status,...await r.json()}};
let aidN=0;const aid=()=>'aid'+String(++aidN).padStart(8,'0')+crypto.randomBytes(3).toString('hex');

/* Клиент потока событий */
async function sse(code,token){
  const ac=new AbortController();
  const res=await fetch(`${base}/events?code=${code}&token=${token}`,{signal:ac.signal});
  const c={last:null,msgs:[],gone:false,closed:false,stop:()=>ac.abort(),
    async until(pred,ms=3000){const t=Date.now();while(Date.now()-t<ms){if(c.last&&pred(c.last))return c.last;await sleep(5)}throw new Error('таймаут ожидания состояния; последнее: '+JSON.stringify(c.last&&{v:c.last.v,st:c.last.room.status}))}};
  (async()=>{
    const rd=res.body.getReader(),dec=new TextDecoder();let buf='';
    try{for(;;){const{value,done}=await rd.read();if(done)break;buf+=dec.decode(value,{stream:true});
      let i;while((i=buf.indexOf('\n\n'))>=0){const ch=buf.slice(0,i);buf=buf.slice(i+2);
        const ev=/event: (.*)/.exec(ch),da=/data: (.*)/.exec(ch);
        if(ev&&da){const m=JSON.parse(da[1]);c.msgs.push([ev[1],m]);if(ev[1]==='state')c.last=m;if(ev[1]==='gone')c.gone=true}}}}catch(e){}
    c.closed=true;
  })();
  return c;
}
/* Создаёт комнату и двух подключённых игроков */
async function twoPlayers(noLap=false){
  const ta=tok(),tb=tok();
  const cr=await post('/api/create',{token:ta,name:'Аня',pair:'yellow,red',noLap});assert.ok(cr.ok);
  const A=await sse(cr.code,ta);
  await A.until(s=>s.room.status==='waiting');
  const jr=await post('/api/join',{token:tb,name:'Боря',code:cr.code});assert.ok(jr.ok);
  const B=await sse(cr.code,tb);
  await A.until(s=>s.room.status==='playing');await B.until(s=>s.room.status==='playing');
  await finishDraw(cr.code,[ta,tb],A);
  await B.until(s=>s.game.G.phase==='roll');
  return{code:cr.code,ta,tb,A,B};
}
async function finishDraw(code,tokens,client){
  while(client.last.game.G.phase==='draw'){
    const {v,game}=client.last;
    const r=await post('/api/action',{code,token:tokens[game.G.cur],aid:aid(),v,t:'roll'});
    assert.ok(r.ok);
    await client.until(s=>s.v>v);
  }
}
test('втроём: сервер бросает для отсутствующего и пропускает его ход до возвращения',async t=>{
  const tokens=Array.from({length:3},tok),clients=[];
  t.after(()=>clients.forEach(c=>c.stop()));
  const {ok,code}=await post('/api/create',{mode:'three',token:tokens[0]});
  assert.ok(ok);
  for(const [i,token] of tokens.entries()){
    if(i>0)assert.ok((await post('/api/join',{code,token})).ok);
    clients.push(await sse(code,token));
  }
  const [A,B,C]=clients,room=S.rooms.get(code);
  await B.until(s=>s.game&&s.room.players.every(p=>p.connected));
  room.engine._eval(`
    globalThis.Math=Object.create(Math);
    const dice=[6,6,3,2,2,1,6,2];
    Math.random=()=> (dice.shift()-.5)/6;
  `);
  A.stop();
  const offline=await B.until(s=>!s.room.players[0].connected);
  assert.equal(offline.game.G.cur,0);
  const acted=await B.until(s=>s.game.G.draw?.rolls.yellow);
  assert.deepEqual(acted.game.G.draw.rolls.yellow,[6,6]);
  await finishDraw(code,tokens,B);
  const skipped=await B.until(s=>s.game.G.cur===1&&s.game.G.phase==='roll');
  assert.ok(skipped.game.G.log.some(line=>line.includes('Ход игрока Игрок 1 пропущен')));
  assert.equal(skipped.room.status,'playing');
  assert.deepEqual((await C.until(s=>s.v===skipped.v)).game,skipped.game);
  const reconnected=await sse(code,tokens[0]);clients.push(reconnected);
  const resumed=await reconnected.until(s=>s.game&&s.room.players[0].connected);
  assert.deepEqual(resumed.game,skipped.game);
  assert.deepEqual(resumed.game.G.series,{yellow:0,blue:0,red:0});
  const move=await post('/api/action',{code,token:tokens[1],aid:aid(),v:resumed.v,t:'roll'});
  assert.ok(move.ok);
  await reconnected.until(s=>s.game.G.phase==='play');
});
/* Бросает кубики за того, чья очередь, пока не получится позиция, где есть ходы. */
async function toPlayable(game){
  const{code,ta,tb,A}=game;
  for(let k=0;k<60;k++){
    const room=S.rooms.get(code);
    await A.until(x=>x.v===room.version);
    const g=A.last.game.G;
    if(g.phase==='play'&&!g.stuck&&g.opts.length)return A.last;
    if(g.phase==='roll'){
      const t=g.cur===0?ta:tb;
      await post('/api/action',{code,token:t,aid:aid(),v:A.last.v,t:'roll'});
    }else await sleep(15);
  }
  throw new Error('не удалось получить позицию с ходами');
}

test('создание комнаты: шестизначный код, создатель — первый игрок, ждёт второго',async()=>{
  const t=tok();const cr=await post('/api/create',{token:t,name:'Аня',pair:'yellow,red',noLap:false});
  assert.match(cr.code,/^\d{6}$/);
  const A=await sse(cr.code,t);const s=await A.until(x=>x.room);
  assert.equal(s.room.status,'waiting');assert.equal(s.room.players.length,1);
  assert.equal(s.room.players[0].name,'Аня');assert.equal(s.room.players[0].color,'yellow');assert.equal(s.game,null);
  A.stop();
});

test('подключение второго игрока, обоим приходит одно и то же состояние',async()=>{
  const{A,B}=await twoPlayers();
  const a=A.last,b=B.last;
  assert.equal(a.v,b.v);assert.deepEqual(a.game,b.game);
  assert.deepEqual(a.room.players.map(p=>p.name),['Аня','Боря']);
  assert.equal(a.room.me,0);assert.equal(b.room.me,1);
  assert.equal(a.game.P.length,8);
  A.stop();B.stop();
});

test('третий игрок не может войти; повторное «Войти» тем же игроком безопасно',async()=>{
  const{code,tb,A,B}=await twoPlayers();
  const third=await post('/api/join',{token:tok(),name:'Витя',code});
  assert.equal(third.ok,false);assert.equal(third.status,409);assert.equal(third.err,'full');
  const again=await post('/api/join',{token:tb,name:'Боря',code});
  assert.ok(again.ok);
  assert.equal(S.rooms.get(code).players.length,2);
  // чужой токен не открывает поток событий
  const X=await sse(code,tok());await sleep(60);assert.ok(X.gone);
  A.stop();B.stop();
});

test('несуществующая комната и мусорные данные',async()=>{
  assert.equal((await post('/api/join',{token:tok(),name:'x',code:'000000'})).err,'nocode');
  assert.equal((await post('/api/join',{token:'x',name:'x',code:'123456'})).err,'bad');
  assert.equal((await post('/api/create',{token:tok(),pair:'yellow,blue'})).err,'bad');
  const r=await fetch(base+'/api/create',{method:'POST',body:'x'.repeat(10000)}).catch(()=>({status:0}));
  assert.ok([400,0].includes(r.status));
});

test('кубики бросает сервер: чужой бросок отклоняется, свой — синхронизируется',async()=>{
  const{code,ta,tb,A,B}=await twoPlayers();
  const s=A.last;const first=s.game.G.cur===0?{t:ta,X:A,Y:B}:{t:tb,X:B,Y:A};
  const second=first.t===ta?tb:ta;
  const bad=await post('/api/action',{code,token:second,aid:aid(),v:s.v,t:'roll'});
  assert.equal(bad.ok,false);assert.equal(bad.err,'turn');
  // клиент пытается подсунуть свои кубики — поле игнорируется
  const ok=await post('/api/action',{code,token:first.t,aid:aid(),v:s.v,t:'roll',dice:[6,6]});
  assert.ok(ok.ok);
  const rolled=async client=>{
    await client.until(x=>x.v>=s.v+1);
    return client.msgs.find(([name,message])=>name==='state'&&message.v===s.v+1)[1];
  };
  const [a,b]=await Promise.all([rolled(A),rolled(B)]);
  assert.deepEqual(a.game,b.game);
  assert.equal(a.game.G.dice.length,2);
  for(const message of [a,b]){
    assert.deepEqual(message.ev.find(e=>e[0]==='roll'),['roll','',message.game.G.dice]);
  }
  A.stop();B.stop();
});

test('повторная отправка того же действия (actionId) не выполняется дважды',async()=>{
  const{code,ta,tb,A,B}=await twoPlayers();
  const s=A.last;const t=s.game.G.cur===0?ta:tb;const id=aid();
  const r1=await post('/api/action',{code,token:t,aid:id,v:s.v,t:'roll'});
  const v1=S.rooms.get(code).version;
  const r2=await post('/api/action',{code,token:t,aid:id,v:s.v,t:'roll'});
  assert.ok(r1.ok);assert.ok(r2.ok&&r2.dup);
  assert.equal(S.rooms.get(code).version,v1,'версия не выросла от повтора');
  A.stop();B.stop();
});

test('устаревшая версия состояния отклоняется',async()=>{
  const{code,ta,tb,A,B}=await twoPlayers();
  const s=A.last;const t=s.game.G.cur===0?ta:tb;
  const r=await post('/api/action',{code,token:t,aid:aid(),v:s.v-1,t:'roll'});
  assert.equal(r.err,'stale');
  A.stop();B.stop();
});

test('подделка хода: чужая фишка, несуществующая фишка, неверный выбор, неизвестное действие',async()=>{
  const{code,ta,tb,A,B}=await twoPlayers();
  const s2=await toPlayable({code,ta,tb,A});
  const t=s2.game.G.cur===0?ta:tb;
  const mine=s2.game.G.cur===0?0:1;                      // слот текущего игрока
  const foreign=mine===0?4:0;                             // фишка соперника
  for(const body of[
    {t:'move',i:foreign,choice:'default'},{t:'move',i:99,choice:'default'},{t:'move',i:-1,choice:'default'},
    {t:'move',i:'0',choice:'default'},{t:'move',i:0,choice:'teleport'},{t:'win'},{t:'setDice'},{t:'move'}]){
    const r=await post('/api/action',{code,token:t,aid:aid(),v:s2.v,...body});
    assert.equal(r.ok,false,JSON.stringify(body));
  }
  assert.equal(S.rooms.get(code).version,s2.v,'состояние не изменилось');
  A.stop();B.stop();
});

test('потеря связи: партия сохраняется, соперник видит отключение, после возврата — полное состояние',async()=>{
  const{code,ta,tb,A,B}=await twoPlayers();
  const before=await toPlayable({code,ta,tb,A});
  A.stop();                                                // у первого пропал интернет
  const seen=await B.until(x=>x.room.players[0].connected===false);
  assert.equal(seen.room.status,'playing');
  // пока его нет, второй не может ходить за него, а комната жива
  assert.ok(S.rooms.has(code));
  const A2=await sse(code,ta);                             // вернулся с тем же токеном
  const back=await A2.until(x=>x.game);
  assert.equal(back.v,before.v);assert.deepEqual(back.game,before.game);
  await B.until(x=>x.room.players[0].connected===true);
  A2.stop();B.stop();
});

test('потеря связи во время хода: действие, отправленное повторно, не удваивается',async()=>{
  const{code,ta,tb,A,B}=await twoPlayers();
  const s=A.last;const t=s.game.G.cur===0?ta:tb;const id=aid();
  await post('/api/action',{code,token:t,aid:id,v:s.v,t:'roll'});
  A.stop();B.stop();
  const again=await post('/api/action',{code,token:t,aid:id,v:s.v,t:'roll'});   // клиент не получил ответ и повторил
  assert.ok(again.ok&&again.dup,'повтор распознан как уже выполненный');
});

test('полная партия: оба клиента играют случайно до победы, состояния всегда совпадают',async()=>{
  const{code,ta,tb,A,B}=await twoPlayers();
  const tokens=[ta,tb];let guard=0,seenWin=null;
  while(guard++<6000){
    const room=S.rooms.get(code);
    await A.until(x=>x.v===room.version);await B.until(x=>x.v===room.version);
    assert.deepEqual(A.last.game,B.last.game,'клиенты видят одно и то же');
    const g=A.last.game.G;
    if(g.win){seenWin=g.win;break}
    const slot=g.cur;const t=tokens[slot];const v=A.last.v;
    if(g.phase==='roll'){assert.ok((await post('/api/action',{code,token:t,aid:aid(),v,t:'roll'})).ok);continue}
    if(g.stuck){await A.until(x=>x.v>v);continue}                      // сервер сам пропустит кубик
    const o=g.opts[Math.floor(Math.random()*g.opts.length)];
    const hasLap=g.opts.some(m=>m.i===o.i&&m.lap),hasHome=g.opts.some(m=>m.i===o.i&&m.k==='home');
    const choice=hasLap?(Math.random()<.5?'lap':hasHome?'home':'decline'):'default';
    const r=await post('/api/action',{code,token:t,aid:aid(),v,t:'move',i:o.i,choice});
    assert.ok(r.ok,JSON.stringify([r,o,choice,g.queue]));
  }
  assert.ok(seenWin,'партия дошла до победы');
  assert.equal(S.rooms.get(code).status,'over');
  // у победителя в доме все 4 фишки
  const P=A.last.game.P;assert.equal(P.filter(x=>x.color===seenWin&&x.st==='home').length,4);
  A.stop();B.stop();
});

test('выход игрока закрывает комнату, второй получает уведомление',async()=>{
  const{code,tb,A,B}=await twoPlayers();
  assert.ok((await post('/api/action',{code,token:tb,t:'leave'})).ok);
  const s=await A.until(x=>x.room.status==='closed');
  assert.equal(s.room.closedBy,1);
  A.stop();B.stop();
});

test('игрок не вернулся: через таймаут соперник может завершить партию победой',async()=>{
  const{code,ta,tb,A,B}=await twoPlayers();
  const s=A.last;
  const early=await post('/api/action',{code,token:tb,aid:aid(),v:s.v,t:'abandon'});
  assert.equal(early.err,'early');                         // пока оба в сети — нельзя
  A.stop();await B.until(x=>x.room.players[0].connected===false);
  const tooSoon=await post('/api/action',{code,token:tb,aid:aid(),v:s.v,t:'abandon'});
  assert.equal(tooSoon.err,'early');
  await sleep(1100);
  const ok=await post('/api/action',{code,token:tb,aid:aid(),v:B.last.v,t:'abandon'});
  assert.ok(ok.ok);
  const f=await B.until(x=>x.game&&x.game.G.win);
  assert.equal(f.game.G.win,B.last.room.players[1].color);
  B.stop();
});

test('параллельно работают несколько комнат без помех друг другу',async()=>{
  S.CFG.createMax=100;S.CFG.joinMax=100;
  const games=await Promise.all(Array.from({length:12},()=>twoPlayers()));
  assert.equal(new Set(games.map(g=>g.code)).size,12);
  await Promise.all(games.map(async g=>{
    const s=g.A.last;const t=s.game.G.cur===0?g.ta:g.tb;
    const r=await post('/api/action',{code:g.code,token:t,aid:aid(),v:s.v,t:'roll'});assert.ok(r.ok);
    const a=await g.A.until(x=>x.v>s.v);const b=await g.B.until(x=>x.v>s.v);assert.deepEqual(a.game,b.game);
    g.A.stop();g.B.stop();
  }));
});

test('режим «без второго круга» сохраняется в комнате и приходит игрокам',async()=>{
  const{A,B}=await twoPlayers(true);
  assert.equal(A.last.room.noLap,true);assert.equal(A.last.game.G.noLap,true);assert.equal(B.last.game.G.noLap,true);
  A.stop();B.stop();
});

test('ограничение частоты: слишком частые запросы получают отказ',async()=>{
  S.CFG.createMax=3;
  const codes=[];for(let i=0;i<3;i++)codes.push((await post('/api/create',{token:tok(),pair:'yellow,red'})).code);
  const r=await post('/api/create',{token:tok(),pair:'yellow,red'});
  assert.equal(r.status,429);
  S.resetLimits();S.CFG.createMax=10;S.CFG.actMax=2;
  const{code,ta,tb,A,B}=await twoPlayers();
  const s=A.last;const t=s.game.G.cur===0?ta:tb;
  const res=[];for(let i=0;i<6;i++)res.push((await post('/api/action',{code,token:t,aid:aid(),v:-5,t:'roll'})).status);
  assert.ok(res.includes(429),'после лимита приходит 429');
  A.stop();B.stop();
});

test('уборка: старые комнаты без второго игрока и забытые партии удаляются',async()=>{
  const t=tok();const cr=await post('/api/create',{token:t,pair:'yellow,red'});
  S.rooms.get(cr.code).created-=S.CFG.waitRoomMs+1000;
  const g=await twoPlayers();g.A.stop();g.B.stop();await sleep(50);
  S.rooms.get(g.code).lastActive-=S.CFG.idleRoomMs+1000;
  S.cleanup();
  assert.ok(!S.rooms.has(cr.code));assert.ok(!S.rooms.has(g.code));
});

test('файлы сайта отдаются, служебные и чужие пути — нет; проверка работоспособности',async()=>{
  assert.equal((await fetch(base+'/')).status,200);
  assert.equal((await fetch(base+'/rules.js')).status,200);
  assert.equal((await fetch(base+'/net.js')).status,200);
  assert.equal((await fetch(base+'/healthz')).status,200);
  for(const p of['/../server/server.js','/%2e%2e/server/server.js','/..%2fpackage.json','/server/server.js','/test/net.test.js'])
    assert.equal((await fetch(base+p)).status,404,p);
  const h=(await fetch(base+'/')).headers;
  assert.ok(h.get('content-security-policy'));assert.equal(h.get('x-content-type-options'),'nosniff');
});

test('статика: повторный запрос подтверждает кэш, HEAD отдаёт заголовки без файла',async()=>{
  const url=base+'/game.js';
  const response=await fetch(url);
  const body=await response.arrayBuffer();
  const tag=response.headers.get('etag');
  assert.ok(tag);
  const cached=await fetch(url,{headers:{'If-None-Match':tag}});
  assert.equal(cached.status,304);
  assert.equal(cached.headers.get('etag'),tag);
  assert.equal((await cached.arrayBuffer()).byteLength,0);
  const head=await fetch(url,{method:'HEAD',headers:{'If-None-Match':'"old"'}});
  assert.equal(head.status,200);
  assert.equal(head.headers.get('etag'),tag);
  assert.equal(Number(head.headers.get('content-length')),body.byteLength);
  assert.equal((await head.arrayBuffer()).byteLength,0);
});

test('перезапуск сервера: старая комната исчезает, клиент получает понятный ответ «gone»',async()=>{
  const{code,ta,A,B}=await twoPlayers();A.stop();B.stop();
  const s2=await S.start(0);const b2='http://127.0.0.1:'+s2.address().port;
  S.rooms.clear();                                           // как после настоящего перезапуска: память пуста
  const res=await fetch(`${b2}/events?code=${code}&token=${ta}`);
  assert.match(await res.text(),/event: gone/);
  s2.closeAllConnections();s2.close();
});

for(const [mode,groups] of Object.entries({
  teams:[['yellow','red'],['blue','green']],
  three:[['yellow'],['blue'],['red']],
  four:[['yellow'],['blue'],['red'],['green']]
})){
  test(`${mode}: места, жеребьёвка, победа, общий счёт и реванш`,async t=>{
    const tokens=groups.map(tok),clients=[];
    t.after(()=>clients.forEach(c=>c.stop()));
    const {ok,code}=await post('/api/create',{mode,token:tokens[0],noLap:true});
    assert.ok(ok);
    const host=await sse(code,tokens[0]);clients.push(host);
    for(let i=1;i<tokens.length;i++){
      const onWait=await host.until(s=>s.room.players.length===i);
      assert.equal(onWait.room.status,'waiting');
      assert.deepEqual(onWait.room.groups,groups);
      assert.equal(onWait.game,null);
      assert.ok((await post('/api/join',{code,token:tokens[i]})).ok);
      clients.push(await sse(code,tokens[i]));
    }
    assert.equal((await post('/api/join',{code,token:tok()})).err,'full');
    const start=await host.until(s=>s.room.status==='playing');
    assert.equal(start.game.G.phase,'draw');
    assert.equal(start.game.P.length,groups.flat().length*4);
    assert.deepEqual(start.room.players.map(p=>p.color),groups.map(colors=>colors[0]));
    assert.equal(start.game.G.noLap,true);
    const act=(slot,v,body)=>post('/api/action',{code,token:tokens[slot],aid:aid(),v,...body});
    assert.equal((await act(1,start.v,{t:'roll'})).err,'turn');
    const {engine}=S.rooms.get(code);
    const firstRound=groups.flatMap((_,i)=>i===0||i===groups.length-1?[6,5]:[2,2]);
    engine._eval(`
      globalThis.Math=Object.create(Math);
      const testDice=${JSON.stringify([...firstRound,2,2,4,4])};
      Math.random=()=> (testDice.shift()-.5)/6;
    `);
    for(let i=0;i<groups.length;i++){
      const {v}=host.last;
      assert.ok((await act(i,v,{t:'roll',dice:[1,1]})).ok);
      await host.until(s=>s.v>v);
    }
    assert.deepEqual(host.last.game.G.draw.eligible,[groups[0][0],groups.at(-1)[0]]);
    await finishDraw(code,tokens,host);
    assert.equal(host.last.game.G.cur,tokens.length-1);
    assert.equal(host.last.game.G.turns,0);
    assert.deepEqual(host.last.game.G.dice,[]);
    assert.deepEqual(host.last.ev.find(e=>e[0]==='roll'),['roll','',[4,4]]);

    const winner=groups.at(-1)[0],last=host.last.game.P.length-1,slot=tokens.length-1;
    engine._eval(`
      P.filter(x=>owner(x.color)===col()).forEach((x,i)=>Object.assign(x,{st:'home',p:52-i%4}));
      Object.assign(P[${last}],{st:'ring',p:48});
      G.phase='play';G.dice=[1];G.queue=[1];step();
    `);
    const winMove=await act(slot,host.last.v,{t:'move',i:last,choice:'default'});
    assert.ok(winMove.ok,JSON.stringify(winMove));
    const {v}=await host.until(s=>s.room.status==='over');
    for(const c of clients){
      const ended=await c.until(s=>s.room.status==='over');
      assert.equal(ended.game.G.win,winner);
      assert.equal(ended.game.G.series[winner],1);
    }
    for(let i=0;i<slot;i++)assert.ok((await act(i,v,{t:'rematch'})).ok);
    await host.until(s=>s.room.rematch.length===slot);
    assert.equal(host.last.room.status,'over');
    assert.ok((await act(slot,v,{t:'rematch'})).ok);
    const next=await host.until(s=>s.room.round===2);
    assert.equal(next.game.G.pl[next.game.G.cur],winner);
    assert.equal(next.game.G.phase,'roll');
    assert.equal(next.game.G.draw,null);
    assert.equal(next.game.G.series[winner],1);
    assert.equal(next.game.G.win,null);
    assert.equal(next.game.G.noLap,true);
    assert.ok(next.game.P.every(x=>x.st==='off'));
    for(const c of clients)assert.deepEqual((await c.until(s=>s.room.round===2)).game,next.game);
  });
}
