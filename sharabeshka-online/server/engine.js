'use strict';
const vm=require('vm'),fs=require('fs'),path=require('path'),crypto=require('crypto');
const RULES=new vm.Script(fs.readFileSync(path.join(__dirname,'..','public','rules.js'),'utf8'),{filename:'rules.js'});
const ADAPTER=new vm.Script(fs.readFileSync(path.join(__dirname,'adapter.js'),'utf8'),{filename:'adapter.js'});

/* Кубики бросает сервер, и делает это криптографически случайно. */
const secureMath=Object.create(Math);
secureMath.random=()=>crypto.randomInt(0,0x40000000)/0x40000000;

function createEngine(pair,names,noLap,options){
  const box={Math:secureMath};
  vm.createContext(box,{codeGeneration:{strings:false,wasm:false}});
  RULES.runInContext(box);
  ADAPTER.runInContext(box);
  const call=(fn,...a)=>box[fn](...a);
  const stateJSON=()=>call('api_state');
  const eventsJSON=()=>call('api_events');
  call('api_new',pair,names,!!noLap,options);
  return {
    roll:c=>call('api_roll',c),
    move:(c,i,choice)=>call('api_move',c,i,choice),
    isStuck:()=>call('api_isStuck'),
    skipStuck:()=>call('api_skipStuck'),
    current:()=>call('api_current'),
    skipAbsent:()=>call('api_skipAbsent'),
    winner:()=>call('api_over'),
    abandon:w=>call('api_abandon',w),
    eventsJSON,
    events:()=>JSON.parse(eventsJSON()),
    stateJSON,
    state:()=>JSON.parse(stateJSON()),
    series:()=>JSON.parse(call('api_series')),
    /* только для автотестов */
    _eval:code=>vm.runInContext(code,box),
  };
}
module.exports={createEngine};
