'use strict';
/* ===== Сетевая игра: связь с сервером =====
   Сервер хранит партию и проверяет все ходы. Здесь — только отправка действий
   и отрисовка того состояния, которое прислал сервер. */
const net=(()=>{
  let sess=null,es=null,lastV=-1,room=null,frames=[],prevLogN=0,built=false,busy=false,recvAt=0,linkUp=false;
  const ERR={nocode:'Комната не найдена. Проверьте код.',full:'В этой комнате уже два игрока.',rate:'Слишком много запросов. Подождите немного.',
    bad:'Не получилось. Обновите страницу и попробуйте ещё раз.',busy:'Сервер сейчас занят. Попробуйте позже.',server:'Ошибка сервера. Попробуйте ещё раз.',
    early:'Ещё рано: соперник мог просто потерять связь.'};
  const rand=()=>{const a=new Uint8Array(16);crypto.getRandomValues(a);return[...a].map(b=>b.toString(16).padStart(2,'0')).join('')};
  const sleep=ms=>new Promise(r=>setTimeout(r,ms));
  const rd=(st,k)=>{try{return JSON.parse(st.getItem(k))}catch(e){return null}};
  const wr=(st,k,v)=>{try{st.setItem(k,JSON.stringify(v))}catch(e){}};
  const rm=(st,k)=>{try{st.removeItem(k)}catch(e){}};
  const post=async(path,body)=>{const r=await fetch(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});return r.json()};
  const setErr=t=>{$('neterr').textContent=t||''};
  const myName=()=>{const n=$('netname').value.trim().slice(0,14);try{if(n)localStorage.setItem('shar-n0',n)}catch(e){}return n};

  function saveSess(s){wr(sessionStorage,'shar-net',s);wr(localStorage,'shar-net',s)}
  function clearSess(){rm(sessionStorage,'shar-net');rm(localStorage,'shar-net')}

  function open(s){
    stop(true);sess=s;saveSess(s);setErr('');
    es=new EventSource('/events?code='+s.code+'&token='+s.token);
    es.addEventListener('state',e=>{linkUp=true;onState(JSON.parse(e.data))});
    es.addEventListener('gone',()=>{backToMenu('Комната больше не существует (она могла устареть, или сервер перезапускался).')});
    es.onopen=()=>{linkUp=true;updateNet()};
    es.onerror=()=>{linkUp=false;updateNet()};
  }
  function stop(keepUI){
    if(es){es.close();es=null}
    sess=null;lastV=-1;room=null;frames=[];prevLogN=0;built=false;linkUp=false;
    if(!keepUI){clearSess();ONLINE=false;updateNet()}
  }
  function backToMenu(msg){
    stop();G=null;V=null;show('setup');refreshCont();setErr(msg||'');
  }
  function leave(){
    const s=sess;
    if(s)post('/api/action',{code:s.code,token:s.token,t:'leave'}).catch(()=>{});
    stop();
  }

  async function create(pair){
    setErr('');
    const token=rand();
    let r;try{r=await post('/api/create',{token,name:myName()||'Игрок 1',pair,noLap:!allowLap})}catch(e){return setErr('Нет связи с сервером.')}
    if(!r.ok)return setErr(ERR[r.err]||ERR.server);
    open({code:r.code,token});
  }
  async function join(){
    setErr('');
    const code=$('netcode').value.replace(/\D/g,'');
    if(code.length!==6)return setErr('Код — это 6 цифр.');
    const token=rand();
    let r;try{r=await post('/api/join',{token,name:myName()||'Игрок 2',code})}catch(e){return setErr('Нет связи с сервером.')}
    if(!r.ok)return setErr(ERR[r.err]||ERR.server);
    open({code:r.code,token});
  }

  /* ---- действия игрока ---- */
  async function send(a){
    if(!sess||busy)return;
    busy=true;
    const body={...a,code:sess.code,token:sess.token,aid:rand(),v:lastV};   // aid — защита от двойной отправки
    try{
      for(let k=0;k<5;k++){
        try{
          const r=await fetch('/api/action',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
          const j=await r.json();
          if(!j.ok&&ERR[j.err]&&j.err!=='bad')toast(ERR[j.err]);
          return j;
        }catch(e){await sleep(1200)}      // нет связи — повторяем то же самое действие (сервер не выполнит его дважды)
      }
      toast('Нет связи с сервером');
    }finally{busy=false}
  }

  /* ---- состояние от сервера ---- */
  function onState(m){
    if(m.v<lastV)return;                  // устаревшее сообщение
    lastV=m.v;room=m.room;recvAt=Date.now();
    if(room.status==='closed'){
      const mine=room.closedBy===room.me;
      return backToMenu(mine?'':'Соперник вышел, партия закрыта.');
    }
    if(!m.game){renderLobby();show('lobby');updateNet();return}
    const g=m.game;
    ONLINE=true;P=g.P;
    G={...g.G,ai:null,online:true,me:room.players[room.me].color,frames,aiPaused:false,askLap:[],forced:false,offline:{}};
    room.players.forEach(p=>{if(!p.connected)G.offline[p.color]=true});
    G.opts=g.G.opts.map(o=>({...o,pc:P[o.i]}));
    if(!frames.length||G.logN>prevLogN){       // кадры для просмотра истории партии
      const n=Math.min(G.log.length,G.logN-prevLogN);
      frames.push({P:clone(P),cur:G.cur,dice:[...G.dice],d:frames.length?G.log.slice(0,n).reverse().join('; '):'Начало партии',idx:G.lastIdx});
      prevLogN=G.logN;
    }
    (m.ev||[]).forEach(([k,t])=>{if(k&&SND[k])SND[k]();if(t)toast(t)});
    if(V!==null)V=Math.min(V,frames.length-1);
    show('game');
    if(!built){built=true;V=null;buildBoard();render();unInit()}else render();
    updateNet();
  }

  function renderLobby(){
    $('lcode').textContent=room.code;
    $('lmode').textContent='Режим: '+lapLabel(room.noLap);
    const colors=sessColors();
    $('lplayers').innerHTML=colors.map((c,i)=>{
      const p=room.players[i];
      return `<div class="lp${p?' in':''}" style="--c:${HEX[c]}"><i></i><span>${p?esc(p.name)+(i===room.me?' · вы':''):'ждём игрока…'}</span><em>${p?(p.connected?'в сети':'не в сети'):''}</em></div>`}).join('');
    $('lstatus').textContent=room.players.length<2?'Отправьте код или ссылку другу. Партия начнётся, как только он войдёт.':'Игрок вошёл — начинаем!';
  }
  // цвета комнаты: у создателя первый, у второго игрока — парный
  const sessColors=()=>{const c=room.players[0].color;return[c,OPP[c]]};

  function fmt(s){const m=Math.floor(s/60);return m?`${m} мин ${s%60} с`:`${s} с`}
  function updateNet(){
    const el=$('netstat'),ab=$('abandon');
    if(!ONLINE||!room){el.hidden=true;ab.hidden=true;return}
    let msg='',cls='',showAb=false;
    if(!linkUp){msg='Нет связи с сервером — переподключаюсь…';cls='bad'}
    else if(G&&!G.win){
      const opp=room.players[1-room.me];
      if(opp&&!opp.connected){
        const abs=opp.absent+Math.round((Date.now()-recvAt)/1000);
        msg=`Соперник отключился (${fmt(abs)}). Партия сохранена, ждём его возвращения.`;cls='warn';
        showAb=abs>=(room.abandonSec||300);
      }
    }
    el.hidden=!msg;el.textContent=msg;el.className=cls;ab.hidden=!showAb;
  }
  setInterval(updateNet,1000);

  /* ---- события на странице ---- */
  document.addEventListener('click',e=>{
    const t=e.target,c=t.closest&&t.closest('[data-net]');
    if(c)return create(c.dataset.net);
    if(t.id==='netjoin')return join();
    if(t.id==='lleave'){leave();show('setup');refreshCont();return}
    if(t.id==='lcopy'&&room){
      const link=location.origin+'/?room='+room.code;
      (navigator.clipboard?navigator.clipboard.writeText(link):Promise.reject()).then(()=>{t.textContent='Ссылка скопирована ✓'},()=>{prompt('Скопируйте ссылку:',link)});
      return;
    }
    if(t.id==='abandon'){if(confirm('Соперник не вернулся. Завершить партию вашей победой?'))send({t:'abandon'});return}
    if(t.id==='netcont'){const s=rd(localStorage,'shar-net');if(s)open(s);return}
  });
  document.addEventListener('keydown',e=>{if(e.key==='Enter'&&e.target.id==='netcode')join()});

  /* ---- запуск страницы ---- */
  try{const n=localStorage.getItem('shar-n0');if(n)$('netname').value=n}catch(e){}
  const q=new URLSearchParams(location.search).get('room');
  if(q&&/^\d{6}$/.test(q)){$('netcode').value=q;setErr('Вас пригласили в комнату '+q+'. Введите имя и нажмите «Войти».')}
  const live=rd(sessionStorage,'shar-net'),last=rd(localStorage,'shar-net');
  if(live)open(live);                           // страницу обновили — возвращаемся в ту же партию
  else if(last){$('netcont').hidden=false;$('netcont').textContent='Вернуться в сетевую партию (код '+last.code+')'}

  return{send,leave,create,join};
})();
