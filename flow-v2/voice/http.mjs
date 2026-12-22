import {randomUUID} from 'node:crypto'
import {readFile} from 'node:fs/promises'
import {availability} from './models.mjs'
import {SpeechWorker} from './worker-client.mjs'
import {speechDevices} from './devices.mjs'

const finalAsr=new SpeechWorker(),asr=new SpeechWorker(),tts=new SpeechWorker()
const sessions=new Map()
const clientFiles=new Map([
  ['/voice/voice-client.mjs','voice-client.mjs'],
  ['/voice/pcm-worklet.js','pcm-worklet.js'],
  ['/voice/test.mjs','test.mjs']
])
const json=(res,code,obj)=>{
  if(res.destroyed||res.writableEnded)return
  res.writeHead(code,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'})
  res.end(JSON.stringify(obj))
}
async function body(req,limit){
  const chunks=[]
  let n=0
  for await(const chunk of req){
    n+=chunk.length
    if(n>limit)throw Error('音频或文字请求超出允许长度')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}
function parse(bytes){
  const obj=JSON.parse(bytes.toString('utf8')||'{}')
  if(!obj||Array.isArray(obj)||typeof obj!=='object')throw Error('无效语音参数')
  return obj
}
function makeAbort(res){
  const controller=new AbortController()
  res.once('close',()=>{if(!res.writableEnded)controller.abort()})
  return controller
}

/**
 * Same-origin adapter for the existing local HTTP server.
 * Returns false synchronously for unrelated application endpoints.
 */
export function handleVoice(req,res){
  if(!req.url?.startsWith('/voice/'))return false
  return route(req,res).then(()=>true).catch(error=>{
    json(res,503,{message:String(error?.message??error)})
    return true
  })
}
export function closeVoice(){
  sessions.clear()
  finalAsr.close()
  asr.close()
  tts.close()
}

async function route(req,res){
  const host=req.headers.host
  if(!host||!/^127\.0\.0\.1:\d+$/.test(host))return json(res,403,{message:'仅支持本机工作台'})
  const origin='http://'+host
  if(req.headers.origin&&req.headers.origin!==origin)return json(res,403,{message:'仅接受同源语音请求'})
  const path=new URL(req.url,origin).pathname
  if(req.method==='GET'){
    if(path==='/voice/status')return json(res,200,{...availability(),inferenceDevices:await speechDevices()})
    if(path==='/voice/sample.wav'){
      const wav=await readFile(new URL('./sample.wav',import.meta.url))
      res.writeHead(200,{'Content-Type':'audio/wav'});return res.end(wav)
    }
    if(path==='/voice/test'){
      const page=await readFile(new URL('./test.html',import.meta.url))
      res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'})
      return res.end(page)
    }
    if(clientFiles.has(path)){
      const src=await readFile(new URL('./'+clientFiles.get(path),import.meta.url))
      res.writeHead(200,{'Content-Type':'text/javascript; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'})
      return res.end(src)
    }
    return json(res,404,{message:'语音路径不存在'})
  }
  if(req.method!=='POST'||req.headers.origin!==origin)return json(res,403,{message:'语音写入需要同源请求'})
  if(path==='/voice/transcribe'){
    const id=new URL(req.url,origin).searchParams.get('id')
    if(!sessions.has(id)||!availability().asr||availability().finalAsr!=='qwen3')return json(res,409,{message:'Qwen3-ASR 会话不可用'})
    const pcm=await body(req,3200000)
    if(!pcm.length||pcm.length%2)return json(res,400,{message:'需要 16 kHz 单声道 PCM16'})
    const result=await finalAsr.call('qwen',{pcm},{signal:makeAbort(res).signal,timeout:90000})
    return json(res,200,result)
  }
  if(path==='/voice/session'){
    await body(req,1024)
    if(!availability().asr)return json(res,503,{message:'本地语音识别模型未安装'})
    if(sessions.size>=4)return json(res,429,{message:'本地语音会话数量已达上限'})
    const session=randomUUID()
    sessions.set(session,{busy:true,last:Date.now()})
    const controller=makeAbort(res)
    try{
      const finalModel=availability().finalAsr
      if(finalModel==='qwen3')void finalAsr.call('qwen',{},{timeout:90000}).catch(()=>{})
      const ready=await asr.call('start',{session},{signal:controller.signal,timeout:20000})
      sessions.set(session,{busy:false,last:Date.now()})
      return json(res,200,{session,finalModel,sampleRate:16000,rssBytes:ready.rssBytes})
    }catch(error){
      sessions.delete(session)
      void asr.call('stop',{session}).catch(()=>{})
      throw error
    }
  }
  if(path==='/voice/chunk'||path==='/voice/stop'){
    const session=new URL(req.url,origin).searchParams.get('id')
    const tx=sessions.get(session)
    if(!tx)return json(res,404,{message:'语音会话已结束'})
    if(path==='/voice/stop'){
      await body(req,1024)
      sessions.delete(session)
      await asr.call('stop',{session})
      return json(res,200,{ok:true})
    }
    if(tx.busy)return json(res,409,{message:'上一段音频尚未处理'})
    if(req.headers['content-type']!=='application/octet-stream')return json(res,415,{message:'需要 PCM16 音频'})
    tx.last=Date.now()
    tx.busy=true
    try{
      const pcm=await body(req,12800)
      const result=await asr.call('chunk',{session,pcm})
      return json(res,200,result)
    }finally{tx.busy=false}
  }
  if(path==='/voice/warm'){
    const {voice}=parse(await body(req,1024))
    if(!availability().tts)return json(res,503,{message:'本地语音合成模型未安装'})
    const controller=makeAbort(res)
    await tts.call('warm',{voice},{signal:controller.signal,timeout:30000})
    return json(res,200,{ok:true})
  }
  if(path==='/voice/tts'){
    if(!availability().tts)return json(res,503,{message:'本地语音合成模型未安装'})
    const {text,voice,speed=0.98,device='auto'}=parse(await body(req,4096))
    if(typeof text!=='string'||!text.trim()||text.length>160)return json(res,400,{message:'请提供 1 至 160 字的语音片段'})
    if(voice!==undefined&&typeof voice!=='string')return json(res,400,{message:'音色参数无效'})
    if(typeof speed!=='number'||!Number.isFinite(speed)||speed<0.75||speed>1.25)return json(res,400,{message:'语速应在 0.75 到 1.25 之间'})
    if(!['auto','cpu','gpu'].includes(device))return json(res,400,{message:'推理设备参数无效'})
    if(device==='gpu')return json(res,503,{message:'当前 Sherpa-ONNX Windows 运行库仅支持 CPU；GPU 推理后端尚未安装。'})
    const controller=makeAbort(res)
    const result=await tts.call('tts',{text:text.trim(),voice,speed},{signal:controller.signal,timeout:60000})
    if(result.cancelled||res.destroyed)return
    res.writeHead(200,{
      'Content-Type':'audio/wav','Content-Length':result.wav.length,
      'Cache-Control':'no-store','X-Voice-Synthesis-Ms':String(Math.round(result.elapsedMs)),
      'X-Voice-Model':result.model,'X-Voice-Speaker':String(result.speakerId??0),'X-Voice-Device':'CPU','X-Voice-RSS-Bytes':String(result.rssBytes??0)
    })
    return res.end(result.wav)
  }
  return json(res,404,{message:'语音操作不存在'})
}

setInterval(()=>{
  const cutoff=Date.now()-80_000
  for(const [session,tx] of sessions){
    if(tx.last>=cutoff||tx.busy)continue
    sessions.delete(session)
    void asr.call('stop',{session}).catch(()=>{})
  }
},30000).unref()
