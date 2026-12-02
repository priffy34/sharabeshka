'use strict';
/* Сервер «Шарабёшки»: раздаёт сайт и ведёт сетевые партии.
   Без внешних пакетов: нужен только Node.js. Партии хранятся в памяти сервера. */
const http=require('http'),fs=require('fs'),path=require('path'),crypto=require('crypto');
const {createEngine}=require('./engine');
const {MODES}=require('../public/rules');

const PUBLIC=path.join(__dirname,'..','public');
const CFG={
  stuckMs:+process.env.SHAR_STUCK_MS||1100,      // пауза перед автопропуском кубика без ходов
  waitRoomMs:30*60e3,                              // комната без второго игрока живёт 30 минут
  idleRoomMs:30*60e3,                              // комната, где никого нет, живёт 30 минут
  overRoomMs:15*60e3,                              // законченная партия живёт 15 минут
  abandonSec:+process.env.SHAR_ABANDON_SEC||300,   // через сколько секунд отсутствия можно закончить партию
  maxRooms:200,
  ipMax:600,actMax:20,createMax:10,joinMax:30,   // ограничения частоты запросов
};
const MIME={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.png':'image/png'};
const CHOICES=new Set(['default','home','lap','decline']);

const rooms=new Map();          // код -> комната
const buckets=new Map();        // ограничение частоты запросов

/* ---------- вспомогательное ---------- */
const now=()=>Date.now();
const canAbandon=p=>!p.conn&&p.lostAt&&(now()-p.lostAt)/1000>=CFG.abandonSec;
function limited(key,max,windowMs){
  const t=now();let b=buckets.get(key);
  if(!b||t-b.t0>windowMs){b={t0:t,n:0};buckets.set(key,b)}
  return ++b.n>max;
}
const ipOf=req=>String((req.headers['x-forwarded-for']||req.socket.remoteAddress||'')).split(',')[0].trim();
const cleanName=(s,def)=>{s=String(s==null?'':s).replace(/[\u0000-\u001f\u007f<>]/g,'').trim().slice(0,14);return s||def};
const okToken=t=>typeof t==='string'&&/^[a-f0-9]{32}$/.test(t);
const okCode=c=>typeof c==='string'&&/^\d{6}$/.test(c);
function newCode(){for(let i=0;i<50;i++){const c=String(crypto.randomInt(100000,1000000));if(!rooms.has(c))return c}return null}
const log=(...a)=>console.log(new Date().toISOString(),...a);   // в логи не попадают токены игроков

function json(res,code,obj){
  const s=JSON.stringify(obj);
  res.writeHead(code,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(s);
}
function readBody(req){
  return new Promise((ok,bad)=>{
    let n=0;const parts=[];
    req.on('data',c=>{n+=c.length;if(n>4096){bad(new Error('big'));req.destroy()}else parts.push(c)});
    req.on('end',()=>{try{ok(JSON.parse(Buffer.concat(parts).toString('utf8')||'{}'))}catch(e){bad(e)}});
    req.on('error',bad);
  });
}

/* ---------- комнаты ---------- */
function publicRoom(room,slot){
  return{code:room.code,status:room.status,mode:room.mode,groups:room.groups,round:room.round,
    rematch:[...room.rematch],noLap:room.noLap,me:slot,closedBy:room.closedBy,abandonSec:CFG.abandonSec,
    players:room.players.map(p=>({name:p.name,color:p.color,connected:!!p.conn,absent:p.conn||!p.lostAt?0:Math.floor((now()-p.lostAt)/1000)}))};
}
function sse(res,event,json){try{res.write(`event: ${event}\ndata: ${json}\n\n`)}catch(e){}}
function broadcast(room,eventsJSON='[]'){
  if(!room.players.some(p=>p.conn))return;
  // Состояние игры общее. Персональными остаются место игрока и данные комнаты.
  if(room.broadcastState?.version!==room.version){
    room.broadcastState={version:room.version,game:room.engine?.stateJSON()??'null'};
  }
  room.players.forEach((p,slot)=>{
    if(!p.conn)return;
    const roomJSON=JSON.stringify(publicRoom(room,slot));
    sse(p.conn,'state',`{"v":${room.version},"room":${roomJSON},"game":${room.broadcastState.game},"ev":${eventsJSON}}`);
  });
}
function startGame(room,starter){
  const names={};room.players.forEach(p=>{names[p.color]=p.name});
  const series=room.engine?.series();
  room.engine=createEngine(room.players.map(p=>p.color),names,room.noLap,
    {groups:room.groups,mode:room.mode,starter,series});
  room.rematch.clear();room.round++;room.status='playing';
}
function afterEngine(room){
  room.lastActive=now();
  const w=room.engine.winner();
  if(w&&room.status==='playing'){room.status='over';room.finishedAt=now();room.overVersion=room.version}
  broadcast(room,room.engine.eventsJSON());
  pumpStuck(room);
  pumpAbsent(room);
}
/* Если кубиком ходить нечем — через паузу сервер сам пропускает его. */
function pumpStuck(room){
  clearTimeout(room.stuckTimer);
  if(room.status==='playing'&&room.engine.isStuck()){
    room.stuckTimer=setTimeout(()=>{
      if(room.status!=='playing'||!room.engine.skipStuck())return;
      room.version++;afterEngine(room);
    },CFG.stuckMs);
  }
}
function pumpAbsent(room){
  clearTimeout(room.absentTimer);
  if(room.status!=='playing'||room.players.filter(p=>p.conn).length<2)return;
  const player=room.players.find(p=>p.color===room.engine.current());
  if(player.conn||!player.lostAt)return;
  const wait=player.lostAt+CFG.abandonSec*1000-now();
  room.absentTimer=setTimeout(()=>{
    if(!canAbandon(player)){pumpAbsent(room);return}
    room.engine.skipAbsent();
    room.version++;afterEngine(room);
  },Math.max(0,wait));
  room.absentTimer.unref();
}
function closeRoom(room,bySlot){
  clearTimeout(room.stuckTimer);
  clearTimeout(room.absentTimer);
  room.status='closed';room.closedBy=bySlot;room.closedAt=now();
  broadcast(room);
  setTimeout(()=>room.players.forEach(p=>{if(p.conn){try{p.conn.end()}catch(e){}p.conn=null}}),500);
}
function dropRoom(room){
  clearTimeout(room.stuckTimer);
  clearTimeout(room.absentTimer);
  rooms.delete(room.code);
  room.players.forEach(p=>{if(p.conn){try{p.conn.end()}catch(e){}}});
}

/* ---------- API ---------- */
async function api(req,res,pathname){
  const ip=ipOf(req);
  if(limited('ip:'+ip,CFG.ipMax,60e3))return json(res,429,{ok:false,err:'rate'});
  let b;try{b=await readBody(req)}catch(e){return json(res,400,{ok:false,err:'bad'})}
  if(typeof b!=='object'||!b)return json(res,400,{ok:false,err:'bad'});

  if(pathname==='/api/create'){
    if(limited('create:'+ip,CFG.createMax,60e3))return json(res,429,{ok:false,err:'rate'});
    const mode=b.mode??b.pair;
    if(!okToken(b.token)||typeof mode!=='string'||!Object.hasOwn(MODES,mode))return json(res,400,{ok:false,err:'bad'});
    if(rooms.size>=CFG.maxRooms)return json(res,503,{ok:false,err:'busy'});
    // Старую пустую комнату этого же игрока убираем, чтобы не копились.
    for(const r of rooms.values())if(r.status==='waiting'&&r.players[0].token===b.token)dropRoom(r);
    const code=newCode();if(!code)return json(res,503,{ok:false,err:'busy'});
    const groups=MODES[mode];
    const room={code,mode,groups,round:0,rematch:new Set(),status:'waiting',noLap:!!b.noLap,created:now(),lastActive:now(),version:0,engine:null,seen:[],stuckTimer:null,closedBy:null,
      players:[{token:b.token,name:cleanName(b.name,'Игрок 1'),color:groups[0][0],conn:null,lostAt:now()}]};
    rooms.set(code,room);log('комната создана',code);
    return json(res,200,{ok:true,code});
  }

  if(pathname==='/api/join'){
    if(limited('join:'+ip,CFG.joinMax,60e3))return json(res,429,{ok:false,err:'rate'});
    if(!okToken(b.token)||!okCode(b.code))return json(res,400,{ok:false,err:'bad'});
    const room=rooms.get(b.code);
    if(!room||room.status==='closed')return json(res,404,{ok:false,err:'nocode'});
    const mine=room.players.findIndex(p=>p.token===b.token);
    if(mine>=0)return json(res,200,{ok:true,code:room.code});      // повторное нажатие «Войти» — это тот же игрок
    const i=room.players.length;
    if(room.status!=='waiting'||i>=room.groups.length)return json(res,409,{ok:false,err:'full'});
    room.players.push({token:b.token,name:cleanName(b.name,`Игрок ${i+1}`),color:room.groups[i][0],conn:null,lostAt:now()});
    if(room.players.length===room.groups.length)startGame(room);
    room.version++;room.lastActive=now();
    broadcast(room);
    return json(res,200,{ok:true,code:room.code});
  }

  if(pathname==='/api/action'){
    if(!okToken(b.token)||!okCode(b.code))return json(res,400,{ok:false,err:'bad'});
    const room=rooms.get(b.code);if(!room)return json(res,404,{ok:false,err:'nocode'});
    const slot=room.players.findIndex(p=>p.token===b.token);
    if(slot<0)return json(res,403,{ok:false,err:'bad'});
    if(limited('act:'+b.token,CFG.actMax,5e3))return json(res,429,{ok:false,err:'rate'});
    const t=b.t,player=room.players[slot];

    if(t==='leave'){
      if(room.status!=='closed')closeRoom(room,slot);
      return json(res,200,{ok:true});
    }
    if(typeof b.aid!=='string'||b.aid.length<8||b.aid.length>40)return json(res,400,{ok:false,err:'bad'});
    const actionId=slot+':'+b.aid;
    if(room.seen.includes(actionId))return json(res,200,{ok:true,dup:true});     // это действие уже выполнено
    const started=performance.now();
    if(t==='rematch'){
      if(room.status!=='over')return json(res,409,{ok:false,err:'phase'});
      // Голоса в одной партии независимы, поэтому могут прийти с одной версией.
      if(!Number.isInteger(b.v)||b.v<room.overVersion||b.v>room.version)return json(res,409,{ok:false,err:'stale'});
      room.rematch.add(slot);
      if(room.rematch.size===room.players.length)startGame(room,room.engine.winner());
    }else{
      if(room.status!=='playing')return json(res,409,{ok:false,err:'phase'});
      if(b.v!==room.version)return json(res,409,{ok:false,err:'stale'});
      let err='bad';
      if(t==='roll')err=room.engine.roll(player.color);
      else if(t==='move'){
        if(Number.isInteger(b.i)&&b.i>=0&&CHOICES.has(b.choice))err=room.engine.move(player.color,b.i,b.choice);
      }else if(t==='abandon'){
        const others=room.players.filter(p=>p!==player);
        if(others.every(canAbandon)){room.engine.abandon(player.color);err=''}
        else err='early';
      }
      if(err)return json(res,409,{ok:false,err});
    }
    room.seen.push(actionId);if(room.seen.length>100)room.seen.shift();
    room.version++;afterEngine(room);
    res.setHeader('Server-Timing',`action;dur=${(performance.now()-started).toFixed(2)}`);
    return json(res,200,{ok:true});
  }
  return json(res,404,{ok:false,err:'bad'});
}

/* ---------- поток событий (сервер -> браузер) ---------- */
function events(req,res,url){
  const code=url.searchParams.get('code'),token=url.searchParams.get('token');
  res.writeHead(200,{'Content-Type':'text/event-stream; charset=utf-8','Cache-Control':'no-store','Connection':'keep-alive','X-Accel-Buffering':'no'});
  res.write('retry: 2000\n\n');
  const room=okCode(code)&&okToken(token)?rooms.get(code):null;
  const slot=room?room.players.findIndex(p=>p.token===token):-1;
  if(!room||slot<0){sse(res,'gone','{}');return res.end()}
  const p=room.players[slot];
  if(p.conn){try{p.conn.end()}catch(e){}}          // новая вкладка/подключение заменяет старое
  p.conn=res;p.lostAt=0;room.lastActive=now();
  const beat=setInterval(()=>{try{res.write(': ping\n\n')}catch(e){}},15000);
  req.on('close',()=>{
    clearInterval(beat);
    if(p.conn!==res||rooms.get(code)!==room)return;
    p.conn=null;p.lostAt=now();room.lastActive=now();
    if(room.status!=='closed'){broadcast(room);pumpAbsent(room)}
  });
  broadcast(room);          // остальным — «соперник снова в сети», этому — полное состояние
  pumpAbsent(room);
}

/* ---------- файлы сайта ---------- */
function serveStatic(req,res,pathname){
  if(pathname==='/')pathname='/index.html';
  const file=path.normalize(path.join(PUBLIC,pathname));
  const ext=path.extname(file);
  if(!file.startsWith(PUBLIC+path.sep)||!Object.hasOwn(MIME,ext))return notFound(res);
  fs.stat(file,(error,stat)=>{
    if(error||!stat.isFile())return notFound(res);
    const tag=`"${stat.ino}-${stat.mtimeMs}-${stat.size}"`;
    const headers={'Content-Type':MIME[ext],'Cache-Control':ext==='.png'?'public, max-age=86400':'no-cache',ETag:`W/${tag}`};
    const cached=req.headers['if-none-match']?.split(',').some(value=>{
      const candidate=value.trim();
      return candidate==='*'||candidate.replace(/^W\//,'')===tag;
    });
    if(cached){
      res.writeHead(304,headers);
      return res.end();
    }
    if(req.method==='HEAD'){
      res.writeHead(200,{...headers,'Content-Length':stat.size});
      return res.end();
    }
    fs.readFile(file,(error,data)=>{
      if(error)return notFound(res);
      res.writeHead(200,{...headers,'Content-Length':data.length});
      res.end(data);
    });
  });
}
function notFound(res){res.writeHead(404,{'Content-Type':'text/plain; charset=utf-8'});res.end('Не найдено')}

function handler(req,res){
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('X-Frame-Options','DENY');
  res.setHeader('Referrer-Policy','no-referrer');
  res.setHeader('Content-Security-Policy',"default-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data: blob:; connect-src 'self'; frame-ancestors 'none'");
  let url;try{url=new URL(req.url,'http://x')}catch(e){return notFound(res)}
  const p=url.pathname;
  if(p==='/healthz')return json(res,200,{ok:true,rooms:rooms.size});
  if(p==='/events'&&req.method==='GET')return events(req,res,url);
  if(p.startsWith('/api/')){
    if(req.method!=='POST')return json(res,405,{ok:false,err:'bad'});
    return api(req,res,p).catch(e=>{log('ошибка',e&&e.message);if(!res.headersSent)json(res,500,{ok:false,err:'server'})});
  }
  if(req.method!=='GET'&&req.method!=='HEAD')return notFound(res);
  serveStatic(req,res,p);
}

/* ---------- уборка старых комнат ---------- */
function cleanup(){
  const t=now();
  for(const r of [...rooms.values()]){
    const gone=r.players.every(p=>!p.conn);
    if(r.status==='waiting'&&t-r.created>CFG.waitRoomMs)dropRoom(r);
    else if(r.status==='closed'&&t-r.closedAt>60e3)dropRoom(r);
    else if(r.status==='over'&&t-r.finishedAt>CFG.overRoomMs)dropRoom(r);
    else if(gone&&t-r.lastActive>CFG.idleRoomMs)dropRoom(r);
  }
  for(const [k,b] of buckets)if(t-b.t0>120e3)buckets.delete(k);
}

function start(port){
  const server=http.createServer(handler);
  server.keepAliveTimeout=70e3;
  const timer=setInterval(cleanup,60e3);timer.unref();
  server.once('close',()=>clearInterval(timer));
  return new Promise(ok=>server.listen(port,()=>{log('сервер запущен, порт',server.address().port);ok(server)}));
}
module.exports={start,rooms,CFG,cleanup,resetLimits:()=>buckets.clear()};
if(require.main===module){
  process.on('uncaughtException',e=>log('необработанная ошибка:',e&&e.stack||e));
  start(+process.env.PORT||3000);
}
