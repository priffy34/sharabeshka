'use strict';
/* ===== Сетевая игра: связь с сервером =====
   Сервер хранит партию и проверяет все ходы. Здесь — только отправка действий
   и отрисовка того состояния, которое прислал сервер. */
const net=(()=>{
  let sess=null,es=null,lastV=-1,room=null,frames=[],prevLogN=0,built=false,pendingAction=null,opening=false,recvAt=0,linkUp=false;
  let rollTimer=0, rolledDice=null;
  const ERR={nocode:'Комната не найдена. Проверьте код.',full:'В комнате больше нет свободных мест.',rate:'Слишком много запросов. Подождите немного.',
    bad:'Не получилось. Обновите страницу и попробуйте ещё раз.',busy:'Сервер сейчас занят. Попробуйте позже.',server:'Ошибка сервера. Попробуйте ещё раз.',
    early:'Ещё рано: соперники могут вернуться.',stale:'Состояние партии обновилось. Повторите действие.'};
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
    $('lcopy').textContent='Скопировать ссылку для игроков';
    es=new EventSource('/events?code='+s.code+'&token='+s.token);
    es.addEventListener('state',e=>{linkUp=true;onState(JSON.parse(e.data))});
    es.addEventListener('gone',()=>{backToMenu('Комната больше не существует (она могла устареть, или сервер перезапускался).')});
    es.onopen=()=>{linkUp=true;updateNet()};
    es.onerror=()=>{linkUp=false;updateNet()};
  }
  function stop(keepUI){
    if(es){es.close();es=null}
    clearTimeout(rollTimer);rollTimer=0;rolledDice=null;
    sess=null;lastV=-1;room=null;frames=[];prevLogN=0;built=false;linkUp=false;pendingAction=null;
    if(!keepUI){clearSess();ONLINE=false;updateNet()}
  }
  function backToMenu(msg){
    stop();routePending=null;closeDialog($('routeChoice'));G=null;V=null;show('setup');refreshCont();setErr(msg||'');
  }
  function leave(){
    const s=sess;
    if(s)post('/api/action',{code:s.code,token:s.token,t:'leave'}).catch(()=>{});
    stop();
  }

  async function create(mode){
    if(opening)return;
    opening=true;
    setErr('');
    const token=rand();
    let r;try{r=await post('/api/create',{token,name:myName(),mode,noLap:!allowLap})}catch(e){return setErr('Нет связи с сервером.')}
    finally{opening=false}
    if(!r.ok)return setErr(ERR[r.err]||ERR.server);
    open({code:r.code,token});
  }
  async function join(){
    if(opening)return;
    setErr('');
    const code=$('netcode').value.replace(/\D/g,'');
    if(code.length!==6)return setErr('Код — это 6 цифр.');
    opening=true;
    const token=rand();
    let r;try{r=await post('/api/join',{token,name:myName(),code})}catch(e){return setErr('Нет связи с сервером.')}
    finally{opening=false}
    if(!r.ok)return setErr(ERR[r.err]||ERR.server);
    open({code:r.code,token});
  }

  /* ---- действия игрока ---- */
  async function send(a){
    if(!sess||pendingAction)return;
    const body={...a,code:sess.code,token:sess.token,aid:rand(),v:lastV};   // aid — защита от двойной отправки
    pendingAction=body;
    try{
      for(let k=0;k<5&&pendingAction===body;k++){
        try{
          const j=await post('/api/action',body);
          if(pendingAction!==body)return;
          if(!j.ok&&ERR[j.err]&&j.err!=='bad')toast(ERR[j.err]);
          return j;
        }catch(e){await sleep(1200)}      // нет связи — повторяем то же самое действие (сервер не выполнит его дважды)
      }
      if(pendingAction===body)toast('Нет связи с сервером');
    }finally{if(pendingAction===body)pendingAction=null}
  }

  /* ---- состояние от сервера ---- */
  function onState(m){
    if(m.v<lastV)return;                  // устаревшее сообщение
    const advanced=m.v>lastV;
    const newRound=room?.round!==m.room.round;
    const lobbySize=room?.players.length||0;
    if(advanced&&routePending){routePending=null;closeDialog($('routeChoice'))}
    if(advanced){
      clearTimeout(rollTimer);rollTimer=0;rolledDice=null;
      const event=m.ev?.find(([kind])=>kind==='roll');
      if(event){
        rolledDice=event[2]||null;
        if(V===null&&!document.hidden&&!reducedMotion.matches){
          rollTimer=setTimeout(()=>{
            rollTimer=0;G.netRolling=false;render();
          },rollAnimationMs);
        }
      }
    }
    lastV=m.v;room=m.room;recvAt=Date.now();
    if(room.status==='closed'){
      const mine=room.closedBy===room.me;
      return backToMenu(mine?'':'Игрок вышел, комната закрыта.');
    }
    if(!m.game){renderLobby(lobbySize);show('lobby');updateNet();return}
    const g=m.game,previous=newRound&&built&&G?.win?P:null;
    if(newRound){
      frames=[];prevLogN=0;V=null;routePending=null;
      closeDialog($('routeChoice'));$('stats').hidden=true;$('drawPanel').open=false;
    }
    ONLINE=true;P=g.P;
    G={...g.G,ai:null,online:true,me:room.players[room.me].color,meSlot:room.me,rematch:room.rematch,
      frames,aiPaused:false,askLap:[],forced:false,offline:{},netRolling:!!rollTimer,netDice:rolledDice};
    room.players.forEach(p=>{if(!p.connected)G.offline[p.color]=true});
    G.opts=g.G.opts.map(o=>({...o,pc:P[o.i]}));
    if(!frames.length||G.logN>prevLogN){       // кадры для просмотра истории партии
      const n=Math.min(G.log.length,G.logN-prevLogN);
      frames.push({P:clone(P),cur:G.cur,dice:[...G.dice],d:G.log.slice(0,n).reverse().join('; ')||(G.phase==='draw'?'Начало жеребьёвки':'Начало партии'),idx:G.lastIdx});
      prevLogN=G.logN;
    }
    if(advanced)(m.ev||[]).forEach(([k,t,detail])=>fx(k,t,detail));
    if(V!==null)V=Math.min(V,frames.length-1);
    show('game');
    if(!built||newRound){built=true;V=null;buildBoard(previous);render()}else render();
    updateNet();
  }

  function renderLobby(previousSize){
    $('lcode').textContent=room.code;
    $('lmode').textContent=MODE_LABELS[room.mode]+' · '+lapLabel(room.noLap);
    $('lplayers').innerHTML=room.groups.map((colors,i)=>{
      const p=room.players[i];
      return `<div class="lp${p?' in':''}${p&&i>=previousSize?' joined':''}" style="--c:${HEX[colors[0]]}"><div class="colorDots">${colorDots(colors)}</div><span>${p?esc(p.name)+(i===room.me?' · вы':''):'Свободное место'}</span><em>${p?(p.connected?'в сети':'не в сети'):''}</em></div>`}).join('');
    $('lstatus').textContent=`Подключились ${room.players.length} из ${room.groups.length}. Отправьте код или ссылку остальным игрокам.`;
  }

  function fmt(s){const m=Math.floor(s/60);return m?`${m} мин ${s%60} с`:`${s} с`}
  function updateNet(){
    const el=$('netstat'),ab=$('abandon');
    if(!ONLINE||!room){el.hidden=true;ab.hidden=true;return}
    let msg='',cls='',showAb=false;
    if(!linkUp){msg='Нет связи с сервером — переподключаюсь…';cls='bad'}
    else if(G){
      const others=room.players.filter((p,i)=>i!==room.me),offline=others.filter(p=>!p.connected);
      if(offline.length){
        const absent=p=>p.absent+Math.floor((Date.now()-recvAt)/1000);
        msg='Не в сети: '+offline.map(p=>`${p.name} (${fmt(absent(p))})`).join(', ');cls='warn';
        showAb=!G.win&&offline.length===others.length&&offline.every(p=>absent(p)>=room.abandonSec);
        const current=offline.find(p=>p.color===col());
        if(!G.win&&current&&room.players.filter(p=>p.connected).length>=2){
          const wait=Math.max(0,room.abandonSec-absent(current));
          const action=G.phase==='draw'?'Бросок за него сделает сервер':'Ход будет пропущен';
          msg+=wait?`. ${action} через ${fmt(wait)}.`:`. ${action}.`;
        }
      }
    }
    el.hidden=!msg;
    renderText(el,msg);
    if(el.className!==cls)el.className=cls;
    ab.hidden=!showAb;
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
    if(t.id==='abandon'){if(confirm('Остальные игроки не вернулись. Завершить партию вашей победой?'))send({t:'abandon'});return}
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
