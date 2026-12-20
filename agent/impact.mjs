import {parseProgram,executeStep} from './verify.mjs'
import {compareTraces} from '../core/change.mjs'

function replay(source,events){
 const program=parseProgram(source)
 let previousOn=false,exitAt=-1
 return events.map(([now,reverse,valid])=>{
  const out=executeStep(program,{now,reverse,valid,previousOn,exitAt})
  previousOn=out.on
  exitAt=out.nextExitAt
  return {on:out.on,fault:out.fault}
 })
}
const same=(a,b)=>a.on===b.on&&a.fault===b.fault
function cases(a,b){
 const times=[...new Set([0,a-1,a,b-1,b,Math.max(a,b)+1].filter(n=>n>=0))].sort((x,y)=>x-y)
 const R=[71,true,true],exit=[100,false,true]
 return [
 {name:'RL-03 · 正常退出',events:[R,...times.map(ms=>[100+ms,false,true])],want:(i,t,d)=>({on:i===0||t-100<d,fault:false})},
 {name:'RL-04 · 再入倒挡',events:[R,exit,[101,true,true],[130,false,true],...times.filter(n=>n>0).map(n=>[130+n,false,true])],
 want:(i,t,d)=>({on:i===0||i===2||t-(i===1?100:130)<d,fault:false})},
 {name:'RL-05 / 06 · 失效后恢复',events:[R,exit,[101,false,false],[102,true,false],[103,false,true],[104,true,true]],
 want:(i,t,d)=>({on:i===0||i===5||i===1&&d>0,fault:i===2||i===3})}
 ]
}
const label=out=>out?(out.on?'亮':'灭')+(out.fault?' · 报警':''):'待运行'
export function impact(base,delay,source){
 const traces=cases(base.delay,delay).map(({name,events,want})=>{
  const old=replay(base.source,events)
  const next=source?replay(source,events):null
  const rows=events.map(([now,reverse,valid],i)=>{
   const expected=want(i,now,delay)
   const actual=next?.[i]
   return {ms:now-100,input:!valid?'信号无效':reverse?'倒挡':'前进挡',oldSpec:want(i,now,base.delay),before:old[i],expected,actual}
  })
  return {name,points:rows}
 })
 const report=compareTraces(traces,{same,label})
 const {groups,validBase}=report
 const first=groups[0].rows.find(r=>r.changed)
 const conclusion=first?'退出后第 '+first.ms+' 毫秒，旧版指令为“'+first.before+'”，新要求为“'+first.expected+'”。':'关灯时机保持不变，检查原有功能是否仍然满足要求。'
 const summary=validBase?conclusion:'旧版在新增检查点上不符合原有要求，需要先复查基线。'
 const body=['## 变更影响与对照验证',summary,'','1. RL-03 正常退出延迟从 '+base.delay+' ms 调为 '+delay+' ms，检查计时起点和截止时刻。','2. RL-04 再入倒挡取消旧计时，再次退出必须重新计时。','3. RL-05 和 RL-06 保持原约定，失效立即灭灯并报警，恢复后按当前挡位执行。','4. 软件接口不变。实际报文周期、灯具响应和发布结论仍需单独验证。',...groups.flatMap(g=>['','## '+g.name,'','| 相对首次退出 | 输入 | 旧版运行 | 新要求 | 新版运行 |','| --- | --- | --- | --- | --- |',...g.rows.map(r=>'| '+r.ms+' ms | '+r.input+' | '+r.before+' | '+r.expected+' | '+r.actual+' |')])].join('\n')
 return {...report,summary,body}
}
