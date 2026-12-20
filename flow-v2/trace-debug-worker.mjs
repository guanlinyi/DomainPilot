import inspector from 'node:inspector'
import {createHash} from 'node:crypto'
import {diagnoseTrace,readEvidence} from '../diagnosis/trace.mjs'
import {prepareDebug} from './trace-debug.mjs'

const issueLabels={input:'挡位输入异常',parameter:'参数不符',software:'控制命令与参考规则不符',
  feedback:'命令与反馈不一致',missing:'记录不完整'}

// Commands run synchronously through the in-process inspector callback while paused.
// A promise or an external await inside Debugger.paused would let this isolate resume.
function post(session,method,params={}){
  let response
  let failure
  let complete=false
  session.post(method,params,(error,result)=>{
    response=result
    failure=error
    complete=true
  })
  if(!complete)throw Error('调试器命令未在当前调试事件中完成。')
  if(failure)throw failure
  return response
}

function readVariable(session,frameId,expression){
  const response=post(session,'Debugger.evaluateOnCallFrame',{
    callFrameId:frameId,expression,silent:true,returnByValue:true
  })
  if(response.exceptionDetails)return {unavailable:response.exceptionDetails.text}
  const value=response.result
  if(Object.hasOwn(value,'value'))return value.value
  if(value.type==='undefined')return {unavailable:'undefined'}
  return value.unserializableValue??value.description??value.type
}

function execute({data,pointMs,branch,issue}){
  const plan=prepareDebug(data,pointMs,branch,issue)
  const normalized=readEvidence(data)
  const url=new URL('../'+plan.name,import.meta.url).href
  const session=new inspector.Session()
  const scripts=new Map()
  const active=new Map()
  const breakpoints=[]
  let failure
  session.connect()
  try{
    session.on('Debugger.scriptParsed',({params})=>scripts.set(params.scriptId,params.url))
    post(session,'Debugger.enable')
    for(const spec of plan.specs){
      const {breakpointId,locations}=post(session,'Debugger.setBreakpointByUrl',{
        url,lineNumber:spec.line-1,condition:spec.condition
      })
      if(locations.length!==1||locations[0].lineNumber!==spec.line-1||scripts.get(locations[0].scriptId)!==url)
        throw Error('固定断点无法定位到参考源码的指定行。')
      const actual=post(session,'Debugger.getScriptSource',{scriptId:locations[0].scriptId}).scriptSource
      if(createHash('sha256').update(actual).digest('hex')!==plan.sourceHash)throw Error('调试器加载的脚本与所显示的源码不一致。')
      active.set(breakpointId,spec)
    }
    session.on('Debugger.paused',({params})=>{
      try{
        const frame=params.callFrames[0]
        const hits=params.hitBreakpoints.map(id=>active.get(id)).filter(Boolean)
        if(hits.length!==1||scripts.get(frame.location.scriptId)!==url)
          throw Error('收到未预期的暂停位置。')
        const spec=hits[0]
        const line=frame.location.lineNumber+1
        if(line!==spec.line)throw Error('实际暂停位置与指定断点不同。')
        const variables=Object.fromEntries(spec.expressions.map(expression=>[
          expression,readVariable(session,frame.callFrameId,expression)
        ]))
        breakpoints.push({sourceName:plan.name,line,column:frame.location.columnNumber+1,
          breakpointId:params.hitBreakpoints[0],functionName:frame.functionName,condition:spec.condition,
          description:spec.description,variables,hit:breakpoints.length+1})
      }catch(error){failure=error}
      finally{try{post(session,'Debugger.resume')}catch(error){failure??=error}}
    })
    const output=diagnoseTrace(normalized)
    if(failure)throw failure
    if(!breakpoints.some(item=>item.line===plan.line))throw Error('重放过程中没有命中指定断点。')
    const row=output.timeline.find(item=>item.ms===pointMs)
    const summary=`在 ${pointMs} ms 命中 ${breakpoints.length} 次真实断点，继续重放后完成本次诊断。该采样点${row.issues.length?'存在 '+row.issues.map(kind=>issueLabels[kind]).join('、'):'未发现异常'}。`
    return {sourceName:plan.name,sourceHash:plan.sourceHash,line:plan.line,pointMs,branch,kind:plan.kind,
      condition:plan.condition,breakpoints,output,summary,limitations:plan.limitations,
      engine:'node:inspector',sourceVerified:true,resumed:true}
  }finally{session.disconnect()}
}

process.once('message',input=>{
  let response
  try{response={ok:true,result:execute(input)}}
  catch(error){response={ok:false,error:error.message}}
  process.send(response,()=>process.disconnect())
})
