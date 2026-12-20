import {createServer} from 'node:http'
import {fileURLToPath} from 'node:url'
import {readFile,mkdir} from 'node:fs/promises'
import {getModelConfig,saveModelConfig,modelFetch,modelHealth,generateConfigured} from './model-config.mjs'
import {codexHealth,generateCodex} from './codex-backend.mjs'
import {inspectProject,executeProject} from './project-agent.mjs'
import {work} from '../agent/workflow.mjs'
import {generateFirmware} from '../firmware/generate.mjs'
import {runHeadlight} from './headlight-run.mjs'
import {workspace,selectRoot} from './workspace.mjs'
import {randomUUID} from 'node:crypto'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
const pools=new Map([['default',workspace()]])
async function browse(){
  if(process.platform!=='win32')throw Error('请直接输入文件夹路径。')
  const command=`Add-Type -AssemblyName System.Windows.Forms
    $d=New-Object System.Windows.Forms.FolderBrowserDialog
    $d.Description='DomainPilot workspace'
    $d.ShowNewFolderButton=$true
    if($d.ShowDialog() -eq 'OK'){[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($d.SelectedPath))}
    $d.Dispose()`
  const r=await promisify(execFile)('powershell.exe',['-NoProfile','-STA','-Command',command],{windowsHide:true})
  return Buffer.from(r.stdout.trim(),'base64').toString('utf8')
}

// The original demo service remains unchanged. This server selects the configured adapter.
const files = new Map([['/', './index.html'], ['/verify.mjs','../agent/verify.mjs']])
for(const name of ['index.html','style.css','app.mjs','graph.mjs','commands.mjs','engine.mjs','artifacts.mjs','sessions.mjs'])
  files.set('/'+name,'./'+name)
for(const name of ['diagnosis/trace','diagnosis/tree','diagnosis/inquiry','lighting/controller','catalog/catalog',
  'architecture/map','agent/verify','headlight/controller','headlight/reference'])
  files.set('/'+name+'.mjs','../'+name+'.mjs')

async function health(config){
  return config.backend==='codex'?codexHealth(config):modelHealth()
}
async function modelRuntime(){
  const config=await getModelConfig()
  const signature=JSON.stringify(config)
  async function verifyConfig(){
    if(JSON.stringify(await getModelConfig())!==signature)throw Error('模型配置在任务执行中发生变化，请重新运行。')
  }
  async function generate(messages,limit,signal,write=()=>{}){
    await verifyConfig()
    return config.backend==='codex'?generateCodex(config,messages,limit,signal,write):generateConfigured(messages,limit,signal,write)
  }
  async function request(url,options){
    await verifyConfig()
    if(config.backend==='openai')return modelFetch(url,options)
    const body=JSON.parse(options.body)
    const answer=await generate(body.messages,body.max_tokens||1500,options.signal)
    const payload=JSON.stringify({choices:[{delta:{content:answer},finish_reason:'stop'}]})
    return new Response('data: '+payload+'\n\ndata: [DONE]\n\n',{status:200,headers:{'Content-Type':'text/event-stream'}})
  }
  return {config,generate,request}
}

async function dispatch(path,input,emit,signal){
  const runtime=await modelRuntime()
  const send=event=>emit(event.model&&!event.offline?{...event,model:runtime.config.backend==='codex'?'Codex CLI':runtime.config.model}:event)
  if(path==='/chat'){
    await runtime.generate([
      {role:'system',content:'你是工程协作助理，以中文回答用户的一般问题和工程问题。上下文仅为参考数据。区分实测、推测和示例。需要实际工具操作时说明对应计划；当前对话请求只能解释，不得声称已完成未执行的操作。'+(input.spoken===true?'这是语音对话。先用一句简短的口语直接回答，默认一到三句话，除非用户要求展开。避免表格和 Markdown。':'')},
      {role:'user',content:JSON.stringify({context:input.context,text:input.text})}
    ],1600,signal,token=>emit({type:'token',token}))
    return emit({type:'done'})
  }
  input.compile=false
  input.can=false
  if(path==='/headlight/run')return runHeadlight(input,send,signal,runtime.request)
  const start=Date.now()
  let done
  await work(input,event=>{
    if(event.type==='done')done=event
    else send(event)
  },signal,runtime.request)
  if(!done||signal.aborted)return
  const report=event=>emit({...event,ms:Date.now()-start})
  report({type:'building',message:'生成 C99 源码'})
  let artifact
  try{artifact={status:'source',files:generateFirmware(done.source,done.delay)}}
  catch(error){artifact={status:'failed',message:error.message}}
  report({type:'firmware',artifact})
  report(done)
}

