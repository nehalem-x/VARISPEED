'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const vm = require('node:vm');
const { join } = require('node:path');
const Core = require('../core.js');

// Executa o tratador do app com renderização controlada, sem copiar sua regra.
const app = readFileSync(join(__dirname, '../app.js'), 'utf8');
const start = app.indexOf('  const outSampleRate =');
const end = app.indexOf('  /* aviso ao sair com exportação', start);
assert.ok(start >= 0 && end > start, 'Seção de exportação ausente');
function harness() {
  const values = {'export.bits':'24', 'export.sampleRate':'48000', 'export.normalize':true, 'export.ceiling':-1, 'export.name':'{nome}_{rate}pct','export.format':'wav'};
  const element = () => ({textContent:'', disabled:false, classList:{add(){},remove(){},contains:()=>false}, attributes:new Map(),setAttribute(k,v){this.attributes.set(k,v)},removeAttribute(k){this.attributes.delete(k)}});
  const el = Object.fromEntries(['exportName','exportFormat','exportProcessing','btnExport','exportLabel'].map(k => [k,element()]));
  let click;
  el.btnExport.addEventListener = (_, callback) => { click=callback; };
  let finishRender;
  const calls={encodes:[],downloads:[],plans:[]};
  const state={loaded:true,canM4a:true,exporting:false,rate:125,playing:false,meta:{name:'ensaio.wav',title:'ensaio',sampleRate:44100,channels:1,duration:10},buffer:{duration:10,numberOfChannels:1}};
  const context={Core,el,state,effectValues:()=>({reverb:state.reverb||0,bass:state.bass||0,spin:state.spin||0}),hasEffects:()=>Core.EFFECTS.some(k=>state[k]>0),renderOutput:(src,plan,sr,values)=>{calls.plans.push({plan,sr,values});return new Promise(resolve=>{finishRender=resolve});},outTimeText:(t)=>Core.fmtTime(t),cfg:k=>values[k],scope:{},performance:{now:()=>0},motionSweep:()=>false,syncStatusPriority(){},status(){},dot(){},repaintScope(){},announceExport(){},celebrateExport(){},setTimeout(){},window:{Motion:{cancel(){}}},URL:{createObjectURL:()=>'blob:fixture',revokeObjectURL(){}},document:{createElement:()=>({click(){calls.downloads.push(this.download)}})},encodeM4a:async(chans,sr,opts)=>{calls.encodes.push({m4a:true,sr,opts});return {size:10};},encodeWav:async(chans,sr,depth,opts)=>{calls.encodes.push({depth,opts});return {size:100};}};
  vm.runInNewContext(app.slice(start,end)+'\nglobalThis.renderSummary=renderExportSummary;', context);
  return {values,el,state,calls,render:context.renderSummary,click:()=>click(),finish:()=>finishRender([])};
}

test('Resumo acompanha o nome, amostragem, canais, profundidade e normalização',()=>{
  const h=harness();h.render();
  assert.equal(h.el.exportName.textContent,'ensaio_125-0pct.wav');
  assert.equal(h.el.exportFormat.textContent,'WAV, 24 bits PCM, 48 kHz, 1 canal');
  assert.equal(h.el.exportProcessing.textContent,'Pico normalizado a -1.0 dBFS');
  h.values['export.bits']='32f';h.values['export.normalize']=false;h.state.meta.channels=2;h.render();
  assert.equal(h.el.exportFormat.textContent,'WAV, 32 bits float, 48 kHz, 2 canais');
  assert.equal(h.el.exportProcessing.textContent,'');
  assert.equal(h.el.exportProcessing.hidden,true);
});

test('M4A sai com a própria extensão e volta a WAV no navegador que não codifica', async()=>{
  const h=harness();h.values['export.format']='m4a';h.values['export.sampleRate']='96000';h.state.meta.channels=6;h.render();
  assert.equal(h.el.exportName.textContent,'ensaio_125-0pct.m4a');
  assert.equal(h.el.exportFormat.textContent,'M4A, AAC a 192 kbps, 48 kHz, 2 canais');
  assert.equal(h.el.exportLabel.textContent,'Exportar M4A');
  const pending=h.click();h.finish();await pending;
  assert.deepEqual(h.calls.downloads,['ensaio_125-0pct.m4a']);
  assert.equal(h.calls.encodes[0].m4a,true);assert.equal(h.calls.encodes[0].sr,48000);
  h.state.canM4a=false;h.render();
  assert.equal(h.el.exportName.textContent,'ensaio_125-0pct.wav');
});

