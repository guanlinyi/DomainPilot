const KEY='dp2.sessions.v1'
const VERSION=1
const now=()=>new Date().toISOString()
const copy=value=>JSON.parse(JSON.stringify(value))

function object(value){
  return value!==null&&typeof value==='object'&&!Array.isArray(value)
}

function title(value){
  return typeof value==='string'&&value.trim()?value.trim().slice(0,120):'新对话'
}

function fields(value){
  if(!object(value))return {}
  const result=copy(value)
  delete result.id
  delete result.createdAt
  delete result.updatedAt
  return result
}

function normalize(value,id,createdAt=now(),updatedAt=createdAt){
  const state=fields(value)
  return {
    messages:[],logs:[],graph:null,project:'reverse',workspace:'',versions:{},spec:null,
    ...state,
    id,
    title:title(state.title),
    messages:Array.isArray(state.messages)?state.messages:[],
    logs:Array.isArray(state.logs)?state.logs:[],
    project:typeof state.project==='string'&&state.project?state.project:'reverse',
    workspace:typeof state.workspace==='string'?state.workspace:'',
    versions:object(state.versions)?state.versions:{},
    createdAt,
    updatedAt
  }
}

function restore(raw){
  const value=JSON.parse(raw)
  if(value?.version!==VERSION||!Array.isArray(value.sessions))throw Error('会话存储格式不正确')
  const unique=new Set(),sessions=[]
  for(const item of value.sessions){
    if(!object(item)||typeof item.id!=='string'||!item.id||unique.has(item.id))continue
    unique.add(item.id)
    sessions.push(normalize(item,item.id,
      typeof item.createdAt==='string'?item.createdAt:now(),
      typeof item.updatedAt==='string'?item.updatedAt:now()))
  }
  if(!sessions.length)throw Error('没有可恢复的会话')
  const currentId=unique.has(value.currentId)?value.currentId:sessions[0].id
  return {version:VERSION,currentId,sessions}
}

/**
 * Local chat session state only. All graph, version and workspace fields are
 * serialized references. Removing a conversation never removes project files.
 *
 * All returned records are snapshots. Use update() for changes.
 */
export function createSessions(storage){
  let lastError=''
  if(arguments.length===0){
    try{storage=globalThis.localStorage}catch(error){lastError=String(error?.message??error)}
  }
  let state={version:VERSION,currentId:null,sessions:[]}
  let initialEmpty=false
  function makeId(){
    let id
    do{
      id=globalThis.crypto?.randomUUID?.()??(Date.now().toString(36)+'-'+Math.random().toString(36).slice(2))
    }while(state.sessions.some(item=>item.id===id))
    return id
  }
  function makeSession(initial={}){
    return normalize(initial,makeId())
  }
  try{
    const raw=storage?.getItem(KEY)
    if(raw)state=restore(raw)
    else initialEmpty=true
  }catch(error){
    lastError='原会话记录无法读取，已创建内存会话。'+String(error?.message??error)
  }
  if(!state.sessions.length){
    const blank=makeSession()
    state.sessions.push(blank)
    state.currentId=blank.id
  }
  function save(){
    try{
      if(!storage||typeof storage.setItem!=='function')throw Error('浏览器存储不可用')
      storage.setItem(KEY,JSON.stringify(state))
      lastError=''
      return true
    }catch(error){
      lastError='本轮会话仍在内存中，浏览器持久化未成功。'+String(error?.message??error)
      return false
    }
  }
  function current(){
    return copy(state.sessions.find(item=>item.id===state.currentId))
  }
  function select(id){
    if(!state.sessions.some(item=>item.id===id))return null
    state.currentId=id
    save()
    return current()
  }
  function update(patch,id=state.currentId){
    const i=state.sessions.findIndex(item=>item.id===id)
    if(i<0||!object(patch))return null
    const prior=state.sessions[i]
    try{
      state.sessions[i]=normalize({...prior,...fields(patch)},prior.id,prior.createdAt,now())
    }catch(error){
      lastError='会话更新无法转换为 JSON。'+String(error?.message??error)
      return null
    }
    save()
    return copy(state.sessions[i])
  }
  function newSession(initial={}){
    let item
    try{item=makeSession(initial)}
    catch(error){
      lastError='新会话无法转换为 JSON。'+String(error?.message??error)
      return null
    }
    state.sessions.unshift(item)
    state.currentId=item.id
    save()
    return current()
  }
  function remove(id){
    const i=state.sessions.findIndex(item=>item.id===id)
    if(i<0)return null
    state.sessions.splice(i,1)
    if(!state.sessions.length)state.sessions.push(makeSession())
    if(state.currentId===id)state.currentId=state.sessions[Math.min(i,state.sessions.length-1)].id
    save()
    return current()
  }
  if(initialEmpty&&!lastError&&storage)save()
  return {
    list:()=>copy(state.sessions),current,
    id:()=>state.currentId,
    name:value=>value===undefined?current().title:update({title:value})?.title??null,
    newSession,select,update,remove,
    get lastError(){return lastError}
  }
}
