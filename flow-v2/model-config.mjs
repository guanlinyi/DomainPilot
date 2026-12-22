import {lstat,open,realpath} from 'node:fs/promises'
import {dirname,join,relative,resolve,isAbsolute,win32} from 'node:path'
import {fileURLToPath} from 'node:url'
import {isIP} from 'node:net'

const directory=dirname(fileURLToPath(import.meta.url))
export const modelConfigFile=join(directory,'.model-config.local.jsonl')
const localGemma={baseURL:'http://127.0.0.1:1234/v1',model:'gemma-4-12b-it-qat',apiKeyEnv:'DP_GEMMA_KEY'}
const emptyCompany={baseURL:'',model:'',apiKeyEnv:'DP_AGENT_KEY'}
const defaults={backend:'openai',modelSource:'local',profiles:{local:localGemma,company:emptyCompany},
  codexExecutable:'codex',codexHome:''}
const maxConfigBytes=1048576

function baseURL(value){
  const error=()=>Error('模型地址须为明确的 HTTP 或 HTTPS URL，不能带凭据、查询参数或片段。')
  if(typeof value!=='string'||value.length>2048)throw error()
  const raw=value.trim()
  if(!/^https?:\/\//i.test(raw)||/[?#\\\s\x00-\x1f]/.test(raw))throw error()
  let url
  try{url=new URL(raw)}catch{throw error()}
  const host=url.hostname.replace(/^\[|\]$/g,'')
  const authority=raw.match(/^https?:\/\/([^/]+)/i)?.[1]
  if(!authority||authority.includes('@')||url.username||url.password||!host||(!isIP(host)&&
    !/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.?$/i.test(host)))throw error()
  // Use canonical path segments so the only appended paths are the two API methods.
  const rawPath=raw.replace(/^https?:\/\/[^/]+/i,'').replace(/\/+$/,'')
  if(rawPath.split('/').slice(1).some(p=>!p||p==='.'||p==='..'||!/^[-a-z0-9._~]+$/i.test(p)))
    throw Error('模型地址的 API 路径无效。')
  const path=url.pathname.replace(/\/+$/,'').replace(/\/(?:chat\/completions|responses)$/,'')
  if(path.endsWith('/models'))throw Error('请配置 API 基础地址，而非 models 查询地址。')
  return url.origin+path
}

function legacySource(value,model){
  const {hostname}=new URL(baseURL(value))
  const loopback=hostname==='localhost'||hostname.startsWith('127.')||hostname==='[::1]'
  return loopback&&/(?:^|[/_:.-])gemma(?:$|[-._\d])/i.test(model)?'local':'company'
}
function modelProfile(input,allowEmpty=false){
  const {baseURL:address,model,apiKeyEnv}=input
  if(typeof apiKeyEnv!=='string'||!/^[a-z_][a-z0-9_]{0,63}$/i.test(apiKeyEnv))throw Error('密钥环境变量名称无效。')
  if(allowEmpty&&address===''&&model==='')return {baseURL:'',model:'',apiKeyEnv}
  if(typeof model!=='string'||!/^[-a-z0-9][a-z0-9._:/-]{0,159}$/i.test(model.trim()))throw Error('模型标识格式无效。')
  return {baseURL:baseURL(address),model:model.trim(),apiKeyEnv}
}

function configuration(input){
  if(!input||typeof input!=='object'||Array.isArray(input))throw Error('模型配置格式无效。')
  const config={...defaults,...input}
  if(!['openai','codex'].includes(config.backend))throw Error('模型后端须为 OpenAI 或 Codex。')
  let modelSource=input.modelSource
  let profiles
  if(input.profiles){
    profiles={local:modelProfile(input.profiles.local),company:modelProfile(input.profiles.company,true)}
  }else{
    const legacy=modelProfile({...localGemma,apiKeyEnv:'DP_AGENT_KEY',...input})
    const source=legacySource(legacy.baseURL,legacy.model)
    profiles={...defaults.profiles,[source]:legacy}
    modelSource??=config.backend==='codex'?'company':source
  }
  if(!['local','company'].includes(modelSource))throw Error('请选择本地 Gemma 或公司 API。')
  if(typeof config.codexExecutable!=='string'||config.codexExecutable.length>1024||
    (config.codexExecutable!=='codex'&&(!/^(?:[a-z]:[\\/]|\\\\[^\\]+\\[^\\]+\\)/i.test(config.codexExecutable)||!config.codexExecutable.toLowerCase().endsWith('.exe')||/[\x00-\x1f]/.test(config.codexExecutable))))
    throw Error('Codex 程序请填写 codex 或完整的 exe 路径。')
  if(typeof config.codexHome!=='string'||config.codexHome.length>2048||
    (config.codexHome&&(!(isAbsolute(config.codexHome)||win32.isAbsolute(config.codexHome))||/[\x00-\x1f]/.test(config.codexHome))))
    throw Error('Codex 配置目录请填写完整路径或留空。')
  // Explicitly select public fields. apiKey is never part of a persisted record.
  const {backend,codexExecutable,codexHome}=config
  return {backend,modelSource,profiles,codexExecutable,codexHome}
}

function keyValue(value){
  if(value==null)return ''
  if(typeof value!=='string')throw Error('模型密钥格式无效。')
  const key=value.trim()
  if(key&&!/^[!-~]{1,4096}$/.test(key))throw Error('模型密钥格式无效。')
  return key
}

async function checkedFile(file){
  try{
    const stat=await lstat(file)
    if(!stat.isFile()||stat.nlink!==1||stat.size>maxConfigBytes)throw Error('本地模型配置文件不可用。')
    return stat
  }catch(error){
    if(error.code==='ENOENT')return null
    throw Error('本地模型配置文件不可用。')
  }
}

// A factory allows tests to exercise isolated configuration files and servers.
// Production always uses the private configuration path beside this module.
export function createModelConfig({file=modelConfigFile,env=process.env,request=(...args)=>globalThis.fetch(...args)}={}){
  file=resolve(file)
  const location=relative(directory,file)
  if(!location||location.startsWith('..')||isAbsolute(location))throw Error('模型配置文件须位于本项目工作流目录。')
  const sessionKeys=new Map()
  let pending=Promise.resolve()

  async function checkParent(){
    const parent=dirname(file)
    if(relative(parent,await realpath(parent)))throw Error('本地模型配置目录不可包含链接。')
  }

  async function read(){
    await checkParent()
    const stat=await checkedFile(file)
    if(!stat)return configuration(defaults)
    let text
    try{
      const handle=await open(file,'r')
      try{
        const opened=await handle.stat()
        if(!opened.isFile()||opened.nlink!==1||opened.dev!==stat.dev||opened.ino!==stat.ino||opened.size>maxConfigBytes)
          throw Error('本地模型配置文件不可用。')
        text=await handle.readFile('utf8')
      }finally{await handle.close()}
    }catch{throw Error('本地模型配置文件不可用。')}
    // A complete line commits one configuration. Ignore an unfinished final
    // write from an interrupted process, preserving the preceding configuration.
    const lines=text.split('\n')
    lines.pop()
    const last=lines.findLast(line=>line.trim())
    if(!last)return configuration(defaults)
    try{return configuration(JSON.parse(last))}catch{throw Error('本地模型配置内容无效。')}
  }

  function secret(config,source=config.modelSource){
    const profile=config.profiles[source]
    if(!profile.baseURL)return {key:'',keySource:'none'}
    const {baseURL,apiKeyEnv}=profile
    const sessionKey=sessionKeys.get(source)
    const fromEnv=keyValue(env[apiKeyEnv])
    if(fromEnv)return {key:fromEnv,keySource:'environment'}
    if(sessionKey&&sessionKey.baseURL===baseURL&&sessionKey.apiKeyEnv===apiKeyEnv)
      return {key:sessionKey.key,keySource:'session'}
    return {key:'',keySource:'none'}
  }

  function publicConfig(config){
    const {key,keySource}=secret(config)
    return {...config,...config.profiles[config.modelSource],hasKey:Boolean(key),keySource}
  }

  async function getModelConfig(){return publicConfig(await read())}

  async function getCodexLaunchConfig(modelSource){
    const config=await read()
    const source=modelSource??config.modelSource
    if(!['local','company'].includes(source))throw Error('请选择本地 Gemma 或公司 API。')
    const {codexExecutable,codexHome}=config
    const local=source==='local'?{...config.profiles.local,apiKey:secret(config,'local').key}:null
    return {codexExecutable,codexHome,modelSource:source,local}
  }

  async function persist(input){
    if(!input||typeof input!=='object'||Array.isArray(input))throw Error('需要模型配置对象。')
    const prior=await read()
    const source=input.modelSource??(input.backend==='codex'?'company':
      input.baseURL?legacySource(input.baseURL,input.model??prior.profiles[prior.modelSource].model):prior.modelSource)
    if(!['local','company'].includes(source))throw Error('请选择本地 Gemma 或公司 API。')
    const previous=prior.profiles[source]
    const profile={...previous}
    for(const field of ['baseURL','model','apiKeyEnv'])if(Object.hasOwn(input,field))profile[field]=input[field]
    const profiles={...prior.profiles,[source]:profile}
    const config=configuration({...prior,...input,modelSource:source,profiles})
    const selected=config.profiles[source]
    if(config.backend==='openai'&&!selected.baseURL)throw Error('请填写公司 API 地址和模型标识。')
    const key=keyValue(input.apiKey)
    // Do not retain a session credential when selecting a different API.
    const keep=previous.baseURL===selected.baseURL&&previous.apiKeyEnv===selected.apiKeyEnv
    if(input.clearKey===true&&key)throw Error('请明确选择清除或输入新的会话密钥。')
    keyValue(env[selected.apiKeyEnv])
    try{
      await checkParent()
      await checkedFile(file)
      const handle=await open(file,'a',0o600)
      try{
        const stat=await handle.stat()
        const pathStat=await checkedFile(file)
        if(!pathStat||!stat.isFile()||stat.nlink!==1||stat.dev!==pathStat.dev||stat.ino!==pathStat.ino)
          throw Error('本地模型配置文件不可用。')
        const record='\n'+JSON.stringify(config)+'\n'
        if(stat.size+Buffer.byteLength(record)>maxConfigBytes)throw Error('模型配置文件已达到大小上限。')
        await handle.writeFile(record,'utf8')
        await handle.sync()
      }finally{await handle.close()}
    }catch{throw Error('本地模型配置保存失败。')}
    if(input.clearKey===true||!keep)sessionKeys.delete(source)
    if(key&&selected.baseURL)sessionKeys.set(source,{baseURL:selected.baseURL,apiKeyEnv:selected.apiKeyEnv,key})
    return publicConfig(config)
  }

  function saveModelConfig(input){
    const task=pending.then(()=>persist(input))
    pending=task.catch(()=>{})
    return task
  }

  async function rejectionDetail(response,key){
    const reader=response.body?.getReader()
    if(!reader)return {param:'',message:''}
    const bytes=new Uint8Array(8192)
    let size=0
    try{
      while(size<bytes.length){
        const {value,done}=await reader.read()
        if(done)break
        const part=value.subarray(0,bytes.length-size)
        bytes.set(part,size);size+=part.length
      }
    }finally{void reader.cancel().catch(()=>{});reader.releaseLock()}
    const raw=new TextDecoder().decode(bytes.subarray(0,size)).trim()
    let param='',message=''
    try{
      const data=JSON.parse(raw),err=data?.error??data
      param=typeof err?.param==='string'?err.param:''
      message=[typeof err==='string'?err:err?.message,err?.code,data?.detail].filter(x=>typeof x==='string').join(' ')
    }catch{if(!raw.startsWith('<')&&!raw.startsWith('{'))message=raw}
    if(key){message=message.replaceAll(key,'[已隐藏]');param=param.replaceAll(key,'[已隐藏]')}
    message=message.replace(/Bearer\s+[^\s"',]+/gi,'Bearer [已隐藏]').replace(/\s+/g,' ').slice(0,400)
    return {param:/^[a-z0-9_.[\]-]{1,80}$/i.test(param)?param:'',message}
  }

  async function call(config,path,{method,body,signal}){
    if(config.backend!=='openai')throw Error('当前模型后端为 Codex，请使用 Codex 执行入口。')
    const {baseURL}=config.profiles[config.modelSource]
    if(!baseURL)throw Error('请先配置公司 API。')
    const {key}=secret(config)
    const headers=new Headers({Accept:method==='POST'?'text/event-stream':'application/json'})
    if(method==='POST')headers.set('Content-Type','application/json')
    if(key)headers.set('Authorization','Bearer '+key)
    while(true){
      let response
      try{response=await request(baseURL+path,{method,body,headers,signal,redirect:'error'})}
      catch{signal?.throwIfAborted();throw Error('无法连接配置的模型接口。')}
      if(method!=='POST'||response.status!==400)return response
      const {param,message}=await rejectionDetail(response,key)
      const payload=JSON.parse(body)
      if(Object.hasOwn(payload,'max_tokens')&&!Object.hasOwn(payload,'max_completion_tokens')&&
        /max_completion_tokens/i.test(message)&&(param==='max_tokens'||/\bmax_tokens\b/i.test(message))){
        payload.max_completion_tokens=payload.max_tokens
        delete payload.max_tokens
      }else if(Object.hasOwn(payload,'temperature')&&(param==='temperature'||/\btemperature\b/i.test(message))&&
        /unsupported|not supported|does not support|only.*default|不支持/i.test(message)){
        delete payload.temperature
      }else{
        const detail=[param,message].filter(Boolean).join(' · ')
        const error=Error('模型接口 HTTP 400（Chat Completions）'+(detail?'：'+detail:'：网关未提供可显示的错误说明'))
        error.status=400
        throw error
      }
      body=JSON.stringify(payload)
    }
  }

  async function modelFetch(url,options={}){
    let body
    try{
      if(!new URL(url).pathname.endsWith('/chat/completions')||options.method!=='POST')throw Error()
      body=JSON.parse(options.body)
      if(!body||typeof body!=='object'||!Array.isArray(body.messages))throw Error()
    }catch{throw Error('模型请求格式无效。')}
    const config=await read()
    return call(config,'/chat/completions',{method:'POST',body:JSON.stringify({...body,model:config.profiles[config.modelSource].model}),signal:options.signal})
  }

  async function modelHealth(){
    try{
      const config=await read()
      const response=await call(config,'/models',{method:'GET',signal:AbortSignal.timeout(1600)})
      await response.body?.cancel()
      return response.ok
    }catch{return false}
  }

  async function chatCompletion(messages,limit,signal,{tools,write=()=>{},timeoutMs=180000}={}){
    if(!Array.isArray(messages)||(limit!==null&&(!Number.isSafeInteger(limit)||limit<1)))throw Error('模型输入格式无效。')
    const config=await read()
    const deadline=timeoutMs===null?undefined:AbortSignal.timeout(timeoutMs)
    const requestSignal=deadline&&signal?AbortSignal.any([signal,deadline]):signal??deadline
    async function segment(history,availableTools){
      const response=await call(config,'/chat/completions',{method:'POST',signal:requestSignal,
        body:JSON.stringify({model:config.profiles[config.modelSource].model,messages:history,stream:true,temperature:0.1,...(limit===null?{}:{max_tokens:limit}),...(availableTools?{tools:availableTools}:{})})})
      if(!response.ok){
        await response.body?.cancel()
        const error=Error('模型接口 HTTP '+response.status)
        error.status=response.status
        throw error
      }
      if(!response.body)throw Error('模型未返回流式答复。')
      let pending='',answer='',finished=false,truncated=false
      const calls=new Map()
      function readToolCalls(parts){
        if(!Array.isArray(parts))throw Error('模型工具调用格式无效。')
        for(const part of parts){
          const {index,id,type,function:fn}=part??{}
          if(!Number.isInteger(index)||index<0||index>3||(type!==undefined&&type!=='function'))
            throw Error('模型工具调用格式无效或数量过多。')
          const call=calls.get(index)||{id:'',type:'function',function:{name:'',arguments:''}}
          call.id+=typeof id==='string'?id:''
          call.function.name+=typeof fn?.name==='string'?fn.name:''
          call.function.arguments+=typeof fn?.arguments==='string'?fn.arguments:''
          if(call.id.length>128||call.function.name.length>128||(limit!==null&&call.function.arguments.length>12288))
            throw Error('模型工具调用超过长度限制。')
          calls.set(index,call)
        }
      }
      function line(text){
        if(!text.startsWith('data:'))return
        const raw=text.slice(5).trim()
        if(raw==='[DONE]'){finished=true;return}
        let choice
        try{choice=JSON.parse(raw).choices?.[0]}catch{throw Error('模型流式响应格式无效。')}
        if(choice?.finish_reason==='length'){
          if(limit!==null)throw Error('模型输出达到上限，请重新尝试。')
          truncated=true;finished=true
        }
        if(choice?.finish_reason==='stop'||(availableTools&&choice?.finish_reason==='tool_calls'))finished=true
        if(availableTools&&choice?.delta?.tool_calls!=null)readToolCalls(choice.delta.tool_calls)
        const token=choice?.delta?.content
        if(typeof token==='string'&&token){
          answer+=token
          if(limit!==null&&answer.length>16000)throw Error('模型输出过长。')
          write(token)
        }
      }
      for await(const text of response.body.pipeThrough(new TextDecoderStream())){
        requestSignal?.throwIfAborted()
        pending+=text
        const lines=pending.split('\n');pending=lines.pop()
        if(pending.length>262144)throw Error('模型响应行过长。')
        for(const item of lines)line(item)
      }
      if(pending)line(pending)
      const toolCalls=[...calls].sort(([a],[b])=>a-b).map(([,call])=>call)
      if(!finished||(!truncated&&!answer.trim()&&!toolCalls.length))throw Error('模型未返回完整的流式答复。')
      if(toolCalls.some(call=>!call.id.trim()||!call.function.name.trim())||
        new Set(toolCalls.map(call=>call.id)).size!==toolCalls.length)throw Error('模型工具调用缺少唯一编号或工具名。')
      return {answer,toolCalls,truncated}
    }
    async function collectText(history,availableTools){
      let text=''
      let turn
      do{
        requestSignal?.throwIfAborted()
        const next=text?[...history,{role:'assistant',content:text},{role:'user',content:'从断点紧接着续写。只返回剩余内容，保留空格和换行，不重复已有文字。'}]:history
        turn=await segment(next,availableTools)
        text+=turn.answer
      }while(turn.truncated&&!turn.toolCalls.length)
      return {...turn,answer:text}
    }
    const turn=await collectText(messages,tools)
    if(turn.truncated){
      for(const call of turn.toolCalls){
        const fn=call.function
        try{JSON.parse(fn.arguments);continue}catch{}
        const suffix=await collectText([...messages,{role:'user',content:'工具 '+fn.name+' 的 JSON 参数输出被截断。已有前缀如下，请仅输出缺少的后缀，使拼接结果成为完整 JSON。不要添加代码围栏。\n'+fn.arguments}],undefined)
        fn.arguments+=suffix.answer
        try{JSON.parse(fn.arguments)}catch{throw Error('工具参数续写后仍不是完整 JSON，本轮工具尚未执行。')}
      }
    }
    return {answer:turn.answer.trim(),toolCalls:turn.toolCalls}
  }
  async function generateConfigured(messages,limit,signal,write,timeoutMs){
    return (await chatCompletion(messages,limit,signal,{write,timeoutMs})).answer
  }
  return {getModelConfig,getCodexLaunchConfig,saveModelConfig,modelFetch,modelHealth,generateConfigured,chatCompletion}
}

export const {getModelConfig,getCodexLaunchConfig,saveModelConfig,modelFetch,modelHealth,generateConfigured,chatCompletion}=createModelConfig()
