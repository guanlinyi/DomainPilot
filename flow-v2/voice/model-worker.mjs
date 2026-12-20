import sherpa from 'sherpa-onnx-node'
import { availability, selectedRecognizerConfig, sampleRate, vadConfig, ttsConfig, meloTtsConfig, fastTtsConfig } from './models.mjs'

import {join} from 'node:path'
import {qwenDir} from './models.mjs'
let finalEngine
async function transcribe(pcm){
  const path=f=>join(qwenDir,f)
  if(!finalEngine)finalEngine=sherpa.OfflineRecognizer.createAsync({
    featConfig:{sampleRate,featureDim:80},
    modelConfig:{numThreads:4,provider:'cpu',debug:false,qwen3Asr:{
      convFrontend:path('conv_frontend.onnx'),encoder:path('encoder.int8.onnx'),
      decoder:path('decoder.int8.onnx'),tokenizer:path('tokenizer'),maxTotalLen:1024,maxNewTokens:128
    }},decodingMethod:'greedy_search'
  }).catch(err=>{finalEngine=null;throw err})
  const engine=await finalEngine
  if(!pcm)return {ready:true}
  const stream=engine.createStream()
  const samples=new Float32Array(pcm.length/2)
  for(let i=0;i<samples.length;i++)samples[i]=pcm.readInt16LE(i*2)/32768
  stream.acceptWaveform({sampleRate,samples})
  const result=await engine.decodeAsync(stream)
  return {text:String(result.text??'').trim(),model:'Qwen3-ASR',device:'cpu'}
}
let recognizer
const sessions=new Map()
const ttsPromises=new Map()
let synthesis
const send=(id,result)=>process.send?.({id,result})
const fail=(id,error)=>process.send?.({id,error:String(error?.message??error)})
const maxSessions=4

function recognizerInstance(){
  if(!availability().asr)throw Error('本地 ASR 模型或运行库未安装')
  return recognizer??=new sherpa.OnlineRecognizer(selectedRecognizerConfig())
}

function newSession(id){
  if(sessions.has(id))throw Error('语音会话已存在')
  if(sessions.size>=maxSessions)throw Error('本地语音会话数量已达上限')
  const asr=recognizerInstance()
  const vad=new sherpa.Vad(vadConfig,30)
  sessions.set(id,{asr,vad,stream:null,preRoll:[],remainder:new Float32Array(),turn:0,last:Date.now(),partial:''})
  return {ok:true,rssBytes:process.memoryUsage.rss()}
}

function feed(st,samples){
  st.stream.acceptWaveform({samples,sampleRate})
  let n=0
  while(st.asr.isReady(st.stream)&&n++<512)st.asr.decode(st.stream)
}
function finalize(st){
  if(!st.stream)return null
  feed(st,new Float32Array(Math.round(sampleRate*0.4)))
  st.stream.inputFinished()
  let n=0
  while(st.asr.isReady(st.stream)&&n++<512)st.asr.decode(st.stream)
  const text=String(st.asr.getResult(st.stream).text??'').trim()
  st.stream=null
  st.partial=''
  return text?{text,turn:st.turn}:null
}

function recognize(id,pcm){
  const st=sessions.get(id)
  if(!st)throw Error('语音会话已结束，请重新开启麦克风')
  st.last=Date.now()
  if(!Buffer.isBuffer(pcm)||pcm.length%2||pcm.length>12800)throw Error('无效的 PCM16 音频帧')
  const started=performance.now()
  const samples=new Float32Array(st.remainder.length+pcm.length/2)
  samples.set(st.remainder)
  for(let i=0;i<pcm.length/2;i++)samples[st.remainder.length+i]=pcm.readInt16LE(i*2)/32768
  let offset=0,speechStart=false,speechEnd=false
  const finals=[]
  while(offset+512<=samples.length){
    const block=samples.slice(offset,offset+512)
    offset+=512
    st.vad.acceptWaveform(block)
    const voiced=st.vad.isDetected()
    if(!st.stream){
      st.preRoll.push(block)
      if(st.preRoll.length>14)st.preRoll.shift()
      if(voiced){
        st.turn+=1
        st.stream=st.asr.createStream()
        st.partial=''
        speechStart=true
        for(const prior of st.preRoll)feed(st,prior)
        st.preRoll=[]
      }
    }else feed(st,block)
    let ended=false
    while(!st.vad.isEmpty()){
      st.vad.pop()
      ended=true
    }
    if(st.stream&&(ended||!voiced)){
      const result=finalize(st)
      if(result)finals.push(result)
      speechEnd=true
      st.preRoll=[]
    }
  }
  st.remainder=samples.slice(offset)
  if(st.stream)st.partial=String(st.asr.getResult(st.stream).text??'').trim()
  return {partial:st.partial,turn:st.turn,finals,speechStart,speechEnd,speaking:!!st.stream,elapsedMs:performance.now()-started,rssBytes:process.memoryUsage.rss()}
}

