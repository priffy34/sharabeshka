'use strict';
/* Проверка в настоящих браузерах: два независимых окна играют друг с другом.
   Запуск (нужен Playwright): node test/e2e.js */
process.env.SHAR_STUCK_MS='30';           // в тесте не ждём по секунде на каждый пропуск
const {chromium}=require('playwright');
const S=require('../server/server');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const fail=m=>{console.error('ПРОВАЛ:',m);process.exitCode=1};
const ok=m=>console.log('ок   ',m);

(async()=>{
  S.CFG.actMax=1e6;S.CFG.ipMax=1e6;   // тест кликает быстрее любого человека
  const server=await S.start(0);const base='http://127.0.0.1:'+server.address().port;
  const browser=await chromium.launch();
  const errors=[];
  const mk=async(name,vp)=>{
    const ctx=await browser.newContext({viewport:vp||{width:1280,height:800}});   // отдельный контекст = отдельный браузер
    const p=await ctx.newPage();
    p.on('pageerror',e=>errors.push(name+': '+e.message));
    p.on('console',m=>{if(m.type()==='error'&&!/fonts\.g|ERR_(INTERNET|NAME|CONNECTION)|status of 409/.test(m.text()))errors.push(name+' console: '+m.text())});
    return p;
  };
  const A=await mk('A'),B=await mk('B');

  // 1. создание комнаты
  await A.goto(base);await A.fill('#netname','Аня');
  await A.click('[data-setup="online"]');await A.click('[data-net="yellow,red"]');
  await A.waitForSelector('#lobby:not([hidden])');
  const code=(await A.textContent('#lcode')).trim();
  /^\d{6}$/.test(code)?ok('комната создана, код '+code):fail('код комнаты: '+code);
  await A.screenshot({path:'/tmp/shot-lobby.png'});

  // 2. подключение по ссылке
  await B.goto(base+'/?room='+code);await B.fill('#netname','Боря');await B.click('#netjoin');
  await A.waitForSelector('#game:not([hidden])',{timeout:5000});await B.waitForSelector('#game:not([hidden])',{timeout:5000});
  ok('оба игрока видят игровое поле');

  const state=p=>p.evaluate(()=>JSON.stringify({P,cur:G.cur,q:G.queue,win:G.win,v:G.phase}));
  const same=async()=>{await sleep(150);return (await state(A))===(await state(B))};
  const finishDraw=async(a,b)=>{
    for(let i=0;i<30&&await a.evaluate(()=>G.phase==='draw');i++){
      const current=await a.evaluate(()=>myTurn())?a:b;
      const before=await current.evaluate(()=>G.logN);
      await current.click('#roll');
      await current.waitForFunction(n=>G.logN>n,before);
      await a.waitForFunction(n=>G.logN>n,before);
    }
  };
  await finishDraw(A,B);
  (await same())?ok('поле у обоих одинаковое'):fail('рассинхронизация сразу после старта');

  // 3. игра через интерфейс: каждый ходит в своём окне
  let moves=0,desync=0,sawRoute=false;
  for(let k=0;k<4000;k++){
    const win=await A.evaluate(()=>G.win);if(win)break;
    for(const [pg,nm] of [[A,'A'],[B,'B']]){
      const rolled=await pg.evaluate(()=>{const b=document.getElementById('roll');if(b.disabled)return false;b.click();return true});
      if(rolled){await sleep(30);moves++;continue}
      const sel=await pg.$$('.sel');
      if(sel.length){
        const i=await sel[Math.floor(Math.random()*sel.length)].getAttribute('data-i');
        await pg.evaluate(i=>pick(+i),i);await sleep(30);
        if(await pg.evaluate(()=>document.getElementById('routeChoice').open)){
          sawRoute=true;
          await pg.evaluate(id=>document.getElementById(id).click(),Math.random()<.5?'routeHome':'routeLap');
        }
        moves++;
      }
    }
    if(k%25===0&&!(await same()))desync++;
    await sleep(5);
  }
  const fin=await A.evaluate(()=>({win:G.win,home:P.filter(x=>x.color===G.win&&x.st==='home').length}));
  fin.win&&fin.home===4?ok(`партия сыграна до победы (${moves} действий, победил ${fin.win}), вопрос про второй круг показан: ${sawRoute}`):fail('партия не закончилась: '+JSON.stringify(fin));
  await sleep(300);
  (await same())&&desync===0?ok('состояния окон совпадали на протяжении всей партии'):fail('рассинхронизация: '+desync);
  await A.screenshot({path:'/tmp/shot-game.png'});

  // 4. нельзя ходить за соперника из консоли
  const A2=await mk('A2'),B2=await mk('B2');
  await A2.goto(base);await A2.fill('#netname','Вера');await A2.click('[data-setup="online"]');await A2.click('[data-net="green,blue"]');await A2.waitForSelector('#lobby:not([hidden])');
  const code2=(await A2.textContent('#lcode')).trim();
  await B2.goto(base);await B2.fill('#netname','Гена');await B2.fill('#netcode',code2);await B2.click('#netjoin');
  await A2.waitForSelector('#game:not([hidden])');await B2.waitForSelector('#game:not([hidden])');
  await finishDraw(A2,B2);
  const meFirst=await A2.evaluate(()=>col()===G.me);
  const [idle,mine]=meFirst?[B2,A2]:[A2,B2];
  const dis=await idle.evaluate(()=>document.getElementById('roll').disabled);
  dis?ok('кнопка броска у ожидающего игрока заблокирована'):fail('у ожидающего кнопка броска активна');
  const r=await idle.evaluate(async()=>{
    const s=JSON.parse(sessionStorage.getItem('shar-net'));
    const x=await fetch('/api/action',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({code:s.code,token:s.token,aid:'forged-0000001',v:0,t:'roll'})});
    return x.json()});
  r.ok===false?ok('ход вне очереди из консоли отклонён сервером ('+r.err+')'):fail('сервер принял чужой бросок');

  // 5. обновление страницы возвращает в ту же партию
  await mine.evaluate(()=>document.getElementById('roll').click());await sleep(300);
  const before=await state(mine);await mine.reload();
  await mine.waitForSelector('#game:not([hidden])',{timeout:5000});await sleep(300);
  (await state(mine))===before?ok('после обновления страницы партия на месте'):fail('после перезагрузки состояние другое');

  // 6. отключение соперника видно
  await idle.context().setOffline(true);await sleep(100);
  await idle.context().close();
  await mine.waitForFunction(()=>!document.getElementById('netstat').hidden,null,{timeout:8000});
  ok('при потере связи соперником показывается уведомление: «'+(await mine.textContent('#netstat'))+'»');

  // 7. телефон: нет горизонтальной прокрутки
  const M=await mk('M',{width:390,height:844});
  for(const step of ['setup','lobby','game']){
    if(step==='lobby'){await M.fill('#netname','Тел');await M.click('[data-setup="online"]');await M.click('[data-net="yellow,red"]');await M.waitForSelector('#lobby:not([hidden])')}
    if(step==='game'){const c=(await M.textContent('#lcode')).trim();const T=await mk('T',{width:390,height:844});await T.goto(base);await T.fill('#netcode',c);await T.click('#netjoin');await M.waitForSelector('#game:not([hidden])');await T.waitForSelector('#game:not([hidden])');await M.screenshot({path:'/tmp/shot-mobile.png'});
      const w=await T.evaluate(()=>[document.documentElement.scrollWidth,innerWidth]);w[0]<=w[1]?ok('телефон, игра у второго: без горизонтальной прокрутки'):fail('прокрутка в игре '+w)}
    else await M.goto(base).catch(()=>{});
    const w=await M.evaluate(()=>[document.documentElement.scrollWidth,innerWidth]);
    w[0]<=w[1]?ok('телефон, экран «'+step+'»: без горизонтальной прокрутки'):fail('прокрутка на экране '+step+': '+w);
  }

  errors.length?fail('ошибки в консоли браузера:\n'+errors.join('\n')):ok('ошибок JavaScript в браузерах нет');
  await browser.close();server.closeAllConnections();server.close();
})().catch(e=>{fail(e.stack||e);process.exit(1)});
