'use strict';
/* Тесты правил: запускаются на том же движке, что и сервер. */
const test=require('node:test'),assert=require('node:assert/strict');
const {createEngine}=require('../server/engine');

// Ставит позицию: pieces = {индекс: {st,p}}; кубики dice; ходит жёлтый.
function setup(noLap,pieces,dice){
  const e=createEngine(['yellow','red'],{yellow:'A',red:'B'},noLap);
  e._eval(`G.cur=0;G.phase='play';G.dice=${JSON.stringify(dice)};G.queue=${JSON.stringify(dice)};G.lap={};G.placed=false;G.ate=false;G.dbl=false;
    ${Object.entries(pieces).map(([i,x])=>`Object.assign(P[${i}],${JSON.stringify(x)});`).join('')} step();`);
  return e;
}
const ST=e=>e.state();

test('полёт передаёт фишку и две клетки для анимации',()=>{
  const e=setup(false,{0:{st:'ring',p:1}},[1]);
  assert.equal(e.move('yellow',0,'default'),'');
  assert.deepEqual(e.events().find(([kind])=>kind==='fly'),
    ['fly','ПОЛЁТ!',{i:0,from:8,to:16}]);
  assert.equal(ST(e).P[0].p,10);
});

test('5 и 4: отказ от второго круга пятёркой, затем четвёрка — домой',()=>{
  // Жёлтая фишка стоит на своей клетке «6» (p=48): пятёркой в дом нельзя, можно только на второй круг; четвёркой — в дом.
  const e=setup(false,{0:{st:'ring',p:48}},[5,4]);
  let s=ST(e);
  assert.deepEqual(s.G.opts.map(o=>[o.i,o.k,o.lap]),[[0,'step',true]]);
  assert.equal(e.move('yellow',0,'decline'),'');          // отказ
  s=ST(e);
  assert.deepEqual(s.G.queue,[4],'пятёрка пропущена, четвёрка осталась');
  assert.equal(s.P[0].st,'ring');
  assert.ok(s.G.opts.some(o=>o.i===0&&o.k==='home'),'четвёрка доступна для входа домой');
  assert.equal(e.move('yellow',0,'home'),'');
  s=ST(e);
  assert.equal(s.P[0].st,'home');assert.equal(s.P[0].p,52);
});

test('отказ от круга одним кубиком не мешает другой фишке сыграть второй кубик',()=>{
  // X на p=48 (пятёрке — только круг). Y уже в доме на p=49: двойкой она идёт внутри дома.
  const e=setup(false,{0:{st:'ring',p:48},1:{st:'home',p:49}},[5,2]);
  assert.equal(e.move('yellow',0,'decline'),'');
  let s=ST(e);
  assert.deepEqual(s.G.queue,[2],'пятёрка пропущена, двойка осталась');
  assert.ok(s.G.opts.some(o=>o.i===1&&o.k==='home'),'другая фишка может использовать двойку');
  assert.equal(e.move('yellow',1,'default'),'');
  assert.equal(ST(e).P[1].p,51);
});

test('если другая фишка может сыграть пятёрку обычным ходом, этот вариант предлагается',()=>{
  const e=setup(false,{0:{st:'ring',p:48},1:{st:'ring',p:10}},[5,4]);
  e.move('yellow',0,'decline');
  const s=ST(e);
  assert.deepEqual(s.G.queue,[5,4]);
  assert.ok(s.G.opts.some(o=>o.i===1&&o.k==='step'));
});

test('отказ — решение по конкретному кубику: следующий кубик спрашивается отдельно, но не бесконечно',()=>{
  const e=setup(false,{0:{st:'ring',p:48}},[5,5]);
  assert.equal(e.move('yellow',0,'decline'),'');          // первая пятёрка пропущена
  let s=ST(e);
  assert.deepEqual(s.G.queue,[5]);
  assert.ok(s.G.opts.some(o=>o.i===0&&o.lap),'вторая пятёрка — отдельное решение');
  assert.equal(e.move('yellow',0,'decline'),'');          // и от неё можно отказаться
  s=ST(e);
  assert.notEqual(s.G.cur,0,'оба кубика обработаны, ход перешёл');
  assert.equal(s.P[0].p,48);
});

