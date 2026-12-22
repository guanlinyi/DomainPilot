import {palette,initial,chain,node,traceGraph,order,insert,omit,link,arrange,wire,W,H,requireFlow} from './graph.mjs'
import {diff,directoryQuery,emptyFileRequest,interpret} from './commands.mjs'
import {getTrace,tracePlan} from './engine.mjs'
import {verify} from './verify.mjs'
import {refs} from './artifacts.mjs'
import {verifyHeadlight} from './headlight/controller.mjs'
import {createSessions} from './sessions.mjs'
import {createVoiceControl,speechChunkLength} from './voice/voice-client.mjs'
const $=id=>document.getElementById(id)
const icons={
 stack:'M3 7l9-5 9 5-9 5z M3 12l9 5 9-5M3 17l9 5 9-5',down:'M6 9l6 6 6-6',up:'M12 20V4M5 11l7-7 7 7',
 undo:'M9 5 3 11l6 6M3 11h11a6 6 0 0 1 6 6v2',redo:'M15 5l6 6-6 6M21 11H10a6 6 0 0 0-6 6v2',play:'M6 4l13 8-13 8z',save:'M12 2v13m-5-5 5 5 5-5M4 15v5h16v-5',
 cursor:'M4 3l16 9-7 1-3 7z',hand:'M7 12V5a1.5 1.5 0 0 1 3 0v6-8a1.5 1.5 0 0 1 3 0v8-6a1.5 1.5 0 0 1 3 0v7-4a1.5 1.5 0 0 1 3 0v7a7 7 0 0 1-13 4l-4-6a2 2 0 0 1 3-2l2 2',plus:'M12 4v16M4 12h16',minus:'M4 12h16',link:'M10 13a5 5 0 0 0 7 0l4-4a5 5 0 0 0-7-7l-2 2M14 11a5 5 0 0 0-7 0l-4 4a5 5 0 0 0 7 7l2-2',break:'M12 4a8 8 0 1 0 .01 0M12 9a3 3 0 1 0 .01 0',arrange:'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
 help:'M12 2a10 10 0 1 0 .01 0M9 9a3 3 0 1 1 4 3q-1 0-1 2M12 17h.01',fit:'M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5',home:'M3 10l9-7 9 7v10h-7v-7h-4v7H3z',
 terminal:'M4 6l6 6-6 6m8 0h8',list:'M8 6h13M8 12h13M8 18h13M3 6h.2M3 12h.2M3 18h.2',expand:'M14 3h7v7M21 3l-8 8M10 21H3v-7m0 7 8-8',x:'M6 6l12 12M6 18 18 6',
 start:'M3 4h18v13H9l-5 4v-4H3zM7 9h10m-10 4h6',doc:'M5 2h9l5 5v15H5zM14 2v6h5M9 12h6m-6 4h6',spec:'M12 2l9 4v5q0 7-9 11-9-4-9-11V6zM8 12l3 3 5-6',arch:'M9 3h6v5H9zM3 16h6v5H3zm12 0h6v5h-6zM12 8v4H6v4m6-4h6v4',case:'M8 3h8v4H8zM8 5H5v16h14V5h-3M8 12l1 1 2-2m2 1h3m-8 5h8',code:'M7 7l-5 5 5 5M17 7l5 5-5 5M14 4l-4 16',test:'M2 12h5l3-9 4 18 3-9h5',end:'M3 7l9-5 9 5v10l-9 5-9-5zM3 7l9 5 9-5m-9 5v10',trace:'M10 3a7 7 0 1 0 .01 0M15 15l6 6M7 10h6m-3-3v6',arrow:'M9 6l6 6-6 6'
}
function icon(id){return '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="'+(icons[id]||icons.terminal)+'"/></svg>'}
document.querySelectorAll('[data-i]').forEach(e=>e.innerHTML=icon(e.dataset.i))
function el(p,t,v='',c=''){const a=document.createElement(t);a.textContent=v;a.className=c;p.append(a);return a}
function btn(p,v,fn,c=''){const b=el(p,'button',v,c);b.type='button';b.onclick=fn;return b}
const clone=structuredClone
const names={reverse:'倒车灯控制',headlight:'自动大灯',trace:'故障追溯',custom:'自定义工作流',real:'真实项目 · 评价循环'}
const stateNames={idle:'待运行',running:'执行中',paused:'断点暂停',ok:'已完成',error:'发现异常',warn:'需核查',unknown:'证据不足'}
const sample='挂倒挡时点亮倒车灯，退出倒挡 300 毫秒后熄灭，信号无效立即灭灯并报警。'
const defaultSpec={darkLux:200,brightLux:500,onDelayMs:300,offDelayMs:2000}
let project='reverse',root=initial(),levels=[],selected=null,scale=1,dx=0,dy=0,positions={},tool='pointer',connecting=null,drag=null
let mode='offline',available=false,editor=true,task=null,waiting=null,willPause=false,history=[],future=[],logCount=0,traceData=getTrace('input'),traceResult=null,traceLabel='报文超时',lastText=sample,spec={...defaultSpec}
const versions={},projects={},recent=[]
const chats=createSessions(localStorage)
let switchingSession=true,sessionTimer
let taskKind='',modelLabel='Gemma · 12B',realSelection=null,realReport=null,activeDraft=null
let modelBackend='openai',activeModelSource='local'
const modelSources=[['local','本地 Gemma'],['company','公司 API']]
let keepEditor=false
try{keepEditor=localStorage.getItem('dp2.editorReturn')==='keep'}catch{}
function editorPreference(keep){
 editor=true;keepEditor=keep
 try{localStorage.setItem('dp2.editorReturn',keep?'keep':'auto')}catch{}
 choices()
}
let workspaceKey='default',basePath='',chosenPath='',single=false,changing=false
const snapshots=new Map()
const duration=ms=>ms<1?'<1 ms':ms<1000?Math.round(ms)+' ms':(ms/1000).toFixed(1)+' s'
$('step').onclick=()=>{if(project==='real')return hint('真实项目评价当前按连续流程执行，可随时停止。');single=!single;$('step').setAttribute('aria-pressed',String(single));hint(single?'单步已开启，每个顶层节点后暂停':'连续运行')}
async function selectWorkspace(path){
 if(task||changing)throw Error('请先等当前任务结束。')
 changing=true
 try{
 const data=await request('/workspace',path?{path}:{reset:true})
 if(basePath!==data.base){
 if(activeDraft)setActiveDraft(null)
 snapshots.clear()
 for(const key in versions)delete versions[key]
 for(const g of Object.values(projects))if(g)clean(g)
 if(project!=='trace')clean(root)
 history=[];future=[];goLevel(0)
 }
 workspaceKey=data.key;basePath=data.base;chosenPath=path||''
 $('workspaceName').textContent=path?'工作区 · '+path.split(/[\\/]/).filter(Boolean).at(-1):'默认工作区'
 $('workspace').title=basePath
 try{localStorage.setItem('dp2.workspace',chosenPath)}catch{}
 log('工作区　'+basePath)
 choices()
 }finally{changing=false}
}
$('workspace').onclick=()=>{
 if(task||changing)return hint('请等待任务结束再切换工作区')
 const p=modal('工作区设置')
 el(p,'div',basePath||'工作区不可用，请重新选择。','info')
 const input=field(p,'选择已有文件夹或输入绝对路径',chosenPath)
 el(p,'p','每次运行在所选目录的 DomainPilot 子目录中创建独立版本。切换目录会清空当前画布的运行结果，原文件保留在原处。')
 const actions=el(p,'div','','wrap'),notice=el(p,'p','','bad')
 async function apply(path){try{await selectWorkspace(path);close();hint('文件将保存到 '+basePath)}catch(e){notice.textContent=e.message}}
 btn(actions,'浏览…',async()=>{try{const r=await request('/browse',{});if(r.path)input.value=r.path}catch(e){notice.textContent=e.message}})
 btn(actions,'恢复默认',()=>apply(null))
 btn(actions,'应用',()=>input.value.trim()?apply(input.value.trim()):notice.textContent='请先选择文件夹','primary')
}
function bindSnapshot(data){
 snapshots.set(data.id,data)
 for(const n of root.nodes)if(refs(n.kind,data).output.length)n.versionId=data.id
}
function links(n){
 if(n.projectFiles)return n.projectFiles
 if(n.diagnosisFiles)return n.diagnosisFiles
 if(n.transfer)return n.transfer
 const data=snapshots.get(n.versionId)
 if(n.file)return {input:[],output:[{file:n.file,line:1,label:n.file}]}
 const items=refs(n.kind,data)
 if(n.kind==='doc')items.output.sort((a,b)=>Number(b.file==='analysis.md')-Number(a.file==='analysis.md'))
 return items
}
async function openRef(id,item){
 try{
 const result=await request(item.projectId?'/project/open':item.diagnosisId?'/diagnosis/open':'/open',{id:item.projectId||item.diagnosisId||id,round:item.round,file:item.file,line:item.line})
 if(!result.opened)throw Error(result.message)
 if(result.activationRequested===false)hint(result.raisedWithoutFocus?'已请求显示 VS Code，键盘焦点未切换。':'已启动 VS Code，未能激活窗口，请从任务栏切换。')
 log('已请求 VS Code 打开　'+item.file+' : '+item.line)
 }catch(e){fail(e)}
}
function fileLink(p,n,item,short=false){
 const label=item.file+':'+item.line
 const b=btn(p,(short?'':item.label+' · ')+label+' ↗',e=>{e.stopPropagation();openRef(n.versionId,item)},'fileRef')
 b.title='在 VS Code 打开 '+item.label+' · '+label
}
function cardInfo(card,n){
 const box=el(card,'div','','io'),items=links(n)
 for(const [label,key] of [['输入','input'],['处理','operation'],['输出','output']]){
 el(box,'small',label)
 const item=items[key]?.[0]
 if(item)fileLink(box,n,item,true)
 else {const value=String(n[key]??'—');el(box,'span',value).title=value}
 }
}
function recordAction(n,message){
 const item=duration(performance.now()-n.started)+'　'+message
 n.log.push(item);log(n.title+' · '+item)
 if(selectedNode()===n)details(n)
}
function method(n){
 const ai=mode==='model'?'模型':'离线规则'
 return ({start:'解析输入与约束',doc:ai+'需求分析',spec:ai+'验收设计',arch:ai+'架构分析',case:ai+'测试用例设计',code:ai+'生成控制器 · '+(editor?'VS Code':'本地文件系统')+' 保存与读回',test:'独立复测与 C99 主机编译',end:'检查验证证据',note:'模型分析'})[n.kind]||n.operation
}
const current=()=>levels.at(-1)?.graph||root
const lookup=id=>current().nodes.find(n=>n.id===id)
const selectedNode=()=>lookup(selected)
const cc=$('viewport')
const status=s=>stateNames[s]||s
let hintTimer
function hint(s){clearTimeout(hintTimer);$('hint').textContent=s;$('hint').hidden=false;hintTimer=setTimeout(()=>$('hint').hidden=true,3500)}
function line(s,who='Agent',cls='',p=$('chat')){
 const div=el(p,'div','','entry '+cls);el(div,'span',who);const body=el(div,'div',s)
 p.scrollTop=p.scrollHeight
 if(p===$('chat')&&s){recent.push([who,s.slice(0,500)]);if(recent.length>10)recent.shift()}
 if(!switchingSession){if(who==='你'&&chats.name()==='新对话'){chats.name(String(s).slice(0,28));updateSessionTitle()}scheduleSessionSave()}
 return body
}
function updateSessionTitle(){$('sessionName').textContent=chats.name();$('sessionList').title=chats.name()}
function transcriptEntries(id){
 return Array.from($(id).children).filter(row=>String(row.className||'').startsWith('entry ')&&row.children?.length>=2).map(row=>({
 who:row.children[0].textContent||'',text:row.children[1].textContent||'',cls:String(row.className||'').slice(6).trim()
 }))
}
function compactGraph(g){
 const copy=clone(g)
 for(const n of collect(copy.nodes)){
 if(typeof n.evidence==='string')n.evidence=n.evidence.slice(0,6000)
 if(n.log?.length>40)n.log=n.log.slice(-40)
 if(n.status==='running'||n.status==='paused')n.status='unknown'
 }
 return copy
}
function persistSession(){
 if(switchingSession)return
 clearTimeout(sessionTimer)
 sessionTimer=null
 const cached=Object.fromEntries(Object.entries(versions).map(([key,version])=>[key,version.id]))
 chats.update({messages:transcriptEntries('chat'),logs:transcriptEntries('logs'),graph:compactGraph(root),project,workspace:chosenPath,versions:cached,spec,lastText,traceData:project==='trace'?traceData:null,traceLabel,traceResult:traceResult&&{focus:traceResult.focus,summary:traceResult.summary,next:traceResult.next},realSelection,realReport})
 if(chats.lastError)$('sessionList').title=chats.lastError
}
function scheduleSessionSave(){
 if(switchingSession)return
 clearTimeout(sessionTimer)
 sessionTimer=setTimeout(persistSession,500)
}
async function restoreSession(session){
 switchingSession=true
 clearTimeout(sessionTimer);sessionTimer=null
 voiceController?.interrupt()
 voicePending.length=0
 try{
 await selectWorkspace(session.workspace||null)
 }catch(e){basePath='';fail(e)}
 try{
 for(const key in versions)delete versions[key]
 for(const key in projects)delete projects[key]
 snapshots.clear()
 project=Object.hasOwn(names,session.project)?session.project:'reverse'
 realSelection=session.realSelection||null;realReport=session.realReport||null
 root=session.graph|| (project==='real'?realGraph():project==='custom'?chain([]):initial())
 try{order(root)}catch{root=initial();project='reverse'}
 spec=session.spec||{...defaultSpec};lastText=session.lastText||sample
 traceData=session.traceData||getTrace('input');traceLabel=session.traceLabel||'报文超时';traceResult=session.traceResult||null
 history=[];future=[]
 if(basePath)for(const [key,id] of Object.entries(session.versions||{})){
 try{const data=await request('/snapshot/'+id);versions[key]=data;snapshots.set(id,data);if(key===project)bindSnapshot(data)}catch{}
 }
 $('chat').replaceChildren();$('logs').replaceChildren();logCount=0;recent.length=0
 for(const row of session.messages||[])line(row.text,row.who,row.cls)
 for(const row of session.logs||[]){line(row.text,row.who,row.cls,$('logs'));logCount++}
 $('count').textContent=logCount
 updateSessionTitle();goLevel(0);choices();showTab('chat')
 if(!(session.messages||[]).length)line('新会话已就绪，可以输入需求或选择真实项目。','提示','muted')
 }finally{switchingSession=false;scheduleSessionSave()}
}
async function changeSession(id){
 if(task||changing||switchingSession)return hint('请先完成或停止当前任务。')
 persistSession()
 const session=chats.select(id)
 if(session){close();await restoreSession(session)}
}
async function newChat(){
 if(task||changing||switchingSession)return hint('请先完成或停止当前任务。')
 persistSession()
 const session=chats.newSession({workspace:chosenPath,project:'reverse',graph:initial(),lastText:sample,spec:{...defaultSpec}})
 if(session){close();await restoreSession(session)}
}
$('newSession').onclick=newChat
$('sessionList').onclick=()=>{
 const p=modal('聊天会话')
 btn(p,'＋ 新建对话',newChat,'primary')
 for(const session of chats.list()){
 const row=el(p,'div','','session-row')
 const b=btn(row,session.title+(session.id===chats.id()?' · 当前':''),()=>changeSession(session.id),'sub')
 b.title=new Date(session.updatedAt).toLocaleString()
 btn(row,'删除',()=>{
 if(task||switchingSession)return hint('请先结束任务。')
 const q=modal('删除会话')
 el(q,'p','删除「'+session.title+'」的本地聊天和工作流会话记录。已生成的工程及评价文件保留。')
 btn(q,'确认删除',async()=>{
 persistSession()
 const wasCurrent=session.id===chats.id()
 const next=chats.remove(session.id)
 close()
 if(wasCurrent&&next)await restoreSession(next)
 else updateSessionTitle()
 },'danger')
 })
 }
}
window.addEventListener('beforeunload',persistSession)
function log(s,c=''){
 line(s,new Date().toTimeString().slice(0,8),c,$('logs'));$('count').textContent=++logCount
}
function fail(e){const text=e.name==='AbortError'?'已停止当前任务。':e.message||String(e);line(text,'提示','bad');log(text,'bad');hint(text)}
function showTab(id){$('terminal').classList.toggle('view-logs',id==='logs');for(const k of ['logs','chat'])$(k).hidden=k!==id
 $('agent').classList.toggle('active',id==='chat');$('events').classList.toggle('active',id==='logs')
 $(id).scrollTop=$(id).scrollHeight
}
function choices(){
 const bar=$('actions');bar.replaceChildren()
 if(task){if(waiting)btn(bar,'继续执行',resume);btn(bar,'停止任务',stop);return}
 btn(bar,activeDraft?'评审修改草稿':'修改草稿',()=>activeDraft?openDraftReview(activeDraft):draftPicker())
 if(activeDraft){
 btn(bar,'退出草稿模式',()=>setActiveDraft(null))
 return
 }
 if(project==='real'){
 btn(bar,'选择真实项目',()=>projectImport())
 if(realSelection)btn(bar,'生成并评估',()=>run(''))
 if(realReport)btn(bar,'评价结果',()=>showProjectReport(realReport))
 }else if(project==='trace'){
 btn(bar,'选择或导入记录',tracePicker)
 btn(bar,'第 150 毫秒为什么灭灯？',()=>submit('第 150 毫秒为什么灭灯？'))
 if(traceResult)btn(bar,'定位到最深证据',focusFault)
 }else{
 if(project==='reverse')btn(bar,versions.reverse?'改成 500 毫秒':'试试 300 毫秒关灯',()=>fill(versions.reverse?'改成 500 毫秒':sample))
 if(project==='headlight')btn(bar,'调整照度和延时时间',headForm)
 btn(bar,'＋ 添加节点',()=>editDialog())
 btn(bar,'追溯故障',tracePicker)
 }
 btn(bar,'工程文件',versionList)
 btn(bar,editor?(keepEditor?'VS Code · 保留窗口':'VS Code · 自动返回'):'本地文件模式',editorMode)
}
function fill(s){$('input').value=s;$('input').focus();$('input').dispatchEvent(new Event('input'))}
let voiceController=null,voiceReading=false,voiceSpeaking=false,voiceBusy=false,voiceDraining=false,voiceTurn=0
let voiceAutoSend=false,voiceDraftBase=null,voiceRendered=null
try{voiceAutoSend=localStorage.getItem('domainpilot.voiceAutoSend')==='true'}catch{}
const voicePending=[]
function resetVoiceDraft(){voiceDraftBase=null;voiceRendered=null}
function joinVoiceDraft(base,text){return base?(base+(/\s$/.test(base)?'':' ')+text):text}
function captureVoiceDraft(){
 const value=$('input').value
 if(voiceDraftBase===null||value!==voiceRendered){voiceDraftBase=value;voiceRendered=value}
}
function previewVoice(text){
 if(typeof text!=='string'||!text)return
 captureVoiceDraft()
 voiceRendered=joinVoiceDraft(voiceDraftBase,text)
 $('input').value=voiceRendered;$('input').dispatchEvent(new Event('input'))
}
function updateVoiceMode(){
 $('voiceSendMode').textContent=voiceAutoSend?'自动发送':'听写'
 $('voiceSendMode').setAttribute('aria-pressed',String(voiceAutoSend))
 $('voiceSendMode').title=voiceAutoSend?'检测到说完后立即识别并提交给 Agent，点击切换为听写':'识别文字保留在输入框，点击切换为自动发送'
}
function updateVoice(status){
 if(status==='已停止')resetVoiceDraft()
 if(status==='未识别到有效语音'||status?.startsWith('识别失败，未发送')){
   if(voiceDraftBase!==null&&$('input').value===voiceRendered){
     $('input').value=voiceDraftBase
     $('input').dispatchEvent(new Event('input'))
   }
   resetVoiceDraft();voiceSpeaking=false
 }
 if(status==='已识别，交给 Agent'&&!voiceAutoSend)status='识别完成，等待发送'
 if(status==='正在听'||status==='已停止')voiceSpeaking=false
 const listening=Boolean(voiceController?.active)
 $('voice').setAttribute('aria-pressed',String(listening))
 $('voiceSpeak').setAttribute('aria-pressed',String(voiceReading))
 $('voiceLevel').hidden=!listening
 if(status){$('voiceStatus').textContent=status;$('voiceStatus').title=status;$('voiceStatus').hidden=false}
}
function queueSpeech(text){
 if(!voiceReading||voiceSpeaking||!voiceController||!text)return
 Promise.resolve(voiceController.speak(String(text).slice(0,1200))).catch(e=>updateVoice(e.message||'语音播放失败'))
}
function speakReply(text){
 if(!voiceReading||voiceSpeaking||!voiceController||!text)return
 voiceController.interrupt()
 queueSpeech(text)
}
function drainVoice(){
 if(task||voiceDraining||!voicePending.length)return
 voiceDraining=true
 const text=voicePending.shift()
 Promise.resolve(submit(text)).catch(fail).finally(()=>{voiceDraining=false;queueMicrotask(drainVoice)})
}
function acceptVoice(transcript){
 voiceSpeaking=false
 const text=typeof transcript==='string'?transcript.trim():''
 if(!text)return
 captureVoiceDraft()
 const base=voiceDraftBase
 const draft=joinVoiceDraft(base,text)
 resetVoiceDraft()
 $('input').value=draft
 $('input').dispatchEvent(new Event('input'))
 if(!voiceAutoSend){
   updateVoice('识别完成，等待发送')
   return
 }
 const submitted=draft.trim()
 if(mode==='model'&&modelBackend==='codex')return submit(submitted)
 const command=interpret(submitted,current().nodes).op
 if(command==='stop')voicePending.length=0
 const immediate=['stop','resume','pause','show','enter','list','files','back','break'].includes(command)
 if(task&&!immediate){
 voicePending.push(submitted)
 $('input').value='';$('input').dispatchEvent(new Event('input'))
 if(taskKind==='conversation'||/停止并|重新开始|取消刚才|改成|改为|换成|重新做/.test(submitted)){
   line('收到新语音指令，正在结束当前任务。','语音','muted');stop()
 }else line('已收到语音指令，当前任务结束后继续处理。','语音','muted')
 return
 }
 return Promise.resolve(submit(submitted)).catch(fail)
}
function getVoiceControl(){
 if(!voiceController){

 voiceController=createVoiceControl({
   onPartial:previewVoice,
   onTranscript:acceptVoice,
   finalDelayMs:()=>0,
   onInputLevel:value=>{$('voiceLevel').value=value},
   onSpeechStart:()=>{captureVoiceDraft();voiceSpeaking=true;voiceTurn++;voiceController?.interrupt();if(voiceAutoSend&&taskKind==='conversation'&&task)stop()},
   onStatus:updateVoice
 })
 }
 return voiceController
}
$('voice').onclick=async()=>{
 if(voiceBusy)return
 voiceBusy=true
 try{
 const control=getVoiceControl()
 if(control.active){await control.stop();voiceSpeaking=false;updateVoice('已停止')}
 else{
   updateVoice('连接本地语音…')
   if(await control.start({warmSpeaker:voiceAutoSend||voiceReading})){if(voiceAutoSend)voiceReading=true}
   else line($('voiceStatus').textContent||'语音启动失败','提示','bad')
 }
 }catch(e){updateVoice(e.message||'无法启动本地语音');line('语音启动失败 · '+(e.message||e),'提示','bad')}
 finally{voiceBusy=false;updateVoice()}
}
$('voiceSendMode').onclick=()=>{
 voiceAutoSend=!voiceAutoSend
 if(voiceAutoSend&&voiceController?.active){voiceReading=true;void voiceController.enableSpeaker().catch(e=>updateVoice(e.message))}
 try{localStorage.setItem('domainpilot.voiceAutoSend',String(voiceAutoSend))}catch{}
 updateVoiceMode();updateVoice(voiceAutoSend?'说完后自动发送，不额外等待':'听写模式已开启')
}
updateVoiceMode()
$('voiceSpeak').onclick=async()=>{
 try{
 const control=getVoiceControl()
 voiceReading=!voiceReading
 if(!voiceReading)control.interrupt()
 else await control.enableSpeaker()
 updateVoice(voiceReading?'语音回复已开启':'语音回复已关闭')
 }catch(e){updateVoice(e.message||'无法连接语音服务')}
}
let sendCodexTranscript,disposeCodexView
function clearCodexView(){
 sendCodexTranscript=null
 disposeCodexView?.()
 disposeCodexView=null
}
function modal(title,wide=false){
 const d=$('modal');d.classList.toggle('wide',wide);$('mtitle').textContent=title;$('content').replaceChildren()
 if(!d.open)d.showModal()
 return $('content')
}
function close(){$('modal').close()}
$('close').onclick=close
function field(p,title,value,type='text'){
 el(p,'h3',title)
 const f=el(p,type==='area'?'textarea':'input');if(type!=='area')f.type=type;else f.rows=3;f.value=value;return f
}
function choose(p,title,options,value){el(p,'h3',title);const s=el(p,'select');for(const [k,name] of options)el(s,'option',name).value=k;s.value=value;return s}
function menu(p,title,desc,fn){
 const b=btn(p,'',()=>{close();fn()},'sub');const label=el(b,'div');el(label,'b',title);el(label,'div',desc,'caption');return b
}
function setActiveDraft(id){
 activeDraft=id
 choices()
 $('input').placeholder=id?'描述你希望 Agent 在副本里完成的修改…':'描述需求、修改节点，或询问故障原因…'
}
let terminalMountKey=''
async function mountTerminal(key){
 const host=$('nativeTerminal')
 clearCodexView()
 host.replaceChildren()
 terminalMountKey=key
 if(!key)return
 const panel=el(host,'div','','native-panel')
 const status=el(panel,'p','正在连接 Codex…','caption')
 try{
 const existing=await request('/codex/terminal')
 if(!panel.isConnected)return
 const session=existing||await request('/codex/terminal',{source:!activeDraft&&project==='real'?realSelection?.path||'':'',changeDraftId:activeDraft||undefined,modelSource:activeModelSource})
 if(!panel.isConnected)return
 status.remove()
 await showCodexTerminal(panel,session)
 }catch(e){
 if(!panel.isConnected)return
 status.textContent=e.message
 btn(panel,'重试',()=>mountTerminal(key))
 }
}
async function showCodexTerminal(p,session){
 if(session.modelSource!==activeModelSource)el(p,'p','当前会话仍使用'+(session.modelSource==='company'?'公司 API':'本地 Gemma')+'，输入 /exit 后重新启动即可使用新配置。','caption')
 const status=el(p,'p','正在连接 Codex…','caption')
 status.setAttribute('role','status')
 const box=el(p,'div','','codex-console')
 try{
 const [{Terminal},{FitAddon}]=await Promise.all([import('/codex-assets/xterm.mjs'),import('/codex-assets/addon-fit.mjs')])
 if(!box.isConnected)return
 const terminal=new Terminal({fontSize:14,scrollback:3000,theme:{background:'#12151a',foreground:'#ebeff5'}})
 terminal.parser.registerOscHandler(7501,value=>{
 const state=value.match(/^state=(working|done|idle):app=codex$/)?.[1]
 if(state)status.textContent={working:'Codex 正在处理',done:'Codex 已完成本轮',idle:'Codex 等待输入'}[state]
 return false
 })
 const fit=new FitAddon()
 terminal.loadAddon(fit)
 terminal.open(box)
 // Let browser copy/paste events reach xterm's clipboard handlers.
 terminal.attachCustomKeyEventHandler(event=>{
 const key=event.key.toLowerCase()
 if(event.ctrlKey&&!event.altKey&&!event.metaKey&&
    (key==='v'||(key==='c'&&terminal.hasSelection())))return false
 return true
 })
 terminal.textarea?.setAttribute('aria-label','Codex 终端输入')
 const url=new URL('/codex/terminal/socket',location.href)
 url.protocol='ws:'
 url.searchParams.set('id',session.id)
 const socket=new WebSocket(url)
 const send=event=>{if(socket.readyState===WebSocket.OPEN)socket.send(JSON.stringify(event))}
 terminal.onData(data=>{
 if(data.length<=8192){send({type:'input',data});return}
 const characters=[...data]
 for(let start=0;start<characters.length;start+=8192)
 send({type:'input',data:characters.slice(start,start+8192).join('')})
 })
 let sentCols=0,sentRows=0
 function resize(){
 if(!box.clientWidth||!box.clientHeight)return
 fit.fit()
 if(socket.readyState!==WebSocket.OPEN||(sentCols===terminal.cols&&sentRows===terminal.rows))return
 sentCols=terminal.cols;sentRows=terminal.rows
 send({type:'resize',cols:terminal.cols,rows:terminal.rows})
 }
 const observer=new ResizeObserver(resize)
 observer.observe(box)
 let ended=false
 socket.onopen=()=>{
 status.textContent='已连接 Codex';resize();terminal.focus()
 if(!p.isConnected)return
 sendCodexTranscript=text=>{
 if(ended||socket.readyState!==WebSocket.OPEN)return false
 terminal.paste(text)
 send({type:'input',data:'\r'})
 return true
 }
 }
 socket.onmessage=e=>{
 const event=JSON.parse(e.data)
 if(event.type==='data')terminal.write(event.data)
 if(event.type==='exit'){
 ended=true
 status.textContent='Codex 已退出（退出码 '+event.code+'）';btn(p,'重新启动',()=>mountTerminal(terminalMountKey))
 }
 }
 socket.onclose=()=>{if(!ended&&p.isConnected){status.textContent='连接已断开';btn(p,'重新连接',()=>mountTerminal(terminalMountKey))}}
 disposeCodexView=()=>{observer.disconnect();socket.close();terminal.dispose()}
 }catch(e){status.textContent='无法显示 Codex 终端：'+e.message}
}
async function draftPicker(){
 const p=modal('修改草稿')
 const path=field(p,'源代码目录','')
 path.setAttribute('aria-label','源代码目录')
 el(p,'p','把有权用于公司模型的 UTF-8 源码和文档导入独立副本。测试后，在评审页确认要合入原目录的差异。','caption')
 const actions=el(p,'div','','wrap'),notice=el(p,'p','','info')
 btn(actions,'浏览…',async()=>{
 try{const data=await request('/browse',{});if(data.path)path.value=data.path}
 catch(e){notice.textContent=e.message}
 })
 const create=btn(actions,'创建修改副本',async()=>{
 try{
 create.disabled=true;notice.textContent='正在导入源代码…'
 const draft=await request('/draft/import',{path:path.value.trim()})
 setActiveDraft(draft.id)
 draftReview(draft)
 }catch(e){notice.textContent=e.message}
 finally{create.disabled=false}
 },'primary')
 const list=el(p,'div')
 try{
 for(const item of await request('/drafts')){
 menu(list,item.source,item.mergedAt?'已合入':new Date(item.createdAt).toLocaleString(),()=>openDraftReview(item.id))
 }
 }catch(e){notice.textContent=e.message}
}
async function openDraftReview(id){
 try{draftReview(await request('/draft/review',{id}))}catch(e){fail(e)}
}
function draftReview(data){
 const p=modal('评审修改草稿',true)
 el(p,'p','源目录　'+data.source,'info')
 el(p,'p','测试副本　'+data.directory,'info')
 const actions=el(p,'div','','wrap')
 btn(actions,'复制副本路径',async()=>{
 try{await navigator.clipboard.writeText(data.directory);hint('已复制副本路径')}
 catch{hint('可选中上方的副本路径手动复制。')}
 })
 btn(actions,'刷新差异',()=>openDraftReview(data.id))
 btn(actions,'打开其他草稿',draftPicker)
 if(!data.mergedAt&&!data.recovering)btn(actions,'在终端编辑此副本',()=>{
 setActiveDraft(data.id);close();$('input').focus()
 },'primary')
 if(data.limited)el(p,'p','项目超过导入上限，副本只包含已导入的文件。','bad')
 const notice=el(p,'p',data.mergedAt?'已合入源目录 · '+new Date(data.mergedAt).toLocaleString():'','info')
 notice.setAttribute('role','status')
 let busy=false
 async function act(action,body){
 if(busy)return
 busy=true
 try{
 const result=await request(action,{id:data.id,...body})
 if(action==='/draft/merge'){
 if(activeDraft===data.id)setActiveDraft(null)
 line('已合入源代码 · '+result.files+' 个文件','修改草稿')
 await openDraftReview(data.id)
 }else draftReview(result)
 }catch(e){notice.textContent=e.message}
 finally{busy=false}
 }
 if(data.pending.length){
 el(p,'h3','待批准的副本操作')
 for(const item of data.pending){
 const row=el(p,'div','','wrap')
 const label=item.type==='move'?'移动 '+item.path+' → '+item.to:'删除 '+item.path
 el(row,'span',label)
 btn(row,'批准'+(item.type==='move'?'移动':'删除'),()=>act('/draft/decide',{operationId:item.id,approve:true}))
 btn(row,'拒绝',()=>act('/draft/decide',{operationId:item.id,approve:false}))
 }
 }
 if(data.moves.length)for(const move of data.moves)el(p,'p','副本移动　'+move.from+' → '+move.to,'caption')
 if(!data.changes.length){
 if(!data.mergedAt)notice.textContent='暂无差异。可以在终端描述需要修改的内容。'
 return
 }
 const box=el(p,'div','','editor'),nav=el(box,'nav'),code=el(box,'pre')
 function render(change){
 code.replaceChildren()
 for(const row of diff(change.before,change.after)){
 const view=el(code,'div','',row.mode)
 el(view,'span',String(row.b||row.a||''))
 view.append(document.createTextNode(row.line))
 }
 }
 for(const change of data.changes){
 const label=(change.after===null?'删除　':change.before===null?'新增　':'修改　')+change.path
 btn(nav,label,()=>render(change))
 }
 render(data.changes[0])
 if(data.mergedAt||data.pending.length)return
 if(data.recovering)notice.textContent='上次合入被中断。请核对差异后恢复合入。'
 function check(label){
 const line=el(p,'label','','wrap')
 const input=el(line,'input')
 input.type='checkbox';input.style.width='auto'
 line.append(document.createTextNode(label))
 return input
 }
 const tested=check('我已在上面所示的副本上测试通过，并核对了当前差异')
 const deleted=data.changes.filter(change=>change.after===null).map(change=>change.path)
 const dangerous=deleted.length?check('我同意从源目录删除或移走：'+deleted.join('、')):null
 const merge=btn(p,data.recovering?'恢复合入':'确认合入源代码',()=>act('/draft/merge',{
 revision:data.revision,tested:tested.checked,approved:true,dangerous:dangerous?.checked===true
 }),'primary')
 function update(){merge.disabled=!tested.checked||Boolean(dangerous&&!dangerous.checked)}
 tested.onchange=update
 if(dangerous)dangerous.onchange=update
 update()
}
function closeDetails(){selected=null;$('details').hidden=true;document.querySelectorAll('.node.selected').forEach(n=>n.classList.remove('selected'))}
function transform(){
 $('plane').style.transform='translate('+dx+'px,'+dy+'px) scale('+scale+')'
 $('ratio').textContent=Math.round(scale*100)+'%'
}
function fit(){
 const p=Object.values(positions);if(!p.length)return
 const x=Math.min(...p.map(a=>a.x)),y=Math.min(...p.map(a=>a.y))
 const width=Math.max(...p.map(a=>a.x))+W-x,height=Math.max(...p.map(a=>a.y))+H-y
 scale=Math.max(.28,Math.min(1.18,(cc.clientWidth-128)/width,(cc.clientHeight-135)/height))
 dx=(cc.clientWidth-width*scale)/2+24-x*scale;dy=(cc.clientHeight-height*scale)/2-4-y*scale
 transform()
}
function zoom(k,x=cc.clientWidth/2,y=cc.clientHeight/2){
 const z=Math.max(.2,Math.min(2.25,k*scale));dx=x-(x-dx)*z/scale;dy=y-(y-dy)*z/scale;scale=z;transform()
}
function svg(p,t,attributes){const e=document.createElementNS('http://www.w3.org/2000/svg',t);for(const [k,v] of Object.entries(attributes))e.setAttribute(k,v);p.append(e);return e}
function connections(){
 const g=current(),s=$('links'),map=$('overview')
 s.replaceChildren();map.replaceChildren()
 const pts=Object.values(positions)
 if(!pts.length)return
 const x=Math.min(...pts.map(p=>p.x)),y=Math.min(...pts.map(p=>p.y))
 map.setAttribute('viewBox',[x-10,y-10,Math.max(...pts.map(p=>p.x))+W-x+20,Math.max(...pts.map(p=>p.y))+H-y+20].join(' '))
 for(const [a,b] of g.edges){
 const d=wire(positions[a],positions[b]),from=lookup(a),to=lookup(b)
 const hit=svg(s,'path',{d,class:'hit'});hit.onclick=()=>edgeView(from,to)
 const highlight=to.suspect?'suspect':from.status==='idle'?'idle':to.status==='idle'&&from.status==='ok'?'idle':to.status
 svg(s,'path',{d,class:'wire '+highlight});svg(map,'path',{d,fill:'none',stroke:'#687995','stroke-width':10})
 }
 for(const n of g.nodes)svg(map,'rect',{...positions[n.id],width:W,height:H,rx:16,fill:n.suspect?'#ffb568':n.status==='ok'?palette.start:palette[n.kind]||palette.doc,opacity:n.status==='idle'?.55:1})
}
const blueprints={
 start:[['识别需求','读取指令和当前工程'],['核对参数','比对输入与模型提取的参数']],
 doc:[['目标分解','列出可检查的小目标'],['生成文档','提取需求和验收边界'],['评审','模型模式下补充变化影响']],
 spec:[['提取约束','核对时间和异常处理'],['明确判据','整理各项期望输出']],
 arch:[['软件架构','明确状态、计时和数据接口'],['硬件接口','列出待确认的外设与采样条件']],
 case:[['设计场景','准备边界值和异常恢复条件']],
 code:[['写入文档','在独立工作区创建 requirements.md'],['生成控制器','读取已确认的需求与已有版本'],['生成 C99','转换受限表达式，并生成测试文件'],['读回核验','逐文件核对实际内容和摘要']],
 test:[['逻辑检查','重放独立用例'],['编译源码','在单独的构建目录调用 Zig'],['运行程序','检查真实返回码与输出']],
 end:[['核对软件证据','关联版本与测试记录'],['台架及车辆验证','等待设备和测量记录'],['发布评审','核对未满足的交付条件']]
}
function render(auto=false){
 const g=current();positions=arrange(g)
 if(!levels.length&&project!=='trace')for(const n of g.nodes){
 if(n.status==='idle'&&!n.children?.length&&blueprints[n.kind])n.children=blueprints[n.kind].map(([title,op],i)=>node(n.id+'_'+i,n.kind,title,n.input,op,n.output))
 }
 $('current').textContent=names[project];$('trail').replaceChildren()
 for(const [i,title] of ['顶层工作流',...levels.map(v=>v.title)].entries()){
 if(i)$('trail').insertAdjacentHTML('beforeend',icon('arrow'))
 btn($('trail'),title,()=>goLevel(i),'plain')
 }
 $('cards').replaceChildren()
 g.nodes.forEach((n,i)=>{
 const card=el($('cards'),'div','','node '+n.status+(n.id===selected?' selected':'')+(n.suspect?' suspect':''))
 card.dataset.id=n.id;card.tabIndex=0;card.setAttribute('role','button');card.setAttribute('aria-label',n.title)
 card.style.setProperty('--c',palette[n.kind]||palette.doc)
 const p=positions[n.id];card.style.left=p.x+'px';card.style.top=p.y+'px'
 const row=el(card,'div','','row')
 el(row,'i','','tile').innerHTML=icon(n.kind)
 el(row,'b',n.title).title=n.title;el(row,'span',String(i+1).padStart(2,'0'),'num')
 cardInfo(card,n)
 const foot=el(card,'div','','meta'),tag=el(foot,'span');el(tag,'em');el(tag,'span',status(n.status)+(n.elapsed!=null?' · '+duration(n.elapsed):''))
 const enter=btn(foot,n.children?.length?'展开 '+n.children.length+' 项':'查看详情',e=>{e.stopPropagation();n.children?.length?drill(n):inspect(n)},'open')
 enter.insertAdjacentHTML('beforeend',icon('arrow'))
 for(const [a,b] of g.edges){
 if(a!==n.id&&b!==n.id)continue
 const out=a===n.id,other=positions[out?b:a]
 const place=Math.abs(other.x-p.x)<W*.45?(other.y>p.y?'bottom':'top'):out?'out':'in'
 if(!card.querySelector('.port.'+place))el(card,'i','','port '+place)
 }
 if(n.breakpoint)el(card,'span','','pin')
 card.onpointerdown=e=>down(e,n)
 card.onkeydown=e=>{if(e.target===card&&e.key==='Enter')inspect(n)}
 })
 connections()
 if(auto)fit();else transform()
 if(selectedNode()&&!$('details').hidden)details(selectedNode())
}
function goLevel(i){levels.length=i;closeDetails();render(true)}
function drill(n){
 if(!n.children?.length)return inspect(n)
 levels.push({title:n.title,graph:chain(n.children)});closeDetails();render(true)
}
function edgeView(a,b){
 const items=[['上游输出',a.output,a.evidence||a.operation,a.status],['数据传递',a.output,'对照下游输入　'+b.input,b.suspect?'warn':a.status],['下游接收',b.input,b.evidence||b.operation,b.status]]
 const group=items.map(([title,output,evidence,status],i)=>({...node('edge'+i,'trace',title,i?a.output:a.input,i===1?'输出 → 输入':i?a.title+' → '+b.title:a.title,output),evidence,status,children:i===2?b.children:[]}))
 for(const [i,n] of group.entries()){
 n.versionId=i===2?b.versionId:a.versionId
 n.transfer=i===0?links(a):i===2?links(b):{input:links(a).output,output:a.versionId===b.versionId?links(b).input:[]}
 }
 levels.push({title:a.title+' → '+b.title,graph:chain(group),edge:[a,b]});closeDetails();render(true);inspect(group[1])
}
function inspect(n){selected=n.id;$('details').hidden=false;render(true)}
function details(n){
 const p=$('details'),top=p.scrollTop;p.replaceChildren()
 const r=el(p,'div','','row');el(r,'h2',n.title);btn(r,'×',()=>{closeDetails();render(true)},'plain')
 el(p,'div',status(n.status)+'　/　'+n.id,'caption')
 const controls=el(p,'div','','wrap')
 if(n.children?.length)btn(controls,'进入下一层 →',()=>drill(n),'primary')
 if(!levels.length&&project!=='trace'&&project!=='real'){
 btn(controls,'编辑',()=>editDialog(n));btn(controls,'在后面添加',()=>editDialog(null,n));btn(controls,'移除',()=>remove(n))
 }
 if(!levels.at(-1)?.edge&&(levels.length===0||project==='trace'))btn(controls,n.breakpoint?'取消断点':'设置断点',()=>toggleBreak(n))
 const edge=levels.at(-1)?.edge
 if(edge&&!task&&project!=='trace'&&levels.length===1){
 btn(controls,'插入节点',()=>editDialog(null,edge[0],edge[1]))
 btn(controls,'断开连线',()=>disconnect(...edge))
 }
 if(project!=='real'&&(n.kind==='code'||n.kind==='end'||n.kind==='test'))btn(controls,'查看文件及差异',()=>n.versionId?files(n.versionId):versionList())
 const items=links(n)
 if(n.versionId)el(p,'p','文件版本 '+n.versionId.slice(0,8)+' · 点击文件在 VS Code 中打开','caption')
 for(const [k,v,files] of [['输入',n.input,items.input],['中间操作',[n.operation,...(n.log||[])].join('\n')],['输出',n.output,items.output]]){
 el(p,'h3',k);el(p,'div',v||'—','info')
 for(const item of files||[])fileLink(p,n,item)
 }
 if(!n.versionId&&n.status==='ok'&&['start','doc','spec','arch','case'].includes(n.kind))el(p,'p','当前为内存草稿，保存后可直接打开文件。','caption')
 if(n.evidence){const d=el(p,'details');d.open=!n.versionId;el(d,'summary','查看执行证据');el(d,'div',n.evidence,'info')}
 for(const c of n.children||[])btn(p,c.title+'　·　'+status(c.status),()=>{drill(n);inspect(c)},'sub')
 p.scrollTop=top
}
function down(e,n){
 if(e.target.closest('button')||e.button!==0)return
 e.stopPropagation()
 if(e.target.classList.contains('port')){tool='connect'}
 if(tool==='break'){toggleBreak(n);toolSet('pointer');return}
 if(tool==='connect'){
 if(!connecting){connecting=n;hint('已选 '+n.title+'，请点下游节点');return}
 const from=connecting;toolSet('pointer');edit(g=>link(g,from.id,n.id),'连接 '+from.title+' → '+n.title);return
 }
 drag={n:tool==='hand'?null:n,x:e.clientX,y:e.clientY,px:dx,py:dy,pos:positions[n.id]}
}
function toolSet(id){tool=id;connecting=null;for(const k of ['hand','pointer','connect','break'])$(k).classList.toggle('chosen',k===id);cc.style.cursor=id==='hand'?'grab':id==='connect'?'crosshair':'default'}
cc.onpointerdown=e=>{
 if(e.target.closest('.float,.crumbs,.node,.hit'))return
 drag={x:e.clientX,y:e.clientY,px:dx,py:dy}
}
window.addEventListener('pointermove',e=>{
 if(!drag)return
 const x=e.clientX-drag.x,y=e.clientY-drag.y
 if(!drag.moved&&Math.abs(x)+Math.abs(y)<4)return
 drag.moved=true
 if(drag.height){setHeight(drag.height-y);return}
 if(drag.n){
 const p=drag.n.xy={x:drag.pos.x+x/scale,y:drag.pos.y+y/scale}
 positions[drag.n.id]=p
 const card=$('cards').querySelector('[data-id="'+drag.n.id+'"]')
 if(card){card.style.left=p.x+'px';card.style.top=p.y+'px';connections()}
 }else{dx=drag.px+x;dy=drag.py+y;transform()}
})
window.addEventListener('pointerup',()=>{
 if(drag&&!drag.moved&&!drag.height){
 if(drag.n)inspect(drag.n);else if(selected){closeDetails();fit()}
 }
 if(drag?.moved&&drag.n)persist()
 drag=null
})
window.addEventListener('pointercancel',()=>drag=null)
cc.onwheel=e=>{e.preventDefault();const r=cc.getBoundingClientRect();zoom(Math.exp(-e.deltaY*.001),e.clientX-r.left,e.clientY-r.top)}
function setHeight(px){document.body.style.setProperty('--terminal',Math.min(innerHeight-160,Math.max(44,px))+'px');fit()}
$('resize').onpointerdown=e=>drag={x:e.clientX,y:e.clientY,height:$('terminal').offsetHeight}
$('collapse').onclick=()=>setHeight($('terminal').offsetHeight<80?255:44)
$('expand').onclick=()=>setHeight($('terminal').offsetHeight>innerHeight*.55?255:innerHeight*.65)
$('agent').onclick=()=>{if($('terminal').offsetHeight<80)setHeight(250);showTab('chat')}
$('events').onclick=()=>{if($('terminal').offsetHeight<80)setHeight(250);showTab('logs')}
$('home').onclick=()=>goLevel(0)
$('minus').onclick=()=>zoom(.85);$('plus').onclick=()=>zoom(1.18)
$('ratio').onclick=()=>zoom(1/scale);$('fit').onclick=$('map').onclick=fit
$('layout').onclick=()=>{for(const n of current().nodes)n.xy=null;render(true);persist()}
for(const id of ['hand','pointer','connect','break'])$(id).onclick=()=>{
 if(id==='break'&&selectedNode())return toggleBreak(selectedNode())
 toolSet(tool===id?'pointer':id);if(tool==='connect')hint('依次点上游和下游节点');if(tool==='break')hint('点击节点设置断点')
}
window.onresize=fit
function clean(g){
 for(const n of g.nodes){n.status='idle';n.log=[];n.evidence='';n.children=[];n.suspect=false;n.versionId=null;n.elapsed=null;n.started=null}
 return g
}
function persist(){
 if(project==='trace')return
 try{localStorage.setItem('dp2.'+project,JSON.stringify(clean(clone(root))))}catch{}
 scheduleSessionSave()
}
function editable(){
 if(task||project==='trace'||project==='real'){hint(task?'请先停止当前运行，再编辑流程。':'当前图由排查或项目评价过程生成。');return false}
 return true
}
function edit(change,description){
 if(!editable())return
 try{
 const copy=clean(clone(root));change(copy);order(copy)
 if(copy.nodes.some(n=>!n.title.trim()||n.title.length>45)||new Set(copy.nodes.map(n=>n.title)).size!==copy.nodes.length)throw Error('请使用不重复的节点名称，最长 45 字。')
 history.push(root);future=[];root=copy;goLevel(0);persist();line(description+'。可撤销。');log(description);close()
 }catch(e){fail(e)}
}
function restore(src,dest){
 if(!editable()||!src.length)return hint('暂无可恢复的编辑')
 dest.push(root);root=src.pop();goLevel(0);persist()
}
$('undo').onclick=()=>restore(history,future);$('redo').onclick=()=>restore(future,history)
function addNode(title,kind,after,before,operation){
 const op=operation||({gate:'等待人工确认后继续',print:'打印上游的实际输出',note:'根据上游结果分析 '+title})[kind]
 return insertNode(node('user'+crypto.randomUUID().slice(0,8),kind,title,'上游输出',op,'节点记录'),after,before)
}
function insertNode(n,after,before){edit(g=>insert(g,n,after?.id,before?.id),'添加 '+n.title)}
function remove(n){
 if(!n)return hint('请指定当前流程中的节点')
 edit(g=>omit(g,n.id),'从流程移除 '+n.title+'，保留已有文件与版本')
}
function disconnect(a,b){edit(g=>{g.edges=g.edges.filter(e=>e[0]!==a.id||e[1]!==b.id)},'断开 '+a.title+' → '+b.title)}
function editDialog(n,after,before){
 if(!editable())return
 const p=modal(n?'编辑节点':'添加工作节点')
 const name=field(p,'名称',n?.title||'')
 const kind=n?null:choose(p,'执行方式',[['print','打印上游数据'],['gate','人工确认'],['note','调用模型分析']],'print')
 const op=field(p,n&&!n.id.startsWith('user')?'节点说明（不改变内置算法）':'处理指令或说明',n?.operation||'','area')
 let upstream
 if(!n&&!before&&root.nodes.length)upstream=choose(p,'插入到哪个节点之后',root.nodes.map(v=>[v.id,v.title]),after?.id||selected||root.nodes.at(-1).id)
 btn(el(p,'div','','wrap'),'保存',()=>{
 if(!name.value.trim())return name.focus()
 if(n)edit(g=>Object.assign(g.nodes.find(a=>a.id===n.id),{title:name.value.trim(),operation:op.value.trim()||n.operation}),'更新 '+n.title)
 else addNode(name.value.trim(),kind.value,upstream?root.nodes.find(x=>x.id===upstream.value):after,before,op.value.trim())
 },'primary')
 name.focus()
}
$('add').onclick=()=>editDialog()
function toggleBreak(n,off){
 if(!n)return hint('请选择断点位置')
 if(project==='real')return hint('真实项目评价目前支持停止，节点暂停尚未接入。')
 if(levels.at(-1)?.edge||levels.length&&project!=='trace')return hint('此层是执行证据，请在上层执行节点设置断点')
 n.breakpoint=off===undefined?!n.breakpoint:!off
 persist();render();line((n.breakpoint?'已设置断点　':'已取消断点　')+n.title)
}
function switchProject(key,fresh=false){
 if(task)return hint('请先停止当前任务。')
 if(project!=='trace')projects[project]=root
 project=key;history=[];future=[];traceResult=null
 root=fresh?chain([]):projects[key]
 if(!root&&key!=='trace')try{root=JSON.parse(localStorage.getItem('dp2.'+key));order(root)}catch{root=null}
 if(!root)root=key==='custom'?chain([]):key==='real'?realGraph():initial()
 goLevel(0);choices()
}
function tracePicker(){
 if(task)return
 const p=modal('选择故障记录')
 el(p,'p','教学记录使用同一条 300 ms 关灯要求。也可导入自己的同步采样或 CAN 联测文件。','caption')
 for(const [key,label] of Object.entries({input:'报文超时',parameter:'延迟参数偏差',feedback:'命令与灯具反馈不符',software:'控制输出异常',missing:'缺少关键记录',clear:'正常对照'}))menu(p,label,'教学样本　·　倒车灯',()=>setTrace(key,label))
 menu(p,'导入 JSON 记录','仅在本机分析',()=>$('file').click())
}
function setTrace(data,label,question=''){
 if(task)return
 try{traceData=getTrace(data);traceLabel=label;switchProject('trace');root=traceGraph(tracePlan(traceData,question).stages.map(s=>s.preview));goLevel(0);line('已载入'+label+'。输入故障现象，Agent 将自动定位并调试。');choices()}catch(e){fail(e)}
}
$('file').onchange=async()=>{
 const f=$('file').files[0];if(!f)return
 try{if(f.size>1000000)throw Error('记录需小于 1 MB');setTrace(JSON.parse(await f.text()),f.name)}catch(e){fail(e)}finally{$('file').value=''}
}
function headForm(){
 const p=modal('自动大灯 · 运行条件')
 const keys=Object.keys(defaultSpec)
 const fields=keys.map((k,i)=>field(p,['开灯照度上限 / lx','关灯照度下限 / lx','开灯持续时长 / ms','关灯持续时长 / ms'][i],spec[k],'number'))
 btn(el(p,'div','','wrap'),'应用参数',()=>{
 const values=fields.map(f=>f.valueAsNumber)
 if(values.some(v=>!Number.isInteger(v)||v<0||v>100000)||values[0]>=values[1])return el(p,'p','请输入 0 至 100000 的整数，开灯阈值须小于关灯阈值。','bad')
 spec=Object.fromEntries(keys.map((k,i)=>[k,values[i]]));close();line('已更新条件　'+JSON.stringify(spec))
 },'primary')
}
$('project').onclick=()=>{
 if(task)return hint('任务执行中')
 const p=modal('选择工作流')
 menu(p,'倒车灯控制','自然语言需求 · 生成控制器与测试',()=>switchProject('reverse'))
 menu(p,'自动大灯','照度、持续时长和失效处理',()=>{switchProject('headlight');headForm()})
 menu(p,'故障追溯','载入记录 · 分层定位 · 对照验证',tracePicker)
 menu(p,'真实项目 · 评价循环','读取项目 · 生成候选 · 逐维评价 · 反馈修订',()=>projectImport())
 menu(p,'自定义工作流','连接打印、模型分析和人工确认节点',()=>switchProject('custom'))
 menu(p,'工程版本','读取磁盘文件和版本差异',versionList)
}
function editorMode(){
 const p=modal('工程写入方式')
 menu(p,'自动启动 · 保留窗口','写入后保留专用窗口，方便检查文件。网页继续完成编译和验证。',()=>editorPreference(true))
 menu(p,'自动启动 · 自动返回','写入完成后请求关闭没有其他操作的专用窗口，返回工作流。',()=>editorPreference(false))
 menu(p,'本地文件模式','不打开 VS Code，由服务写入新工程并编译。',()=>{editor=false;choices()})
 menu(p,'VS Code 路径设置','配置本机 Code.exe 的位置。',editorConfigDialog)
}
async function editorConfigDialog(){
 const p=modal('VS Code 路径设置')
 const path=field(p,'Code.exe 完整路径','')
 path.setAttribute('aria-label','Code.exe 完整路径')
 path.placeholder='C:\\Program Files\\Microsoft VS Code\\Code.exe'
 path.disabled=true
 el(p,'p','留空时使用 DP_VSCODE_EXE 或自动查找常见安装位置。','caption')
 const status=el(p,'p','正在读取设置…','info')
 status.setAttribute('role','status')
 const describe=config=>config.executable?'当前使用：'+config.executable:'尚未找到 VS Code，请填写实际安装路径。'
 const save=btn(p,'保存路径',async()=>{
 try{
 save.disabled=true
 const config=await request('/editor/config',{path:path.value})
 path.value=config.path
 status.textContent='设置已保存。'+describe(config)
 }catch(e){status.textContent=e.message}
 finally{save.disabled=false}
 },'primary')
 save.disabled=true
 try{
 const config=await request('/editor/config')
 path.value=config.path
 status.textContent=describe(config)
 }catch(e){status.textContent=e.message}
 finally{path.disabled=false;save.disabled=false}
}
function reportChanges(snapshot,previous){
 const list=Object.entries(snapshot.files).map(([file,body])=>{
 const rows=diff(previous?.files[file],body)
 const plus=rows.filter(v=>v.mode==='ins'),minus=rows.filter(v=>v.mode==='del')
 const summary=plus.length+minus.length?'+'+plus.length+'  −'+minus.length:'未改动'
 const points=rows.filter(v=>v.mode).map(v=>(v.mode==='ins'?'+ ':'− ')+String(v.b||v.a).padStart(3)+' │ '+v.line)
 if(points.length)log((previous?'更新':'新建')+'　'+file+'　'+summary+'　'+snapshot.hashes[file].slice(0,10))
 if(previous&&file==='controller.js'&&points.length){
 line(file+'　'+previous.id.slice(0,8)+' → '+snapshot.id.slice(0,8),'差异')
 for(const l of points.slice(0,12))line(l,l.startsWith('+')?'新增':'移除',l.startsWith('+')?'':'bad')
 }
 return [file,previous?.id||'新建工程','磁盘读回与校验',summary,body]
 })
 return list
}
async function modelConfigDialog(){
 try{
 const config=await request('/model/config')
 const p=modal('Agent 与模型接入')
 const backend=choose(p,'Agent 实现',[['openai','研究 Agent'],['codex','原生 Codex CLI']],config.backend)
 const modelSource=choose(p,'模型接入',modelSources,config.modelSource)
 const api=el(p,'div')
 const url=field(api,'API 基础地址',config.baseURL)
 const model=field(api,'模型标识',config.model)
 const env=field(api,'密钥环境变量',config.apiKeyEnv)
 const key=field(api,'本次服务密钥（选填，关闭服务后清除）','','password')
 const codex=field(p,'Codex 可执行程序（codex 或 .exe 完整路径）',config.codexExecutable)
 const home=field(p,'Codex 配置目录（留空复用当前用户设置）',config.codexHome)
 const help=el(p,'p','','caption')
 function refreshAgent(){
 api.hidden=backend.value==='codex'&&modelSource.value==='company'
 help.textContent=api.hidden?'公司 API 使用 Codex 自己的配置和认证。保存后可直接在左侧终端验证。':
 backend.value==='codex'?'Codex 通过 Responses API 连接本地 Gemma。':'研究 Agent 通过 Chat Completions 接入选定的模型。'
 }
 function loadProfile(){
 const profile=config.profiles[modelSource.value]
 url.value=profile.baseURL;model.value=profile.model;env.value=profile.apiKeyEnv;key.value=''
 key.placeholder=modelSource.value===config.modelSource&&config.hasKey?'密钥已配置 · 不变请留空':'留空时使用所填的密钥环境变量'
 refreshAgent()
 }
 backend.onchange=refreshAgent
 modelSource.onchange=loadProfile
 loadProfile()
 const result=el(p,'p','','info')
 btn(p,'保存并检测',async()=>{
 try{
 const profile=api.hidden?{}:{baseURL:url.value,model:model.value,apiKeyEnv:env.value,...(key.value?{apiKey:key.value}:{})}
 const saved=await request('/model/config',{backend:backend.value,modelSource:modelSource.value,...profile,codexExecutable:codex.value,codexHome:home.value})
 Object.assign(config,saved)
 key.value=''
 modelBackend=saved.backend;activeModelSource=saved.modelSource
 modelLabel=saved.backend==='codex'?'Codex CLI':saved.model
 available=saved.reachable
 close();showTab('chat')
 mode='model';modeUI()
 result.textContent=saved.backend==='codex'?(available?'Codex CLI 已检测到，API 将在实际任务中验证。':'未检测到 Codex CLI，请核对可执行程序。'):(available?'模型接口已响应。':'未确认 /models 响应，若公司接口不提供模型列表，可尝试实际运行。')
 line('模型后端已更新 · '+modelLabel,'设置','muted')
 }catch(e){result.textContent=e.message}
 },'primary')
 btn(p,'测试已保存的后端',async()=>{
 try{
 result.textContent='正在进行一次简短的真实对话测试…'
 const r=await request('/model/test',{})
 available=r.ok;modeUI()
 result.textContent='收到实际回复 · '+r.answer
 }catch(e){result.textContent=e.message}
 })
 }catch(e){fail(e)}
}
function realGraph(iterations=realSelection?.iterations||2){
 const rows=[
 ['real-intake','start','理解真实项目','项目文件清单','归类输入、参考与上下文','已确认文件角色'],
 ['real-analysis','doc','需求分析','需求输入与上下文','生成独立候选需求分析','analysis.md'],
 ['real-architecture','arch','架构分析','需求与候选分析','生成候选架构与接口','architecture.md'],
 ['real-code','code','代码生成','候选需求与架构','生成独立候选源码','源码目录'],
 ['real-eval','test','差距评价','真实参考与候选','十维评分及双侧证据','差距百分比'],
 ...(iterations>1?[['real-feedback','note','反馈与修订','已核验差距','根据反馈再生成并复评','第二轮候选及同维对照']]:[]),
 ['real-report','end','评价报告','各轮结果','比较共同维度和覆盖率','报告与未满足项']
 ].map(v=>node(...v))
 return chain(rows)
}
async function projectImport(pathValue=''){
 if(task)return hint('请等当前任务结束后再导入项目。')
 const p=modal('选择真实项目')
 const path=field(p,'项目文件夹绝对路径',pathValue||realSelection?.path||'')
 const msg=el(p,'p','仅扫描所选项目内受支持的文本和源码。原项目资料保持只读，生成及评价产物保存到当前工作区。','caption')
 const actions=el(p,'div','','wrap')
 btn(actions,'教学项目',async()=>{try{path.value=(await request('/project/demo')).path}catch(e){msg.textContent=e.message}})
 btn(actions,'浏览…',async()=>{try{const r=await request('/browse',{});if(r.path)path.value=r.path}catch(e){msg.textContent=e.message}})
 btn(actions,'扫描文件并建议角色',async()=>{
 try{
 msg.textContent='正在扫描该项目的受支持文件…'
 const data=await request('/project/inspect',{path:path.value.trim()})
 const view=modal('确认真实项目资料角色',true)
 el(view,'div',data.path,'caption')
 el(view,'p','已发现 '+data.files.length+' 个受支持文件。首轮生成只使用需求与上下文，Ground Truth 留到评价阶段。请确认角色；运行时将把确认的资料发送到当前模型后端。','caption')
 const list=el(view,'div','','project-role-list')
 const roles={},fields={}
 for(const file of data.files){
 const r=el(list,'div','','project-role')
 const label=el(r,'div');el(label,'b',file.path);el(label,'div',file.reason||'','caption')
 const select=el(r,'select')
 for(const [key,value] of [['requirements','输入需求'],['reference','Ground Truth'],['context','允许的上下文'],['ignore','忽略']])el(select,'option',value).value=key
 select.value=data.roles[file.path]||'ignore';fields[file.path]=select
 }
 const goal=field(view,'开发与评价目标','根据已确认需求生成需求分析、架构和候选代码，并与参考资料逐维评价。','area')
 const iter=choose(view,'反馈循环',[['1','首轮生成 + 评价'],['2','首轮评价 + 针对性修订 + 复评']],'2')
 const notice=el(view,'p','','caption')
 btn(view,'建立项目工作流',()=>{
 for(const [name,select] of Object.entries(fields))roles[name]=select.value
 if(!Object.values(roles).includes('requirements')||!Object.values(roles).includes('reference')){
 notice.textContent='请至少确认一份输入需求和一份 Ground Truth 文件。';return
 }
 realSelection={path:data.path,roles,goal:goal.value.trim(),iterations:Number(iter.value),files:data.files.map(f=>({path:f.path,sha256:f.sha256}))}
 realReport=null;switchProject('real');root=realGraph(realSelection.iterations)
 close();goLevel(0);choices()
 line('已建立真实项目评价流程 · '+data.path,'项目')
 scheduleSessionSave()
 },'primary')
 }catch(e){msg.textContent=e.message}
 },'primary')
}
function projectLink(id,round,file,label=file){return {projectId:id,round,file,line:1,label}}
function projectEvidence(e){
 const lines=e.startLine?' · 第 '+e.startLine+(e.endLine&&e.endLine!==e.startLine?'–'+e.endLine:'')+' 行':''
 const role=e.sourceRole==='requirements'?'需求原文':e.side==='reference'?'参考原文':'候选原文'
 return role+' · '+e.path+lines+'\n'+e.quote
}
function projectScoreLabel(round){return round.coveragePercent===100?'AI 静态匹配度':'已评分项静态匹配度'}
function showProjectReport(report){
 const p=modal('Ground Truth 差距分析',true)
 el(p,'div',report.directory,'caption')
 const score=value=>value==null?'未评分':value+'%'
 el(p,'p','以下分数表示 AI 对文档和代码原文的静态评价。当前真实项目模式尚未运行功能测试。','info')
 for(const round of report.rounds){
 el(p,'h3','第 '+round.round+' 轮 · '+projectScoreLabel(round)+' '+score(round.scorePercent)+' · 差距 '+score(round.gapPercent)+' · 评价覆盖率 '+round.coveragePercent+'%')
 const table=el(p,'table','','evaluation-table'),head=el(table,'tr')
 for(const title of ['评价维度','匹配 / 10','差距','依据'])el(head,'th',title)
 for(const d of round.dimensions){
 const row=el(table,'tr');el(row,'td',d.title);el(row,'td',d.score==null?'未知':String(d.score))
 el(row,'td',score(d.gapPercent))
 const cell=el(row,'td');el(cell,'div',d.score==null?(d.note||'证据不足'):(d.reason||d.note||'已评价'))
 if(d.score==null&&d.reason)el(cell,'div',d.reason,'caption')
 if(d.reviewAdjustments?.length){
 el(cell,'div','初评 '+d.broadScore+'/10，代码路径审查调整至 '+d.score+'/10。','caption')
 for(const a of d.reviewAdjustments)el(cell,'div',a.scenario+' · '+a.reason,'info')
 }
 if(d.evidence?.length){
 const extra=el(cell,'details');el(extra,'summary','核对原文证据')
 for(const e of d.evidence)el(extra,'pre',projectEvidence(e),'info')
 }
 }
 if(round.behaviorReview){
 const review=round.behaviorReview
 el(p,'h4','独立代码路径审查 · '+review.validCounterexamples+' 个模型反例 · 功能测试未运行')
 el(p,'p',review.reason||'静态审查未完成。','caption')
 for(const c of review.checks||[]){
 const detail=el(p,'details');el(detail,'summary',(c.verdict==='contradiction'?'疑似差异':c.verdict==='consistent'?'静态一致':'待证实')+' · '+c.scenario)
 el(detail,'p','预期 '+c.expected);el(detail,'p','模型推断 '+c.actual);el(detail,'p',c.reason)
 for(const t of c.trace||[])el(detail,'pre',projectEvidence(t.evidence)+'\n'+t.effect,'info')
 for(const e of c.referenceEvidence||[])el(detail,'pre',projectEvidence(e),'info')
 }
 }
 const files=el(p,'div','','wrap')
 for(const item of round.files)btn(files,item.path+' ↗',()=>openRef(report.id,projectLink(report.id,round.round,item.path)))
 }
 if(report.comparison)el(p,'p','共同已评分维度 '+report.comparison.commonDimensions.length+' 项，匹配度变化 '+(report.comparison.scoreDeltaPercent==null?'不可比较':report.comparison.scoreDeltaPercent+' 个百分点')+'，覆盖率变化 '+report.comparison.coverageDeltaPercent+' 个百分点。','info')
 if(report.stopReason)el(p,'p',report.stopReason,'info')
 for(const note of report.limitations||[])el(p,'p',note,'caption')
 btn(p,'打开完整报告 ↗',()=>openRef(report.id,projectLink(report.id,0,report.reportFile||'report.json'))) 
}
async function runRealProject(text){
 if(!realSelection){await projectImport();return}
 if(mode==='offline')throw Error('真实项目候选生成和评价需要模型。请在模型设置中选择 OpenAI 兼容 API 或 Codex。')
 realReport=null;root=realGraph(realSelection.iterations);goLevel(0)
 const byId=id=>root.nodes.find(n=>n.id===id)
 function begin(n,description){if(!n)return;n.status='running';n.started=performance.now();n.log=[description];n.evidence=description;render()}
 function complete(n,description,status='ok'){
 if(!n)return
 n.status=status;n.elapsed=n.started==null?0:performance.now()-n.started;n.evidence=description||n.evidence
 n.log??=[];n.log.push(description||status);render()
 }
 begin(byId('real-intake'),'核对已确认的文件角色和范围')
 const stages={analysis:'real-analysis',architecture:'real-architecture',code:'real-code',evaluate:'real-eval'}
 const feedback=byId('real-feedback')
 if(feedback)feedback.children=[['analysis','需求分析修订','需求及反馈'],['architecture','架构修订','本轮候选需求'],['code','代码修订','本轮候选架构'],['evaluate','同维度复评','参考与本轮候选']].map(([id,title,input])=>node('round2-'+id,'trace',title,input,'根据证据执行','待验证'))
 let activeNode=null
 try{
 await stream('/project/run',{path:realSelection.path,roles:realSelection.roles,iterations:realSelection.iterations,goal:text||realSelection.goal,mode},event=>{
 if(event.type==='projectProgress'){
 const {stage,round,message}=event;line(message,'Agent','muted')
 if(stage==='generate'){
 complete(byId('real-intake'),'确认项目输入与参考资料范围')
 if(round===2){begin(feedback,'根据首轮可核验反馈修订');goLevel(0);drill(feedback)}
 }
 if(Object.hasOwn(stages,stage)){
 if(activeNode&&activeNode.status==='running')complete(activeNode,'本阶段输出已保存')
 activeNode=round===1?byId(stages[stage]):feedback?.children.find(n=>n.id==='round2-'+stage)
 begin(activeNode,message)
 }
 if(stage==='scored'){
 complete(activeNode,message);activeNode=null
 if(round===2)complete(feedback,message)
 }
 if(stage==='stopped'){complete(feedback,message,'unknown');activeNode=null}
 }
 if(event.type==='projectResult'){
 realReport=event.report
 goLevel(0)
 for(const round of realReport.rounds){
 const get=stage=>round.round===1?byId(stages[stage]):feedback?.children.find(n=>n.id==='round2-'+stage)
 for(const stage of ['analysis','architecture','code']){
 const n=get(stage)
 const items=round.files.filter(f=>stage==='code'?f.path.startsWith('source/'):f.path===stage+'.md')
 if(n&&items.length){
 const inputFiles=stage==='architecture'?['analysis.md']:stage==='code'?['analysis.md','architecture.md']:[]
 n.projectFiles={input:inputFiles.map(file=>projectLink(realReport.id,round.round,file)),output:items.map(f=>projectLink(realReport.id,round.round,f.path))}
 }
 }
 const evalNode=get('evaluate')
 if(evalNode){
 evalNode.projectFiles={input:round.files.filter(f=>f.path==='analysis.md'||f.path==='architecture.md'||f.path.startsWith('source/')).map(f=>projectLink(realReport.id,round.round,f.path)),output:[projectLink(realReport.id,0,realReport.reportFile||'report.json','完整差距报告')]}
 evalNode.output=round.scorePercent==null?'证据不足 · 覆盖 '+round.coveragePercent+'%':projectScoreLabel(round)+' '+round.scorePercent+'% · 覆盖 '+round.coveragePercent+'%'
 evalNode.children=round.dimensions.map(d=>({...node('dim'+round.round+'-'+d.id,'trace',d.title,'参考资料与候选','双侧原文证据校验',d.score==null?'未评分':d.score+'/10'),status:d.score==null?'unknown':d.score>=8?'ok':'warn',evidence:[d.note,d.reason,...(d.reviewAdjustments||[]).map(a=>a.scenario+' · '+a.reason),...(d.evidence||[]).map(projectEvidence)].filter(Boolean).join('\n')}))
 }
 }
 const end=byId('real-report')
 end.projectFiles={input:[],output:[projectLink(realReport.id,0,realReport.reportFile||'report.json','完整差距报告')]}
 end.output='评价报告已保存'
 complete(end,'报告 '+realReport.directory)
 inspect(end)
 const last=realReport.rounds.at(-1)
 line(last.scorePercent==null?'当前资料不足以给出可靠分数，报告列出了需补充的证据。':'评价完成 · '+projectScoreLabel(last)+' '+last.scorePercent+'% · 差距 '+last.gapPercent+'% · 评价覆盖 '+last.coveragePercent+'%')
 speakReply(last.scorePercent==null?'评价已完成，当前证据不足以评分。':'评价完成，已生成逐项差距分析报告。')
 const savedReport=realReport
 btn($('chat'),'打开评价报告 ↗',()=>showProjectReport(savedReport),'plain')
 }
 })
 if(!realReport)throw Error('没有收到完整的评价结果。')
 }catch(e){if(activeNode)complete(activeNode,e.message,'error');throw e}
 finally{scheduleSessionSave()}
}
let priorTerminalHeight='',nativeTerminalHeight=''
function modeUI(){
 const native=mode==='model'&&modelBackend==='codex'
 const label=mode==='offline'?'离线规则':native?'Codex':'研究 Agent'
 $('mode').querySelector('span').textContent=label
 $('agentLabel').textContent=native?'Codex 终端':label
 if(native!==$('terminal').classList.contains('native-mode')){
 const style=document.body.style
 if(native){
 priorTerminalHeight=style.getPropertyValue('--terminal')
 style.setProperty('--terminal',nativeTerminalHeight||'min(76dvh, 720px)')
 }else{
 nativeTerminalHeight=style.getPropertyValue('--terminal')
 if(priorTerminalHeight)style.setProperty('--terminal',priorTerminalHeight)
 else style.removeProperty('--terminal')
 }
 }
 $('terminal').classList.toggle('native-mode',native)
 const key=native?activeModelSource:''
 if(key!==terminalMountKey){showTab('chat');mountTerminal(key)}
 $('mode').classList.toggle('live',mode==='model')
}
$('mode').onclick=()=>{
 if(task)return
 const p=modal('执行方式')
 el(p,'p','当前状态　'+$('mode').querySelector('span').textContent,'caption')
 menu(p,'Agent 与模型接入','选择研究 Agent 或原生 Codex，以及本地 Gemma 或公司 API。',modelConfigDialog)
 menu(p,'离线规则','不调用模型。仅使用已验证的确定性规则。',()=>{mode='offline';modeUI()})
}
$('help').onclick=()=>{
 const p=modal('操作指南')
 el(p,'pre','1. 拖动画布或卡片，滚轮缩放。点击节点查看输入、处理和输出。点击连线检查交接数据。\n\n2. 试着说“在架构设计后添加打印参数”“给代码实现设置断点”“列出节点”“把打印参数改名为接口记录”“移除接口记录”。编辑可撤销。\n\n3. 输入“创建工作流：读取目标 → 分析风险 → 人工确认”，建立自定义链。模型分析需要开启模型模式。\n\n4. 选择故障追溯，导入记录或用教学案例，点击展开逐层核对时间点。\n\n5. 开发会新建独立工程，由 VS Code 保存后用 Zig 编译 C99。仅主机验证，未连接真实车辆。')
}
async function request(path,body,signal){
 const headers=path==='/workspace'||path==='/browse'?{}:{'x-flow-workspace':workspaceKey}
 const r=await fetch(path,body===undefined?{signal,headers}:{method:'POST',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify(body),signal})
 const text=await r.text()
 let v
 try{v=JSON.parse(text)}catch{throw Error(text||'服务未响应')}
 if(!r.ok)throw Error(v.message||text)
 return v
}
async function stream(path,body,handler){
 const r=await fetch(path,{method:'POST',headers:{'Content-Type':'application/json','x-flow-workspace':workspaceKey},body:JSON.stringify(body),signal:task.signal})
 if(!r.ok)throw Error(await r.text())
 const reader=r.body.pipeThrough(new TextDecoderStream()).getReader()
 let rest=''
 while(true){
 const {value,done}=await reader.read()
 if(done)break
 rest+=value
 const lines=rest.split('\n');rest=lines.pop()
 for(const str of lines.filter(Boolean)){
 const e=JSON.parse(str)
 if(e.type==='error'||e.type==='clarify'){if(e.choices?.length)fill(e.choices[0]);throw Error(e.message)}
 await handler(e)
 }
 }
 if(rest.trim())throw Error('服务输出中断')
}
async function versionList(){
 try{
 const rows=await request('/history')
 const p=modal('工作区 · 磁盘版本')
 if(!rows.length)el(p,'p','运行开发工作流后，这里会列出真实工程文件。')
 for(const r of rows)menu(p,names[r.project]+'　'+r.id.slice(0,8),new Date(r.createdAt).toLocaleString()+'　'+r.text,()=>files(r.id))
 }catch(e){fail(e)}
}
async function files(id){
 try{
 const data=await request('/snapshot/'+id)
 const prev=data.previous?await request('/snapshot/'+data.previous):null
 const p=modal(names[data.project]+'　/　'+id.slice(0,8),true)
 el(p,'div',data.directory,'caption')
 const toolbar=el(p,'div','','wrap')
 let active='controller.js',showDiff=true
 const box=el(p,'div','','editor'),tree=el(box,'nav'),code=el(box,'pre')
 const renderFile=()=>{
 tree.replaceChildren();code.replaceChildren()
 for(const name in data.files){
 const b=btn(tree,name,()=>{active=name;renderFile()},active===name?'on':'')
 if(prev?.files[name]!==data.files[name])b.title=prev?'内容已改变':'新增文件'
 }
 const lines=showDiff?diff(prev?.files[active],data.files[active]):diff(data.files[active],data.files[active])
 for(const l of lines){const row=el(code,'div','',l.mode);el(row,'span',String(l.b||l.a).padStart(4)+'  '+(l.mode==='del'?'−':l.mode==='ins'?'+':' ')+' ');row.append(document.createTextNode(l.line||' '))}
 code.scrollTop=0
 }
 btn(toolbar,prev?'与 '+prev.id.slice(0,8)+' 比较':'新增内容',()=>{showDiff=true;renderFile()})
 btn(toolbar,'当前文件',()=>{showDiff=false;renderFile()})
 btn(toolbar,'在 VS Code 打开 ↗',()=>openRef(id,{file:active,line:1}))
 btn(toolbar,'下载文件',()=>download(active,data.files[active]))
 if(!task)btn(toolbar,'以此版本继续开发',()=>{
 versions[data.project]=data;if(data.spec)spec=data.spec;else lastText='退出倒挡后延迟 '+data.delay+' 毫秒关灯'
 close();switchProject(data.project);clean(root);bindSnapshot(data);render();line('后续开发将以 '+id.slice(0,8)+' 为基线。')
 },'primary')
 renderFile()
 }catch(e){fail(e)}
}
function download(name,text){
 const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([text],{type:'text/plain;charset=utf-8'}));a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000)
}
$('save').onclick=()=>download('DomainPilot-'+project+'-'+Date.now()+'.json',JSON.stringify({project,root,version:versions[project]?.id,traceResult,logs:$('logs').innerText},null,2))
function controls(){
 $('run').innerHTML=icon(task?'x':'play')+'<span>'+(task?'停止':'运行工作流')+'</span>'
 $('pause').hidden=!task||project==='real';$('pause').textContent=waiting?'继续':willPause?'取消暂停':'暂停'
 choices()
}
function stop(){task?.abort();waiting?.()}
function resume(){willPause=false;waiting?.()}
$('pause').onclick=()=>{if(waiting)resume();else willPause=!willPause;controls()}
async function checkpoint(n,force=false){
 task.signal.throwIfAborted()
 if(force||n.breakpoint||willPause){
 willPause=false;n.status='paused'
 line('已暂停在「'+n.title+'」。'+(force?'请核对上游结果并确认。':'输入“继续”或点击继续执行。'))
 log('暂停　'+n.title);render()
 await new Promise(resolve=>{waiting=resolve;controls()})
 waiting=null;controls();task.signal.throwIfAborted()
 }
}
async function start(n,force=false){
 await checkpoint(n,force);n.status='running'
 const action=project==='trace'?n.operation:method(n)
 n.log=[new Date().toLocaleTimeString()+'　'+action];log('开始　'+n.title+' · '+action);render()
 n.started=performance.now()
}
function done(n,text,s='ok'){
 n.elapsed=performance.now()-n.started
 const summary=n.title+' · '+duration(n.elapsed)
 n.log.push(summary)
 if(root.nodes.includes(n)){
 if(single)willPause=true
 if(project!=='trace')line(summary,s==='ok'?'完成':status(s),'muted')
 }
 n.status=s;n.evidence=String(text??'');n.log??=[];n.log.push(new Date().toLocaleTimeString()+'　'+status(s));log(status(s)+'　'+summary);render()
}
function evidence(n,items){
 n.children=items.map(([title,input,operation,output,details,status],i)=>({...node(n.id+'_'+i,n.kind,title,input,operation,output),status:status||'ok',evidence:details||output}))
}
async function chat(text,context,{workspaceTools=false,changeDraftId}={}){
 const localDirectory=workspaceTools&&directoryQuery(text)
 const localFile=workspaceTools&&emptyFileRequest(text)
 if(mode==='offline'&&!localDirectory&&!localFile)throw Error('这条指令需要模型。请在终端右上角切换到已配置的模型。')
 const b=line('',localDirectory?'本机目录':localFile?'本机文件':modelLabel)
 const progress=localDirectory||localFile?null:el($('chat'),'p','正在发出请求…','muted')
 progress?.setAttribute('role','status')
 $('chat').scrollTop=$('chat').scrollHeight
 const turn=voiceTurn
 const readAloud=voiceReading&&voiceController&&!voiceSpeaking
 let speechDraft=''
 if(readAloud)voiceController.interrupt()
 function flushSpeech(final=false){
 if(!readAloud||voiceTurn!==turn||voiceSpeaking)return
 if(!final&&(speechDraft.match(/```/g)||[]).length%2)return
 const clause=!speechDraft.includes('```')&&speechDraft.match(/^.{3,23}?[，：,。！？!?；;]/u)
 const length=final?speechDraft.length:clause?clause[0].length:
   speechDraft.length>=24&&!speechDraft.includes('```')?Array.from(speechDraft).slice(0,24).join('').length:speechChunkLength(speechDraft,final)
 if(length){queueSpeech(speechDraft.slice(0,length));speechDraft=speechDraft.slice(length)}
 }
 const projectPath=workspaceTools&&project==='real'?realSelection?.path:undefined
 try{await stream('/chat',{text,context,spoken:!!readAloud,workspaceTools,changeDraftId,projectPath},e=>{
 if(e.type==='progress'&&progress)progress.textContent=e.message
 if(e.type==='tool'){
 const names={list_workspace_versions:'查询工程版本',get_workspace_build_results:'查询编译结果',
   list_local_files:'浏览本机目录',read_local_file:'读取本机文件',create_local_draft:'创建本机代码草稿',create_local_file:'新建本机文件',
   list_draft_files:'列出副本文件',read_draft_file:'读取副本文件',write_draft_file:'写入副本文件',
   replace_draft_text:'修改副本内容',request_draft_delete:'申请删除副本文件',request_draft_move:'申请移动副本文件'}
 log((names[e.name]||e.name)+(e.ok?' · 完成':' · 未完成'),e.ok?'':'bad')
 if(progress)progress.textContent='工具调用已返回，正在等待模型继续…'
 }
 if(e.type==='token'){
 progress?.remove()
 b.textContent+=e.token;$('chat').scrollTop=$('chat').scrollHeight
 if(readAloud&&turn===voiceTurn){speechDraft+=e.token;flushSpeech()}
 }
 })}finally{progress?.remove()}
 if(!b.textContent)throw Error('模型没有返回内容。')
 recent.push(['Agent',b.textContent.slice(0,500)]);if(recent.length>10)recent.shift()
 scheduleSessionSave()
 flushSpeech(true)
 return b.textContent
}
function plan(g){line('执行计划\n'+order(g).map((n,i)=>(i+1)+'. '+n.title+'　'+n.operation).join('\n'))}
async function execute(text){
 const g=root,head=project==='headlight'
 requireFlow(g);clean(g);goLevel(0)
 const sequence=order(g)
 line(sequence.map((n,i)=>(i+1)+'. '+n.title).join(' → '),'计划','muted')
 let docs,source,ticket,delay,version,artifact,editing,compile,previous=versions[project],currentNode
 const body={text,mode,spec,base:previous?head?{source:previous.source,spec:previous.spec}:{source:previous.source,version:previous.version||1,text:previous.text,delay:previous.delay}:null}
 if(previous){
 const data=await request('/snapshot/'+previous.id)
 body.base.source=data.source
 line('读取基线　'+previous.id+' / controller.js','读取','muted')
 }
 const record=e=>{
 if(e.type==='process'){docs=e.docs.map((d,i)=>({...d,title:d.title||['目标分解','需求文档','需求分析','架构分析','硬件接口','软件实现','单元测试','集成台架','版本集成','实车测试','发布'][i]}));delay=e.delay;version=e.version}
 if(e.type==='review')ticket=e.ticket
 }
 const cleanText=s=>s.replace(/\r\n?/g,'\n')
 const inputs=()=>({text:cleanText(text),docs:docs.map(d=>({title:d.title,body:cleanText(d.body)}))})
 const staged={}
 const normalTitle='DomainPilot · 工作流'
 let returnMarker
 async function ensureEditor(n){
 if(!editor||editing)return
 task.signal.throwIfAborted()
 if(!keepEditor){
 returnMarker=crypto.randomUUID().replaceAll('-','')
 document.title=normalTitle+' · '+returnMarker
 }
 line('启动 VS Code…','执行','muted')
 // Keep the start reply so a stop requested during launch can still finish this session.
 editing=await request('/editor/start',{text:cleanText(text),staged:true,returnMarker})
 task.signal.throwIfAborted()
 if(editing.activationRequested===false)line(editing.raisedWithoutFocus?'已请求将 VS Code 显示在窗口最上层。':'Windows 未确认 VS Code 位于前台。','编辑器',editing.raisedWithoutFocus?'muted':'bad')
 else recordAction(n,editing.activationMethod==='handoff'?'VS Code 已就绪 · 确认前台':'VS Code 已就绪')
 }
 async function saveDoc(n,file){
 if(!editing)return
 const saved=await request('/editor/stage',{id:editing.id,file,...inputs()},task.signal)
 staged[file]=saved.content
 bindSnapshot({id:editing.id,text,docs,files:staged})
 recordAction(n,'保存并核对 '+file+' · '+saved.bytes+' B')
 render()
 }
 async function writeSection(n){
 const [file,parts,question]={
 doc:['analysis.md',[2],'说明需求变化、关键边界和待确认项'],
 arch:['architecture.md',[3,4],'依据需求分析，说明信号从输入到输出的模块职责、接口和异常处理'],
 spec:['acceptance.md',[1],'列出可实测的通过条件和失败条件'],
 case:['verification.md',[6],'依据验收条件给出边界用例的输入、操作和预期结果']
 }[n.kind]
 await ensureEditor(n)
 if(editing&&!staged['request.md'])await saveDoc(n,'request.md')
 const section=docs[parts.at(-1)]
 const heading=n.kind==='doc'?'模型评审意见（待确认）':'工程建议（待确认）'
 const base=parts.map(i=>'# '+docs[i].title+'\n\n'+cleanText(docs[i].body)).join('\n\n')
 const prefix=base+(mode==='model'?'\n\n'+(n.kind==='doc'?'# ':'## ')+heading+'\n\n':'')
 const push=content=>request('/editor/draft',{id:editing.id,file,content},task.signal)
 if(editing)await push(prefix)
 if(mode==='model'){
 let note='',flushed=0
 const context={需求:text,参数:head?spec:{delay},上版:previous?.spec??previous?.delay??'首次开发',本节:base.slice(0,2400)}
 if(n.kind!=='doc')context.需求分析=(staged['analysis.md']||docs[2].body).slice(-1500)
 if(n.kind==='case')context.验收标准=(staged['acceptance.md']||docs[1].body).slice(-1500)
 await stream('/chat',{text:question+'。仅写三条简洁的中文工程建议，限180字。沿用已给定参数，不编造接口编号、阈值或实测结果，不写开场白。',context},async e=>{
 if(e.type!=='token')return
 note+=e.token
 if(editing&&note.length-flushed>=16&&!note.endsWith('\r')){
 await push(prefix+cleanText(note));flushed=note.length
 }
 })
 if(!note.trim())throw Error('模型没有返回'+n.title+'内容')
 if(n.kind==='doc')docs[11]={title:heading,body:cleanText(note),output:'评审草案'}
 else section.body=cleanText(section.body)+'\n\n## '+heading+'\n\n'+cleanText(note)
 recordAction(n,'模型返回 '+note.length+' 字符')
 }
 await saveDoc(n,file)
 }
 const finish=async()=>{
 try{
 if(!editing)return
 const id=editing.id;editing=null
 const result=await request('/editor/finish',{id,keepOpen:keepEditor})
 line(result.message,'编辑器','muted')
 if(!keepEditor){
 if(result.returnRequested===true)log('已确认返回原工作流窗口')
 else if(typeof document.hasFocus==='function'&&document.hasFocus())log('控制台已恢复前台焦点')
 else if(typeof window.focus==='function')window.focus()
 if(result.returnRequested===false)line('Windows 未确认网页已恢复前台。','编辑器','muted')
 }
 }catch(e){line('VS Code 会话关闭未确认 · '+e.message,'编辑器','bad')}
 finally{if(returnMarker)document.title=normalTitle}
 }
 try{
 for(const n of sequence){
 currentNode=n
 await start(n,n.kind==='gate')
 const upstream=g.edges.filter(e=>e[1]===n.id).map(([a])=>g.nodes.find(x=>x.id===a))
 const prior=upstream.map(a=>a.title+'\n'+a.evidence).join('\n')||text
 if(n.kind==='start'){
 const next=sequence[sequence.indexOf(n)+1]
 const prepareInParallel=editor&&next?.kind==='doc'&&!next.breakpoint&&!single&&!willPause
 if(prepareInParallel){
 const results=await Promise.allSettled([ensureEditor(n),stream(head?'/headlight/run':'/run',{...body,review:true},record)])
 const failed=results.find(r=>r.status==='rejected')
 if(failed)throw failed.reason
 }else await stream(head?'/headlight/run':'/run',{...body,review:true},record)
 if(!docs?.length||!head&&!ticket)throw Error('需求没有通过审阅，未进入实现。')
 recordAction(n,'已解析 · '+(head?JSON.stringify(spec):delay+' ms'))
 evidence(n,[['输入原文','用户','记录需求',text],['参数检查',text,'确认执行范围',head?JSON.stringify(spec):delay+' ms']])
 done(n,text+'\n'+(head?JSON.stringify(spec):'退出延迟 '+delay+' ms'))
 }else if(['doc','spec','arch','case'].includes(n.kind)){
 await writeSection(n)
 const indices={doc:docs[11]?[0,1,2,11]:[0,1,2],spec:[1],arch:[3,4],case:[6]}[n.kind]
 const sections=indices.map(i=>docs[i])
 evidence(n,sections.map(d=>[d.title,d.input||n.input,d.constraint||d.goal||n.operation,d.output||n.output,d.body]))
 done(n,sections.map(d=>d.body).join('\n\n'))
 }else if(n.kind==='code'){
 const input=inputs()
 if(editing)await saveDoc(n,'requirements.md')
 const attempts=[]
 await stream(head?'/headlight/run':'/run',{...body,ticket},e=>{
 if(e.type==='coding')attempts.push(e.attempt)
 if(e.type==='failed'){line(e.step?.note||e.feedback,'复测','bad');log(e.feedback)}
 if(e.type==='regression')log('旧版复测　'+(e.passed?'满足新要求':'检测到差异'))
 if(e.type==='done'||e.type==='headDone')source=e.source
 })
 if(!source)throw Error('没有取得通过验证的控制器源码。')
 recordAction(n,'取得通过验证的 controller.js · '+source.length+' 字符'+(attempts.length?' · 生成 '+attempts.length+' 次':''))
 line('保存并核对 controller.js、lamp.c、lamp.h 和测试文件…','执行','muted')
 const written=await request('/snapshot',{...input,project,source,delay,spec,previous:previous?.id||null,editorId:editing?.id},task.signal)
 artifact=await request('/snapshot/'+written.id)
 recordAction(n,'已保存并校验 '+Object.keys(artifact.files).length+' 份文件 · '+artifact.directory)
 await finish()
 artifact.version=version
 bindSnapshot(artifact)
 const changes=reportChanges(artifact,previous)
 evidence(n,changes)
 for(const c of n.children){c.file=c.title;c.versionId=artifact.id}
 line('已校验 '+changes.length+' 份文件 · '+artifact.id.slice(0,8),'文件')
 btn($('chat'),'查看实际文件与差异 ↗',()=>files(artifact.id),'plain');$('chat').scrollTop=$('chat').scrollHeight
 done(n,'版本 '+artifact.id+'\n'+source)
 }else if(n.kind==='test'){
 if(!artifact)throw Error('缺少实际工程版本。')
 n.versionId=artifact.id
 const v=head?verifyHeadlight(artifact.source,spec):verify(artifact.source,delay)
 if(!v.passed)throw Error('独立复测未通过。')
 recordAction(n,'独立软件复测通过 '+v.tests.length+' 项')
 line('zig cc -std=c99 … lamp.c test_lamp.c → test_lamp.exe','执行','muted')
 compile=await request('/compile',{id:artifact.id},task.signal)
 recordAction(n,(compile.command||'主机编译')+' · '+(compile.stdout||compile.message))
 line(compile.command+'\n'+(compile.stdout||compile.message),'编译',compile.status==='passed'?'':'bad')
 evidence(n,[...v.tests.map(t=>[t.name,'场景输入','对比预期与实际','通过',JSON.stringify(t,null,2)]),['主机编译',artifact.id,compile.command||'Zig C99',compile.stdout||compile.message,JSON.stringify(compile,null,2),compile.status==='passed'?'ok':'error']])
 if(compile.status!=='passed')throw Error(compile.message||'编译未通过。')
 versions[project]=artifact
 done(n,compile.stdout+'\n'+compile.command+'\n构建目录　'+basePath+'/builds/'+compile.build)
 }else if(n.kind==='end'){
 n.versionId=artifact.id
 evidence(n,[['软件验证',artifact.id,'核对测试报告',compile.stdout],...docs.slice(7,11).map(d=>[d.title,d.input||'实物条件','待验证',d.output||'需要外部证据',d.body,'unknown'])])
 done(n,'主机软件测试通过。台架、实车与正式发布尚无证据。','unknown')
 line('工程 '+artifact.id.slice(0,8)+' 已保存，主机测试通过。台架和实车仍待验证。')
 speakReply('工程已保存，主机软件测试通过。台架和实车验证还需要实际设备。')
 }else if(n.kind==='note'){
 done(n,await chat(n.operation,{input:prior.slice(0,6000),goal:text}))
 }else{
 line(n.title+'\n'+prior.slice(0,900),n.kind==='print'?'打印':'确认')
 done(n,prior.slice(0,12000))
 }
 }
 }catch(e){if(currentNode){currentNode.status=e.name==='AbortError'?'unknown':'error';currentNode.evidence=e.message;render()}throw e}
 finally{await finish()}
}
function collect(list){return list.flatMap(n=>[n,...collect(n.children||[])])}
function focusFault(){
 if(!traceResult)return
 goLevel(0)
 for(const id of traceResult.focus){
 const n=lookup(id)
 if(!n)break
 if(id===traceResult.focus.at(-1)||!n.children.length){inspect(n);break}
 drill(n)
 }
}
async function investigate(text){
 const prior=collect(root.nodes)
 const began=performance.now()
 const plan=tracePlan(traceData,text)
 traceResult={...plan,steps:[]}
 const stages=plan.stages.filter(s=>s.preview.id!=='experiment')
 const compare=plan.stages.find(s=>s.preview.id==='experiment')
 const debugPreview=node('debug','trace','代码断点排查','异常区间','定位源码 → 设置断点 → 重放输入','等待排查')
 const conclusionPreview=node('conclusion','trace','分析与结论','全部执行证据','核对首次异常、重放与证据边界','等待分析')
 const hasPoint=Number.isSafeInteger(plan.pointMs)
 const previews=[...stages.map(s=>s.preview),...(hasPoint?[debugPreview,compare?.preview].filter(Boolean):[]),conclusionPreview]
 root=traceGraph(previews.map(n=>({...n,children:[]})))
 for(const n of root.nodes)n.breakpoint=Boolean(prior.find(a=>a.id===n.id)?.breakpoint)
 goLevel(0)
 line('当前记录　'+traceLabel+'\n'+root.nodes.map((n,i)=>(i+1)+'. '+n.title).join('\n'),'计划')
 log('已核对时间线 '+duration(performance.now()-began)+(hasPoint?' · '+plan.pointMs+' ms':' · 缺少目标采样'))
 function locate(id){return root.nodes.find(n=>n.id===id)}
 async function applyStage(stage){
 const n=locate(stage.preview.id)
 goLevel(0);await start(n)
 const result=stage.run()
 n.input=result.input;n.operation=result.operation;n.output=result.output;n.verdict=result.status
 n.children=traceGraph(result.children||[]).nodes
 for(const c of collect(n.children)){
 c.status=c.verdict;c.suspect=plan.focus.includes(c.id)&&c.verdict!=='ok'
 c.breakpoint=Boolean(prior.find(a=>a.id===c.id)?.breakpoint)
 }
 n.suspect=plan.focus.includes(n.id)&&result.status!=='ok'
 traceResult.steps.push(result)
 done(n,result.evidence,result.status)
 line(n.title+' · '+n.output,'核对',n.suspect?'bad':'muted')
 }
 for(const stage of stages)await applyStage(stage)
 let debugging=null,debugError=''
 if(hasPoint){
 // Every layer uses the same selected sample. Move the canvas into the
 // first abnormal branch, then use the evidence to choose the debugger.
 focusFault()
 const last=selectedNode()
 line('定位路径　'+plan.focus.map(id=>collect(root.nodes).find(n=>n.id===id)?.title||id).join(' → '),'定位')
 if(last?.breakpoint)await checkpoint(last)
 const n=locate('debug')
 goLevel(0);inspect(n);await start(n)
 n.children=[
 ['source','定位真实源码','异常区间','查找源码行','等待定位'],
 ['breakpoint','设置断点','源码及行号','Node Inspector 设置条件断点','待启动'],
 ['variables','读取局部变量','指定采样时刻','断点暂停、读取作用域','等待命中'],
 ['result','继续执行','断点局部状态','继续执行并比较输出','待验证']
 ].map(([id,title,input,operation,output])=>node('debug-'+id,'trace',title,input,operation,output))
 render()
 drill(n)
 const setProgress=(id,message,s='ok')=>{
 const c=n.children.find(v=>v.id==='debug-'+id)
 if(c){c.status=s;c.output=message;c.evidence=message}
 render()
 }
 let marker
 try{
 if(editor&&!keepEditor){marker=crypto.randomUUID().replaceAll('-','');document.title='DomainPilot · 工作流 · '+marker}
 await stream('/diagnose/debug',{trace:traceData,pointMs:plan.pointMs,branch:plan.branch,issue:plan.issue,editor,keepOpen:keepEditor,returnMarker:marker},e=>{
 if(e.type==='debugProgress'){
 recordAction(n,e.message)
 if(e.stage==='source')setProgress('source',e.message)
 if(e.stage==='breakpoint'){setProgress('breakpoint',e.message);setProgress('variables','调试器运行中','running')}
 if(e.stage==='hit')setProgress('variables',e.message)
 if(e.stage==='return')line(e.message,'编辑器','muted')
 }
 if(e.type==='debugResult'){
 debugging=e
 const artifact=e.artifact
 const source={file:'controller.js',line:artifact.line,label:artifact.sourceName,diagnosisId:artifact.id}
 const report={file:'analysis.md',line:1,label:'断点排查报告',diagnosisId:artifact.id}
 const raw={file:'evidence.json',line:1,label:'调试原始证据',diagnosisId:artifact.id}
 n.diagnosisFiles={input:[source],output:[report,raw]}
 const sourceNode=n.children.find(c=>c.id==='debug-source')
 sourceNode.diagnosisFiles={input:[],output:[source]}
 const variables=n.children.find(c=>c.id==='debug-variables')
 variables.children=e.breakpoints.map((b,i)=>({
 ...node('bp'+i,'trace','命中 '+(i+1)+' · 第 '+b.line+' 行',b.sourceName,'读取实际调试作用域',Object.entries(b.variables||{}).slice(0,4).map(([k,v])=>k+'='+JSON.stringify(v)).join('　')),
 status:'ok',evidence:JSON.stringify(b.variables,null,2),diagnosisFiles:{input:[],output:[{...source,line:b.line}]}
 }))
 variables.evidence=e.breakpoints.map(b=>b.sourceName+':'+b.line+'\n'+JSON.stringify(b.variables,null,2)).join('\n\n')
 const output=n.children.find(c=>c.id==='debug-result')
 output.status='ok';output.output='已继续运行并读取真实重放结果';output.evidence=e.summary+'\n'+JSON.stringify(e.point,null,2)
 output.diagnosisFiles={input:[source],output:[report,raw]}
 n.output='命中 '+e.breakpoints.length+' 次断点 · 已继续执行'
 render()
 }
 })
 if(!debugging)throw Error('没有收到实际断点结果')
 done(n,debugging.summary+'\n'+debugging.limitations)
 line(n.output,'调试','muted')
 }catch(e){
 if(task.signal.aborted)throw e
 debugError=e.message
 n.output='断点排查未完成';done(n,debugError,'warn')
 line('断点排查未完成 · '+debugError,'调试','bad')
 }finally{if(marker)document.title='DomainPilot · 工作流'}
 goLevel(0)
 if(compare)await applyStage(compare)
 }
 const conclusion=locate('conclusion')
 goLevel(0);await start(conclusion)
 const observed=[plan.summary,debugging?.summary,debugging?.limitations,debugError?'调试未完成 · '+debugError:'',plan.next].filter(Boolean).join('\n\n')
 let answer=observed
 if(mode==='model'&&hasPoint){
 try{
 const point=debugging?.point
 const modelAnswer=await chat('你是域控故障排查工程师。根据已提供的真实规则计算和断点证据，写简洁的中文结论，按 1.异常位置 2.断点证据 3.原因判断 4.下一步 排列。明确区分已有参考源码和车辆实际部署源码，不能编造试验、实际硬件故障或未验证的修复。',{问题:text||traceLabel,规则结论:plan.summary,真实断点:debugging?.breakpoints?.map(b=>({line:b.line,sourceName:b.sourceName,variables:b.variables})),实际重放:point,调试边界:debugging?.limitations||debugError,下一步:plan.next})
 answer=modelAnswer+'\n\n已核对的证据\n'+observed
 }catch(e){if(task.signal.aborted)throw e;line('模型分析不可用，保留实际证据。','提示','muted');line(observed,'结论');speakReply(plan.summary+'。'+plan.next)}
 }else{line(observed,'结论');speakReply(plan.summary+'。'+plan.next)}
 conclusion.output=hasPoint?'已形成排查结论':'需要补充目标采样'
 if(debugging)conclusion.diagnosisFiles={input:[],output:[{file:'analysis.md',line:1,label:'断点报告',diagnosisId:debugging.artifact.id}]}
 done(conclusion,answer,hasPoint&&!debugError?'ok':'unknown')
 goLevel(0);inspect(conclusion)
}

async function run(text){
 await ready
 if(!basePath||changing)return hint('请先设置有效工作区。')
 if(task)return
 task=new AbortController();taskKind='workflow';controls();showTab('chat')
 try{
 if(project==='trace')await investigate(text||'')
 else if(project==='real')await runRealProject(text||realSelection?.goal||'')
 else{
 if(project==='reverse'&&text)lastText=text
 if(root.nodes.some(n=>n.kind==='code'))line(editor?'准备 VS Code · '+(keepEditor?'保留窗口':'保存后自动返回'):'本地文件模式 · 不启动 VS Code','编辑器','muted')
 await execute(project==='reverse'?lastText:project==='headlight'?'自动大灯　'+JSON.stringify(spec):text||'按当前节点顺序执行')
 }
 }catch(e){fail(e)}
 finally{
 for(const n of collect(root.nodes))if(n.status==='running'||n.status==='paused')n.status='unknown'
 task=null;taskKind='';waiting=null;willPause=false;render();controls();persistSession();queueMicrotask(drainVoice)
 }
}
async function conversation(text,changeDraftId){
 task=new AbortController();taskKind='conversation';controls()
 try{
 await chat(text,{project:names[project],nodes:current().nodes.map(n=>({title:n.title,status:n.status,output:n.output})),selected:selectedNode()?.evidence?.slice(0,4000),recent},
   {workspaceTools:true,changeDraftId})
 }finally{task=null;taskKind='';controls();persistSession();queueMicrotask(drainVoice)}
}
async function submit(text){
 text=text.trim();if(!text)return
 if(mode==='model'&&modelBackend==='codex'){
 if(!sendCodexTranscript?.(text)){updateVoice('Codex 终端未连接，文字已保留');return}
 voiceController?.discardPending();resetVoiceDraft();fill('');updateVoice('已发送到 Codex');return
 }
 if(voiceDraftBase!==null)voiceController?.discardPending()
 resetVoiceDraft();fill('');showTab('chat');line(text,'你','user')
 const c=interpret(text,current().nodes)
 try{
 if(directoryQuery(text)||emptyFileRequest(text)){
 if(task)return line('有任务正在执行，请等待或停止任务。')
 return await conversation(text,activeDraft||undefined)
 }
 if(activeDraft){
 if(c.op==='stop')return stop()
 if(task)return line('Agent 正在修改副本，请等待或停止任务。')
 return await conversation(text,activeDraft)
 }
 const requestedPath=text.replace(/^(?:请|帮我)?(?:打开|载入|导入|分析|读取|选择)(?:一下)?(?:真实)?项目\s*[:：]?\s*/,'')
  .replace(/^([a-z])\s*盘\s*[:：]?\s*/i,'$1:/').replace(/反斜杠|斜杠/g,'/')
 const path=/^[a-z]:[\\/].+$/i.test(requestedPath)?requestedPath:null
 const explicitImport=/^(?:请|帮我)?(?:打开|载入|导入|分析|读取|选择)(?:一下)?(?:真实)?项目(?:$|[\s:：])/i.test(text)
 const localFileRequest=mode==='model'&&(/(?:[a-z]:[\\/]|[a-z]\s*盘|\\\\[^\\\s]+\\|\/[^\s/]+\/)/i.test(text)||/^\/[^\s]+$/.test(text))
 if(localFileRequest&&!explicitImport){
 if(task)return line('有任务正在执行，请等待或停止任务。')
 return await conversation(text)
 }
 if(path&&!task)return projectImport(path)
 if(!task&&/^(?:请|帮我)?(?:打开|载入|导入|选择)(?:真实)?项目[。！]?$/.test(text))return projectImport()
 if(!task&&/^(?:新建|创建|再开)(?:一个)?(?:聊天|会话|对话)[。！]?$/.test(text))return newChat()
 if(project==='real'&&c.op==='pause'&&task)return line('真实项目评价暂支持停止，未实现节点暂停。')
 if(c.op==='stop')return stop()
 if(c.op==='resume')return resume()
 if(c.op==='pause'){if(task){willPause=true;controls();line('将在下一个执行节点暂停。')}return}
 if(c.op==='show'||c.op==='enter'){
 if(c.op==='show')inspect(c.n);else drill(c.n)
 return line([c.n.title,'输入　'+c.n.input,'处理　'+c.n.operation,'输出　'+c.n.output,c.n.evidence?.slice(0,700)].filter(Boolean).join('\n'))
 }
 if(c.op==='list')return plan(current())
 if(c.op==='files')return versionList()
 if(c.op==='back')return goLevel(Math.max(0,levels.length-1))
 if(c.op==='break')return toggleBreak(c.n,c.disable)
 if(task)return line('有任务正在执行，可查询节点、暂停或停止。')
 if(c.op==='undo'||c.op==='redo')return $(c.op).click()
 if(['omit','insert','rename','link','unlink'].includes(c.op)&&levels.length)return line('请先返回顶层编辑执行节点。')
 if(c.op==='omit')return remove(c.n)
 if(c.op==='rename')return edit(g=>g.nodes.find(t=>t.id===c.n.id).title=c.title,'重命名为 '+c.title)
 if(c.op==='insert'){
 if(!c.title)return editDialog(null,c.n)
 return addNode(c.title,c.kind,c.before?null:c.n||root.nodes.at(-1),c.before?c.n:c.to)
 }
 if(['link','unlink'].includes(c.op)){
 if(!c.n||!c.to)return line('请提供两个节点名。')
 return c.op==='link'?edit(g=>link(g,c.n.id,c.to.id),'新建依赖'):disconnect(c.n,c.to)
 }
 if(c.op==='create'){
 if(c.names.length>24||!c.names.length)throw Error('请指定 1 到 24 个节点')
 switchProject('custom')
 const a=chain(c.names.map((v,i)=>node('user'+i,/确认|审批/.test(v)?'gate':/打印|记录/.test(v)?'print':'note',v,'前序结果',v,'执行结果')))
 return edit(g=>Object.assign(g,a),'建立自定义流程，分析步骤将调用模型，人工确认步骤会暂停')
 }
 const workspaceQuery=mode==='model'&&/版本|编译|构建|主机测试/.test(text)&&/查|查看|看看|看一下|列出|结果|报告|状态|有没有|有什么|是否|通过|失败|几次|哪|最新|最近|上次|上一次|上一版/.test(text)
 if(!workspaceQuery){
 if(c.op==='trace'&&project!=='trace'){setTrace('input','教学记录 A · 报文超时',text);line('尚未导入现场数据，以下仅分析教学记录 A。')}
 if(project==='trace'||c.op==='run'||project==='real')return run(c.op==='run'?'':text)
 if(project==='reverse'&&/倒车灯|倒挡|倒档|改成|改为|毫秒|延迟|秒后/.test(text)&&!/[?？]|为什么|怎么|是否|能否|可以吗/.test(text))return run(text)
 if(project==='headlight'&&/运行|调整|改为|改成|大灯/.test(text))return headForm()
 }
 await conversation(text)
 }catch(e){fail(e)}
}
$('run').onclick=()=>task?stop():run()
$('form').onsubmit=e=>{e.preventDefault();submit($('input').value)}
$('input').onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing&&!e.shiftKey){e.preventDefault();submit(e.target.value)}}
$('input').oninput=e=>{e.target.style.height='auto';e.target.style.height=e.target.scrollHeight+'px'}
window.addEventListener('keydown',e=>{
 if(e.key==='Escape'&&!$('modal').open){toolSet('pointer');if(selected){closeDetails();fit()}else if(levels.length)goLevel(levels.length-1)}
})
try{const saved=JSON.parse(localStorage.getItem('dp2.reverse'));if(saved){order(saved);root=saved}}catch{}
render(true);choices()
const ready=(async()=>{
 const session=chats.current()
 if(session.graph||session.messages?.length||session.workspace){
 await restoreSession(session)
 }else{
 let path=''
 try{path=localStorage.getItem('dp2.workspace')}catch{}
 await selectWorkspace(path)
 switchingSession=false
 updateSessionTitle()
 line('工作区已就绪。输入需求、选择真实项目或开始语音交流。','提示','muted')
 scheduleSessionSave()
 }
})().catch(e=>{switchingSession=false;fail(e)})
request('/health').then(h=>{
 available=h.reachable;modelLabel=h.model||modelLabel;modelBackend=h.backend||modelBackend;activeModelSource=h.modelSource||activeModelSource
 if(!task){mode=available||h.configured?'model':'offline';modeUI()}
 if(!available)line(h.configured?'已加载模型配置，连接状态尚未确认，可在本机尝试运行。':'本机模型未连接，当前采用离线规则。','提示','muted')
}).catch(fail)

