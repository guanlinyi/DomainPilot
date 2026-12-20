import {lstat,open,realpath} from 'node:fs/promises'
import {dirname,join,relative,resolve,isAbsolute,win32} from 'node:path'
import {fileURLToPath} from 'node:url'
import {isIP} from 'node:net'

const directory=dirname(fileURLToPath(import.meta.url))
export const modelConfigFile=join(directory,'.model-config.local.jsonl')
const defaults={backend:'openai',baseURL:'http://127.0.0.1:1234/v1',model:'gemma-4-12b-it-qat',
  apiKeyEnv:'DP_AGENT_KEY',codexExecutable:'codex',codexHome:''}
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
  const path=url.pathname.replace(/\/+$/,'').replace(/\/chat\/completions$/,'')
  if(path.endsWith('/models'))throw Error('请配置 API 基础地址，而非 models 查询地址。')
  return url.origin+path
}

function configuration(input){
  if(!input||typeof input!=='object'||Array.isArray(input))throw Error('模型配置格式无效。')
  const config={...defaults,...input}
  if(!['openai','codex'].includes(config.backend))throw Error('模型后端须为 OpenAI 或 Codex。')
  config.baseURL=baseURL(config.baseURL)
  if(typeof config.model!=='string'||!/^[-a-z0-9][a-z0-9._:/-]{0,159}$/i.test(config.model.trim()))throw Error('模型标识格式无效。')
  config.model=config.model.trim()
  if(typeof config.apiKeyEnv!=='string'||!/^[a-z_][a-z0-9_]{0,63}$/i.test(config.apiKeyEnv))throw Error('密钥环境变量名称无效。')
  if(typeof config.codexExecutable!=='string'||config.codexExecutable.length>1024||
    (config.codexExecutable!=='codex'&&(!/^(?:[a-z]:[\\/]|\\\\[^\\]+\\[^\\]+\\)/i.test(config.codexExecutable)||!config.codexExecutable.toLowerCase().endsWith('.exe')||/[\x00-\x1f]/.test(config.codexExecutable))))
    throw Error('Codex 程序请填写 codex 或完整的 exe 路径。')
  if(typeof config.codexHome!=='string'||config.codexHome.length>2048||
    (config.codexHome&&(!(isAbsolute(config.codexHome)||win32.isAbsolute(config.codexHome))||/[\x00-\x1f]/.test(config.codexHome))))
    throw Error('Codex 配置目录请填写完整路径或留空。')
  // Explicitly select public fields. apiKey is never part of a persisted record.
  const {backend,baseURL:address,model,apiKeyEnv,codexExecutable,codexHome}=config
  return {backend,baseURL:address,model,apiKeyEnv,codexExecutable,codexHome}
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
  let sessionKey=null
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

  function secret(config){
    const fromEnv=keyValue(env[config.apiKeyEnv])
    if(fromEnv)return {key:fromEnv,keySource:'environment'}
    if(sessionKey&&sessionKey.baseURL===config.baseURL&&sessionKey.apiKeyEnv===config.apiKeyEnv)
      return {key:sessionKey.key,keySource:'session'}
    return {key:'',keySource:'none'}
  }

  function publicConfig(config){
    const {key,keySource}=secret(config)
    return {...config,hasKey:Boolean(key),keySource}
  }

  async function getModelConfig(){return publicConfig(await read())}

  async function persist(input){
    if(!input||typeof input!=='object'||Array.isArray(input))throw Error('需要模型配置对象。')
    const prior=await read()
    const config=configuration({...prior,...input})
    const key=keyValue(input.apiKey)
    // Do not retain a session credential when selecting a different API.
    const keep=prior.baseURL===config.baseURL&&prior.apiKeyEnv===config.apiKeyEnv
    if(input.clearKey===true&&key)throw Error('请明确选择清除或输入新的会话密钥。')
    keyValue(env[config.apiKeyEnv])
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
    if(input.clearKey===true||!keep)sessionKey=null
    if(key)sessionKey={baseURL:config.baseURL,apiKeyEnv:config.apiKeyEnv,key}
    return publicConfig(config)
  }

  function saveModelConfig(input){
    const task=pending.then(()=>persist(input))
    pending=task.catch(()=>{})
    return task
  }

  async function call(config,path,{method,body,signal}){
    if(config.backend!=='openai')throw Error('当前模型后端为 Codex，请使用 Codex 执行入口。')
    const {key}=secret(config)
    const headers=new Headers({Accept:method==='POST'?'text/event-stream':'application/json'})
    if(method==='POST')headers.set('Content-Type','application/json')
    if(key)headers.set('Authorization','Bearer '+key)
    try{
      return await request(config.baseURL+path,{method,body,headers,signal,redirect:'error'})
    }catch{
      signal?.throwIfAborted()
      throw Error('无法连接配置的模型接口。')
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
    return call(config,'/chat/completions',{method:'POST',body:JSON.stringify({...body,model:config.model}),signal:options.signal})
  }

  async function modelHealth(){
    try{
      const config=await read()
      const response=await call(config,'/models',{method:'GET',signal:AbortSignal.timeout(1600)})
      await response.body?.cancel()
      return response.ok
    }catch{return false}
  }

  async function generateConfigured(messages,limit,signal,write=()=>{}){
    if(!Array.isArray(messages)||!Number.isSafeInteger(limit)||limit<1)throw Error('模型输入格式无效。')
    const config=await read()
    const requestSignal=signal?AbortSignal.any([signal,AbortSignal.timeout(180000)]):AbortSignal.timeout(180000)
    const response=await call(config,'/chat/completions',{method:'POST',signal:requestSignal,
      body:JSON.stringify({model:config.model,messages,stream:true,temperature:0.1,max_tokens:limit})})
    if(!response.ok){await response.body?.cancel();throw Error('模型接口 HTTP '+response.status)}
    if(!response.body)throw Error('模型未返回流式答复。')
    let pending='',answer='',finished=false
    function line(text){
      if(!text.startsWith('data:'))return
      const raw=text.slice(5).trim()
      if(raw==='[DONE]'){finished=true;return}
      let choice
      try{choice=JSON.parse(raw).choices?.[0]}catch{throw Error('模型流式响应格式无效。')}
      if(choice?.finish_reason==='length')throw Error('模型输出达到上限，请重新尝试。')
      if(choice?.finish_reason==='stop')finished=true
      const token=choice?.delta?.content
      if(typeof token==='string'&&token){
        answer+=token
        if(answer.length>16000)throw Error('模型输出过长。')
        write(token)
      }
    }
    for await(const text of response.body.pipeThrough(new TextDecoderStream())){
      requestSignal.throwIfAborted()
      pending+=text
      const lines=pending.split('\n');pending=lines.pop()
      if(pending.length>262144)throw Error('模型响应行过长。')
      for(const item of lines)line(item)
    }
    if(pending)line(pending)
    if(!finished||!answer.trim())throw Error('模型未返回完整的流式答复。')
    return answer.trim()
  }
  return {getModelConfig,saveModelConfig,modelFetch,modelHealth,generateConfigured}
}

export const {getModelConfig,saveModelConfig,modelFetch,modelHealth,generateConfigured}=createModelConfig()