test('Alterações durante renderização não mudam a saída confirmada nem permitem exportação duplicada', async()=>{
  const h=harness();const pending=h.click();
  assert.equal(h.el.btnExport.disabled,true);
  assert.equal(h.el.btnExport.attributes.get('aria-busy'),'true');
  h.state.rate=200;h.state.meta.title='outra';h.values['export.bits']='32f';h.values['export.normalize']=false;h.values['export.ceiling']=-3;h.values['export.sampleRate']='96000';h.render();
  assert.equal(h.el.exportName.textContent,'ensaio_125-0pct.wav');
  await h.click();assert.equal(h.calls.plans.length,1);
  h.finish();await pending;
  assert.deepEqual(h.calls.downloads,['ensaio_125-0pct.wav']);
  assert.equal(h.calls.encodes[0].depth,'24');
  assert.equal(h.calls.encodes[0].opts.normalize,true);
  assert.equal(h.calls.encodes[0].opts.ceiling,-1);
  assert.equal(h.calls.plans[0].sr,48000);
  assert.deepEqual({...h.calls.plans[0].plan},{from:0,step:1.25*44100/48000,body:384000,frames:384000,channels:1});
  assert.equal(h.el.btnExport.disabled,false);
  assert.equal(h.el.btnExport.attributes.has('aria-busy'),false);
  assert.equal(h.el.exportName.textContent,'outra_200-0pct.wav');
  assert.ok(h.el.exportFormat.textContent.includes('32 bits float, 96 kHz'));
});

test('Trecho marcado exporta só o trecho, com nome e resumo próprios', async()=>{
  const h=harness();h.state.region={start:2,end:7};h.render();
  assert.equal(h.el.exportLabel.textContent,'Exportar trecho');
  assert.equal(h.el.exportName.textContent,'ensaio trecho_125-0pct.wav');
  assert.equal(h.el.exportProcessing.textContent,'Trecho de 0:02.00 a 0:07.00, com 0:05.00. Pico normalizado a -1.0 dBFS');
  const pending=h.click();h.finish();await pending;
  assert.equal(h.calls.plans[0].plan.from,88200);
  assert.equal(h.calls.plans[0].plan.frames,192000);
});

test('Reverb sai em estéreo, com espaço para o eco terminar e sem estourar', async()=>{
  const h=harness();h.state.reverb=40;h.values['export.normalize']=false;h.render();
  assert.match(h.el.exportFormat.textContent,/2 canais$/);
  assert.equal(h.el.exportProcessing.textContent,'Reverb a 40%');
  const pending=h.click();h.finish();await pending;
  assert.equal(h.calls.plans[0].values.reverb,40);
  assert.equal(h.calls.plans[0].plan.channels,2);
  assert.equal(h.calls.encodes[0].opts.protect,true);
});

test('Graves e 8D entram no resumo e no arquivo', async()=>{
  const h=harness();h.state.bass=30;h.state.spin=75;h.values['export.normalize']=false;h.render();
  assert.match(h.el.exportFormat.textContent,/2 canais$/);
  assert.match(h.el.exportProcessing.textContent,/Graves a 30%/);
  assert.match(h.el.exportProcessing.textContent,/8D a 75%/);
  const pending=h.click();h.finish();await pending;
  assert.deepEqual({...h.calls.plans[0].values},{reverb:0,bass:30,spin:75});
  assert.equal(h.calls.encodes[0].opts.protect,true);
});

const wavGen=(()=>{
  const from=app.indexOf('  function* wavGen('),to=app.indexOf('  /* O Worker roda o texto',from);
  assert.ok(from>=0&&to>from,'Codificador WAV ausente');
  return vm.runInNewContext(`(${app.slice(from,to).trim()})`,{});
})();
const wav=(chans,depth,opts)=>{const g=wavGen(chans.map(a=>Float32Array.from(a)),48000,depth,opts);let r=g.next();while(!r.done)r=g.next();return new DataView(r.value);};

test('Proteção contra estouro só abaixa o volume, nunca aumenta',()=>{
  const first=(level,opts)=>wav([[level,-level]],'16',opts).getInt16(44,true);
  assert.equal(first(2,{protect:true}),32767);
  assert.equal(wav([[2,1]],'16',{protect:true}).getInt16(46,true),16384);
  assert.equal(first(0.25,{protect:true}),8192);
  assert.equal(first(0.25,{normalize:true,ceiling:0}),32767);
});

test('32 bits float guarda picos acima do máximo',()=>{
  assert.equal(Math.fround(1.6),wav([[1.6]],'32f',{}).getFloat32(44,true));
  assert.equal(Math.fround(1.6),wav([[1.6]],'32f',{protect:true}).getFloat32(44,true));
});

test('16 bits arredonda e devolve amostras de 16 bits idênticas',()=>{
  const source=[0,1,-1,1234,-4321,32767,-32768];
  const out=wav([source.map(n=>n/32768)],'16',{});
  assert.deepEqual(source.map((_,i)=>out.getInt16(44+i*2,true)),source);
  assert.equal(wav([[0.9/32768]],'16',{}).getInt16(44,true),1);
});

test('24 bits mono com total ímpar ganha o byte de alinhamento do RIFF',()=>{
  const out=wav([[0.1,0.2,0.3]],'24',{});
  assert.equal(out.byteLength,44+9+1);
  assert.equal(out.getUint32(4,true),out.byteLength-8);
  assert.equal(out.getUint32(40,true),9);
});