test('«лап» и «домой» без права: нельзя выбрать то, чего нет',()=>{
  const e=setup(false,{0:{st:'ring',p:48}},[5,4]);
  assert.equal(e.move('yellow',0,'home'),'bad');          // дом пятёркой невозможен
  assert.equal(e.move('yellow',0,'default'),'bad');
  assert.equal(ST(e).P[0].p,48);
});

test('второй круг по желанию: выбор «lap» ставит фишку на второй круг',()=>{
  const e=setup(false,{0:{st:'ring',p:48}},[5,4]);
  assert.equal(e.move('yellow',0,'lap'),'');
  const s=ST(e);
  assert.equal(s.P[0].st,'ring');assert.equal(s.P[0].p,5);
  assert.deepEqual(s.G.queue,[4]);
});

test('режим «без второго круга»: круга нет ни в каком виде, кубик пропускается',()=>{
  const e=setup(true,{0:{st:'ring',p:48}},[5,4]);
  let s=ST(e);
  assert.ok(s.G.stuck,'пятёрку сыграть нельзя');
  assert.equal(s.G.opts.length,0);
  assert.equal(e.move('yellow',0,'lap'),'phase');
  assert.equal(e.skipStuck(),true);
  s=ST(e);
  assert.deepEqual(s.G.queue,[4]);
  // четвёркой — только домой, и без вопросов (choice default)
  assert.deepEqual(s.G.opts.map(o=>[o.i,o.k,o.lap]),[[0,'home',false]]);
  assert.equal(e.move('yellow',0,'default'),'');
  assert.equal(ST(e).P[0].st,'home');
});

test('сервер не принимает ходы чужой фишкой и вне очереди',()=>{
  const e=setup(false,{0:{st:'ring',p:10},4:{st:'ring',p:10}},[3,2]);
  assert.equal(e.move('yellow',4,'default'),'bad');        // фишка красного
  assert.equal(e.move('red',4,'default'),'turn');          // не его очередь
  assert.equal(e.move('yellow',99,'default'),'bad');
  assert.equal(e.roll('yellow'),'phase');                  // кубики уже брошены
});

test('победа: все четыре фишки в доме завершают партию',()=>{
  const e=setup(false,{0:{st:'home',p:50},1:{st:'home',p:51},2:{st:'home',p:52},3:{st:'ring',p:48}},[1,1]);
  assert.equal(e.move('yellow',3,'home'),'');
  assert.equal(e.winner(),'yellow');
  assert.equal(ST(e).G.phase,'over');
});

test('кубики: оба используются отдельно, меньший играется после большего',()=>{
  const e=setup(false,{0:{st:'ring',p:10}},[6,2]);
  assert.deepEqual(ST(e).G.queue,[6,2]);
  e.move('yellow',0,'default');
  let s=ST(e);assert.equal(s.P[0].p,16);assert.deepEqual(s.G.queue,[2]);
  e.move('yellow',0,'default');
  s=ST(e);assert.equal(s.P[0].p,18);
});

test('съедение выдавленной из туалета фишкой соперника НЕ даёт доп. ход тому, чья фишка съедена',()=>{
  // Жёлтый ходит. Его фишка X в туалете на «3» (s=1), выше стоит фишка красного (s=2).
  // На выходе из туалета (клетка 0) стоит жёлтая фишка Y. Жёлтый играет 3: красная выдавливается и съедает жёлтую Y.
  const e=setup(false,{0:{st:'toi',t:0,s:1,p:39},4:{st:'toi',t:0,s:2,p:15},1:{st:'ring',p:42}},[3,1]);
  assert.ok(ST(e).G.opts.some(o=>o.i===0&&o.k==='climb'));
  assert.equal(e.move('yellow',0,'default'),'');
  const s=ST(e);
  assert.equal(s.P[1].st,'pit','жёлтая Y съедена красной');
  assert.equal(e._eval('G.ate'),false,'жёлтому доп. ход за это не положен');
  // дальше ходит жёлтый вторым кубиком (1), а потом очередь переходит красному
  e._eval('G.queue=[];');
});

test('а когда жёлтый сам съедает красную своим ходом — доп. ход положен',()=>{
  const e=setup(false,{0:{st:'ring',p:10},4:{st:'ring',p:0}},[2,1]);   // красная на клетке жёлтой p=12? проверяем ниже
  e._eval(`P[4].p=mod(START.yellow+12-START.red,N);`);               // красная стоит на клетке жёлтой фишки+2
  e._eval('step();');
  assert.equal(e.move('yellow',0,'default'),'');
  assert.equal(ST(e).P[4].st,'pit');
  assert.equal(e._eval('G.ate'),true);
});