function wav(samples,sr){
  const size=samples.length*2,buf=Buffer.alloc(44+size)
  buf.write('RIFF',0);buf.writeUInt32LE(36+size,4);buf.write('WAVEfmt ',8)
  buf.writeUInt32LE(16,16);buf.writeUInt16LE(1,20);buf.writeUInt16LE(1,22)
  buf.writeUInt32LE(sr,24);buf.writeUInt32LE(sr*2,28);buf.writeUInt16LE(2,32);buf.writeUInt16LE(16,34)
  buf.write('data',36);buf.writeUInt32LE(size,40)
  for(let i=0;i<samples.length;i++)buf.writeInt16LE(Math.round(Math.min(1,Math.max(-1,samples[i]))*32767),44+i*2)
  return buf
}

function getTts(kind){
  if(!availability().tts)throw Error('本地 TTS 模型或运行库未安装')
  if(!ttsPromises.has(kind)){
    const config=kind==='fast'?fastTtsConfig:kind==='melo'?meloTtsConfig:ttsConfig
    ttsPromises.set(kind,sherpa.OfflineTts.createAsync(config).catch(error=>{
      ttsPromises.delete(kind)
      throw error
    }))
  }
  return ttsPromises.get(kind)
}

function chooseTts(text,voice){
  const ready=availability()
  const selected=ready.ttsVoices.some(item=>item.id===voice)?voice:ready.defaultVoice
  if(selected==='melo')return {kind:'melo',sid:0,text}
  if(selected.startsWith('kokoro:'))return {kind:'kokoro',sid:Number(selected.split(':')[1]),text}
  // Render familiar engineering abbreviations as their spoken Chinese
  // equivalents for the small Chinese-only model. Preserve other Latin
  // content by selecting the bilingual model.
  const spoken=text.replace(/\bVS\s*Code\b/gi,'代码编辑器')
    .replace(/\bCAN\b/gi,'坎总线').replace(/\bECU\b/gi,'电子控制单元')
    .replace(/\bBCM\b/gi,'车身控制模块').replace(/\bAPI\b/gi,'接口')
    .replace(/\bAI\b/gi,'人工智能').replace(/\bCPU\b/gi,'处理器')
    .replace(/\bGPU\b/gi,'显卡').replace(/\bJSON\b/gi,'杰森')
    .replace(/\bPython\b/gi,'派森')
  if(ready.ttsFast&&(!/[a-z]/i.test(spoken)||!ready.ttsQuality))return {kind:'fast',sid:10,text:spoken}
  return {kind:'kokoro',sid:33,text}
}

async function synthesize(id,text,voice,speed=0.98){
  if(synthesis?.cancelled)await synthesis.done
  if(synthesis)throw Error('语音合成正在处理上一段')
  let release
  const job={id,cancelled:false,done:new Promise(resolve=>{release=resolve})}
  synthesis=job
  try{
    const choice=chooseTts(text,voice)
    const tts=await getTts(choice.kind)
    if(job.cancelled)return {cancelled:true}
    const started=performance.now()
    const audio=await tts.generateAsync({text:choice.text,sid:choice.sid,speed,onProgress:()=>!job.cancelled})
    if(job.cancelled)return {cancelled:true}
    return {wav:wav(audio.samples,audio.sampleRate),sampleRate:audio.sampleRate,model:choice.kind,speakerId:choice.sid,elapsedMs:performance.now()-started,durationMs:audio.samples.length/audio.sampleRate*1000,rssBytes:process.memoryUsage.rss()}
  }finally{synthesis=null;release()}
}

setInterval(()=>{
  const threshold=Date.now()-90_000
  for(const [id,st] of sessions)if(st.last<threshold)sessions.delete(id)
},30000).unref()

process.on('message',async({id,op,args})=>{
  try{
    if(op==='cancel'){if(synthesis?.id===args.id)synthesis.cancelled=true;return}
    if(op==='qwen')return send(id,await transcribe(args.pcm))
    if(op==='start')return send(id,newSession(args.session))
    if(op==='chunk')return send(id,recognize(args.session,args.pcm))
    if(op==='stop'){sessions.delete(args.session);return send(id,{ok:true})}
    if(op==='tts')return send(id,await synthesize(id,args.text,args.voice,args.speed))
    if(op==='warm'){await getTts(chooseTts('你好。',args.voice).kind);return send(id,{ok:true})}
    throw Error('未知语音操作')
  }catch(e){fail(id,e)}
})
process.once('disconnect',()=>process.exit(0))
