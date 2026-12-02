'use strict';
const vm=require('vm'),fs=require('fs'),path=require('path'),crypto=require('crypto');
const RULES=fs.readFileSync(path.join(__dirname,'..','public','rules.js'),'utf8');
const ADAPTER=fs.readFileSync(path.join(__dirname,'adapter.js'),'utf8');

/* Кубики бросает сервер, и делает это криптографически случайно. */
const secureMath=Object.create(Math);
secureMath.random=()=>crypto.randomInt(0,0x40000000)/0x40000000;

function createEngine(pair,names,noLap,options){
  const box={Math:secureMath};
  vm.createContext(box,{codeGeneration:{strings:false,wasm:false}});
  vm.runInContext(RULES,box,{filename:'rules.js'});
  vm.runInContext(ADAPTER,box,{filename:'adapter.js'});
  const call=(fn,...a)=>box[fn](...a);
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
    events:()=>JSON.parse(call('api_events')),
    state:()=>JSON.parse(call('api_state')),
    /* только для автотестов */
    _eval:code=>vm.runInContext(code,box),
  };
}
module.exports={createEngine};
