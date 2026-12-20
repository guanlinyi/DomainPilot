import {fork} from 'node:child_process'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {diagnoseTrace,readEvidence} from '../diagnosis/trace.mjs'

const kinds = new Set(['input','parameter','software','feedback','missing','clear'])
const branches = new Set(['data','input','control','output',...kinds])
const maximumBytes = 512 * 1024
const timeoutMs = 10000
const diagnosisName = 'diagnosis/trace.mjs'
const controllerName = 'lighting/controller.mjs'
const diagnosisSource = new URL('../'+diagnosisName,import.meta.url)
const controllerSource = new URL('../'+controllerName,import.meta.url)

const inputVariables = ['r.ms','r.frame','rx','gear','valid','age','unknown','usable']
const resultVariables = [...inputVariables,'r.command','r.fault','r.lamp','want','sim','requiredMs','configuredMs','issues']
const controllerVariables = ['gear','valid','timeMs','delayMs','exitTime','on','lastTime','canUseTime']

function normalize(data,pointMs,branch,issue){
  if(!branches.has(branch)||issue!==undefined&&!kinds.has(issue))
    throw Error('排查范围不受支持。')
  if(!Number.isSafeInteger(pointMs)||pointMs<0)throw Error('断点时刻必须是非负整数毫秒。')
  const json=JSON.stringify(data)
  if(!json||Buffer.byteLength(json)>maximumBytes)throw Error('调试记录为空或超过 512 KiB。')
  const normalized=readEvidence(JSON.parse(json))
  const result=diagnoseTrace(normalized)
  const row=result.timeline.find(item=>item.ms===pointMs)
  if(!row)throw Error('断点时刻不在采样记录中。')
  return {data:normalized,row}
}

function lineFor(source,anchor){
  const lines=source.split(/\r?\n/)
  const matches=lines.flatMap((line,index)=>line.trim().startsWith(anchor)?[index+1]:[])
  if(matches.length!==1)throw Error('参考源码已变化，无法唯一定位断点。')
  return matches[0]
}

function specification(name,source,anchor,condition,expressions,description){
  return {name,line:lineFor(source,anchor),condition,expressions,description}
}

// Only fixed, existing project modules and fixed read-only debugger expressions are allowed.
export function prepareDebug(data,pointMs,branch,issue){
  const checked=normalize(data,pointMs,branch,issue)
  const row=checked.row
  const kind=branch==='data'?'missing':branch==='output'?'feedback':branch==='control'?
    (issue==='parameter'||issue==='software'?issue:row.issues.find(k=>k==='parameter'||k==='software')??'clear'):branch
  const inController=kind==='parameter'||branch==='control'&&kind==='clear'
  const name=inController?controllerName:diagnosisName
  const source=readFileSync(inController?controllerSource:diagnosisSource,'utf8')
  const condition=inController?`timeMs === ${pointMs}`:`r.ms === ${pointMs}`
  const specs=[]
  const add=(anchor,expressions,description)=>specs.push(specification(name,source,anchor,condition,expressions,description))

  if(inController){
    if(kind==='parameter'&&row.issues.includes('parameter')){
      add('if (timeMs - exitTime >= delayMs)',[...controllerVariables,'timeMs - exitTime','timeMs - exitTime >= delayMs'],
        '在关闭延迟比较前暂停，查看计时起点、当前时刻和参数。')
    }else{
      add('if (canUseTime)',controllerVariables,'在控制器更新入口暂停，查看本次输入、参数与已有状态。')
    }
    add('return { on, fault: false }',controllerVariables,'继续执行到正常返回前，查看更新后的实际控制状态。')
    add('return { on, fault: true }',controllerVariables,'继续执行到故障返回前，查看故障分支的实际控制状态。')
  }else if(kind==='input'){
    add('const want=required(',inputVariables,'报文年龄与可用性已经计算，控制器调用前暂停。')
  }else if(kind==='software'&&row.issues.includes('software')){
    add('if(!matches(want))',resultVariables,'在独立参考规则与记录命令比较前暂停，读取实际局部变量。')
  }else if(kind==='feedback'&&row.issues.includes('feedback')){
    add('if(bit(r.lamp)&&r.command!==r.lamp)',resultVariables,'在命令与灯具反馈比较前暂停，读取两路实际记录。')
  }else{
    const description=kind==='missing'?'在汇总该采样点之前暂停，查看缺失字段、历史状态与已经判定的原因。':
      '在该采样点所有检查完成后暂停，查看本次参考计算结果及诊断原因。'
    add('return {ms:r.ms',resultVariables,description)
  }
  const limitations=['在隔离的 Node.js 进程中重放选定记录，所用代码为项目内的 JavaScript 参考诊断与控制模块。',
    '断点、局部变量和输出来自本次运行。记录中的车辆命令、反馈及配置仍为输入证据。']
  if(inController||kind==='software')limitations.push('没有本次车辆部署的软件源码及运行时环境，无法读取其实际内部状态。配置参数对应参考控制器的模拟实例。')
  if(kind==='feedback')limitations.push('本次比较以输入记录中两路采样时间为准。驱动输出、供电及灯具本体需再测。')
  const primary=specs[0]
  return {source,name,sourceName:name,line:primary.line,condition,description:primary.description,
    sourceHash:createHash('sha256').update(source).digest('hex'),pointMs,branch,kind,limitations,specs}
}

export async function debugTrace(data,pointMs,branch,signal,issue){
  if(signal?.aborted)throw signal.reason??Error('调试已取消。')
  const plan=prepareDebug(data,pointMs,branch,issue)
  return new Promise((resolve,reject)=>{
    const child=fork(fileURLToPath(new URL('./trace-debug-worker.mjs',import.meta.url)),[],{
      execArgv:[],env:{...process.env,NODE_OPTIONS:''},stdio:['ignore','ignore','ignore','ipc'],windowsHide:true
    })
    let message
    let settled=false
    const finish=(error,result)=>{
      if(settled)return
      settled=true
      clearTimeout(timer)
      signal?.removeEventListener('abort',abort)
      if(error){
        if(child.exitCode===null&&child.signalCode===null)child.kill()
        reject(error)
      }
      else resolve(result)
    }
    const abort=()=>finish(signal.reason??Error('调试已取消。'))
    const timer=setTimeout(()=>finish(Error('调试超过 10 秒，已终止隔离进程。')),timeoutMs)
    signal?.addEventListener('abort',abort,{once:true})
    child.once('error',error=>finish(error))
    child.once('message',result=>{message=result})
    child.once('exit',code=>{
      if(code!==0||!message?.ok)return finish(Error(message?.error??'隔离调试进程未返回结果。'))
      if(message.result.sourceHash!==plan.sourceHash)return finish(Error('调试期间参考源码发生变化。'))
      finish(null,message.result)
    })
    child.send({data:JSON.parse(JSON.stringify(data)),pointMs,branch,issue},error=>{if(error)finish(error)})
    if(signal?.aborted)abort()
  })
}