test('два выхода: свои цвета блокируют клетку, а чужой цвет можно съесть',()=>{
  const e=createEngine(['yellow','blue'],{},true,{groups:[['yellow','red'],['blue','green']],starter:'yellow'});
  e._eval(`
    Object.assign(P[4],{st:'ring',p:0});
    Object.assign(P[0],{st:'ring',p:23});
    Object.assign(P[8],{st:'ring',p:13});
    G.queue=[1];G.phase='play';step();
  `);
  assert.ok(!ST(e).G.opts.some(o=>o.i===0),'красная фишка блокирует жёлтую');
  assert.equal(e.move('yellow',8,'default'),'bad');
  assert.equal(e.move('yellow',4,'default'),'');
  assert.equal(ST(e).P[8].st,'pit');
  assert.equal(ST(e).G.stats.yellow.eats,1);
  assert.equal(ST(e).G.pl[ST(e).G.cur],'yellow','съедание красной фишкой даёт игроку ещё ход');
});

test('два выхода: союзный цвет блокирует полёт и выход из туалета',()=>{
  const e=createEngine(['yellow','blue'],{},true,{groups:[['yellow','red'],['blue','green']],starter:'yellow'});
  e._eval(`
    Object.assign(P[0],{st:'ring',p:1});
    Object.assign(P[4],{st:'ring',p:34});
    Object.assign(P[1],{st:'toi',t:0,s:2,p:39});
    Object.assign(P[5],{st:'ring',p:18});
  `);
  assert.ok(!e._eval('moves("yellow",1,true).some(o=>o.pc===P[0])'));
  assert.ok(!e._eval('moves("yellow",6,true).some(o=>o.pc===P[1])'));
});

test('два выхода: второй круг учитывает настройку комнаты для второго цвета',()=>{
  for(const noLap of [false,true]){
    const e=createEngine(['yellow','blue'],{},noLap,{groups:[['yellow','red'],['blue','green']],starter:'yellow'});
    e._eval("Object.assign(P[4],{st:'ring',p:48});G.phase='play';G.queue=[5];step();");
    assert.equal(ST(e).G.opts.some(o=>o.i===4&&o.lap),!noLap);
  }
});

test('два выхода: дублем 6 и 6 можно выставить зелёную и затем синюю',()=>{
  const e=createEngine(['yellow','blue'],{},false,{groups:[['yellow','red'],['blue','green']],starter:'blue'});
  e._eval("globalThis.Math=Object.create(Math);Math.random=()=>.95;");
  assert.equal(e.roll('blue'),'');
  assert.equal(e.move('blue',12,'default'),'');
  assert.deepEqual(ST(e).G.queue,[6]);
  assert.ok(ST(e).G.opts.some(o=>o.i===8&&o.k==='enter'));
  assert.ok(!ST(e).G.opts.some(o=>o.i>=12&&o.k==='enter'));
  assert.equal(e.move('blue',8,'default'),'');
  assert.equal(ST(e).P[8].st,'ring');
  assert.equal(ST(e).P[12].st,'ring');
  assert.equal(e.current(),'blue','дубль по-прежнему даёт ещё ход');
});

test('отказы от круга переживают пересчёт ходов и действуют до следующего кубика',()=>{
  const e=createEngine(['yellow','blue'],{},false,{groups:[['yellow','red'],['blue','green']],starter:'yellow'});
  e._eval(`
    Object.assign(P[0],{st:'ring',p:48});
    Object.assign(P[4],{st:'ring',p:48});
    Object.assign(P[5],{st:'ring',p:10});
    G.phase='play';G.dice=[5,5];G.queue=[5,5];step();
  `);
  assert.equal(e.move('yellow',0,'decline'),'');
  assert.equal(e.move('yellow',4,'decline'),'');
  e._eval('step();');
  assert.deepEqual(ST(e).G.opts.map(o=>o.i),[5]);
  assert.equal(e.move('yellow',5,'default'),'');
  assert.deepEqual(ST(e).G.queue,[5]);
  assert.ok(ST(e).G.opts.some(o=>o.i===0&&o.lap));
  assert.ok(ST(e).G.opts.some(o=>o.i===4&&o.lap));
});