export function createFlowServer(){
  const active=new Map()
  function acquire(kind,versions){
    const partner=kind==='editor-start'?'review':kind==='review'?'editor-start':null
    if(active.size&&!(active.size===1&&partner&&active.get(partner)===versions))return false
    active.set(kind,versions)
    return true
  }
  return createServer(async(req,res)=>{
    const host='127.0.0.1:'+req.socket.localPort
    const origin='http://'+host
    const {headers,method,url}=req
    const send=(status,body,mime='text/plain')=>{
      res.writeHead(status,{'Content-Type':mime+'; charset=utf-8'})
      res.end(body)
    }
    res.setHeader('Cache-Control','no-store')
    res.setHeader('X-Content-Type-Options','nosniff')
    res.setHeader('Content-Security-Policy',"default-src 'self'; style-src 'self' 'unsafe-inline'; media-src 'self' blob:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'")
    if(headers.host!==host||!['none','same-origin',undefined].includes(headers['sec-fetch-site'])||
      (headers.origin!==undefined&&headers.origin!==origin))return send(403,'仅允许本机同源请求')
    const path=url.split('?')[0]
    if(path.startsWith('/voice/')){
      try{
        const {handleVoice}=await import('./voice/http.mjs')
        if(await handleVoice(req,res))return
      }catch(e){
        if(!res.headersSent)return send(503,JSON.stringify({message:'本地语音服务尚未就绪。'+e.message}),'application/json')
        res.end();return
      }
      return send(404,'语音入口不存在')
    }
    const json=(status,data)=>send(status,JSON.stringify(data),'application/json')
    const versions=pools.get(headers['x-flow-workspace']||'default')
    if(!versions)return json(409,{message:'工作区连接已过期，请重新选择工作区。'})
    if(method==='GET'&&path==='/workspace')return json(200,{base:versions.base})
    const failure=e=>json(e.code==='ENOENT'?404:400,{message:e.code?'版本文件访问失败':e.message})
    if(method==='GET'&&(path==='/history'||path.startsWith('/snapshot/'))){
      try{return json(200,path==='/history'?await versions.history():await versions.get(path.slice(10)))}
      catch(e){return failure(e)}
    }
    if(method==='GET'&&path==='/model/config'){
      try{return json(200,await getModelConfig())}catch(e){return failure(e)}
    }
    if(method==='GET'&&path==='/project/demo')return json(200,{path:fileURLToPath(new URL('./demo-project/',import.meta.url))})
    if(method==='GET'&&path==='/health'){
      try{
        const config=await getModelConfig()
        const configured=config.backend==='codex'||config.baseURL!=='http://127.0.0.1:1234/v1'||config.model!=='gemma-4-12b-it-qat'
        return json(200,{ok:true,model:config.backend==='codex'?'Codex CLI':config.model,backend:config.backend,configured,reachable:await health(config)})
      }catch(e){return json(200,{ok:true,model:'未配置',reachable:false,message:e.message})}
    }
    if(method==='GET'&&files.has(path)){
      const file=files.get(path)
      try{
        const data=await readFile(new URL(file,import.meta.url))
        return send(200,data,file.endsWith('.html')?'text/html':file.endsWith('.css')?'text/css':'text/javascript')
      }catch{return send(404,'文件不可用')}
    }
    const storage=['/snapshot','/compile','/editor/start','/editor/draft','/editor/stage','/editor/finish','/open','/diagnosis/open','/workspace','/browse','/model/config','/model/test','/project/inspect','/project/open'].includes(path)
    if(method!=='POST'||!(storage||['/chat','/run','/headlight/run','/diagnose/debug','/project/run'].includes(path)))return send(404,'没有此入口')
    if(headers.origin!==origin||headers['content-type']?.split(';')[0].trim()!=='application/json')
      return send(403,'请使用同源 JSON 请求')
    let input
    try{
      const chunks=[]
      let size=0
      for await(const chunk of req){
        size+=chunk.length
        if(size>(path==='/diagnose/debug'?1048576:storage?524288:65536))return json(413,{message:'请求过长'})
        chunks.push(chunk)
      }
      input=JSON.parse(Buffer.concat(chunks).toString())
      if(!input||typeof input!=='object'||Array.isArray(input))return json(400,{message:'请求无效'})
      if(storage){
        if(path==='/open')return json(200,await versions.open(input).catch(e=>({opened:false,message:e.message})))
        if(path==='/diagnosis/open')return json(200,await versions.openDiagnosis(input).catch(e=>({opened:false,message:e.message})))
        if(path==='/editor/draft'){
          try{return json(200,await versions.draft(input))}catch(e){return failure(e)}
        }
        if(path==='/browse')return json(200,{path:await browse()})
        if(path==='/workspace'){
          try{
            if(input.reset)return json(200,{key:'default',base:pools.get('default').base})
            const base=await selectRoot(input.path)
            for(const [key,v] of pools)if(v.base===base)return json(200,{key,base})
            const key=randomUUID()
            pools.set(key,workspace(false,base))
            return json(200,{key,base})
          }catch(e){return json(400,{message:e.code?'无法使用此文件夹，请检查路径与写入权限。':e.message})}
        }
        const kind=path==='/editor/start'&&input.staged===true?'editor-start':'exclusive'
        if(!acquire(kind,versions))return json(409,{message:'请等待当前任务完成'})
        const ctl=new AbortController()
        res.once('close',()=>{if(!res.writableFinished)ctl.abort()})
        try{
          if(path==='/model/config'){
            const config=await saveModelConfig(input)
            return json(200,{...config,reachable:await health(config)})
          }
          if(path==='/model/test'){
            const runtime=await modelRuntime()
            const answer=await runtime.generate([{role:'user',content:'只回复 OK，确认一次连接测试。'}],40,ctl.signal)
            return json(200,{ok:true,answer:answer.slice(0,160),backend:runtime.config.backend})
          }
          if(path==='/project/inspect')return json(200,await inspectProject(input.path))
          if(path==='/project/open')return json(200,await versions.openProjectArtifact(input))
          if(path==='/editor/start')return json(200,await versions.begin(input,ctl.signal))
          if(path==='/editor/stage')return json(200,await versions.stage(input))
          if(path==='/editor/finish')return json(200,await versions.finish(input.id,input.keepOpen===true))
          return json(200,path==='/snapshot'?await versions.save(input):await versions.compile(input.id,ctl.signal))
        }
        catch(e){return failure(e)}
        finally{active.delete(kind)}
      }
      input.text=typeof input.text==='string'?input.text.trim():''
      if(!['/diagnose/debug','/project/run','/headlight/run'].includes(path)&&!(path==='/run'&&input.ticket)&&
         (!input.text||input.text.length>(path==='/chat'?4000:1200)))return send(400,'请检查输入长度')
    }catch{return json(400,{message:'请求无效'})}
    const kind=input.review===true&&(path==='/headlight/run'||path==='/run'&&!input.ticket)?'review':'exclusive'
    if(!acquire(kind,versions))return send(409,'请等待当前任务完成')
    const ctl=new AbortController()
    res.once('close',()=>ctl.abort())
    res.writeHead(200,{'Content-Type':'application/x-ndjson; charset=utf-8'})
    res.flushHeaders()
    const emit=event=>res.write(JSON.stringify(event)+'\n')
    try{
      if(path==='/diagnose/debug')await versions.investigateCode(input,emit,ctl.signal)
      else if(path==='/project/run'){
        const runtime=await modelRuntime()
        await mkdir(versions.base,{recursive:true})
        await executeProject({...input,workspaceBase:versions.base},{generate:runtime.generate,emit,signal:ctl.signal})
      }else await dispatch(path,input,emit,ctl.signal)
    }
    catch(error){
      if(!ctl.signal.aborted)emit({type:'error',message:error.message==='fetch failed'?'无法连接本机模型服务。':error.message})
    }finally{active.delete(kind);res.end()}
  })
}
if(import.meta.main)createFlowServer().listen(8791,'127.0.0.1',()=>console.log('http://127.0.0.1:8791/'))
