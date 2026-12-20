import {compareTraces} from '../core/change.mjs'
import {controller} from './controller.mjs'
import {createHeadlight} from './reference.mjs'
const distinct=values=>[...new Set(values.filter(x=>x>=0))].sort((a,b)=>a-b)
function samples(a,b){
 const events=[]
 for(const on of [true,false]){
 const threshold=on?'darkLux':'brightLux',delay=on?'onDelayMs':'offDelayMs'
 const times=distinct([0,a[delay]-1,b[delay]-1,a[delay],b[delay]])
 for(const lux of distinct([a[threshold],b[threshold]])){
 const inputs=times.map(now=>({lux,valid:true,now:now+1}))
 if(!on)inputs.unshift({lux:0,valid:false,now:0})
 events.push({name:(on?'进入暗处':'恢复照明')+' · '+lux+' lx',inputs})
 }
 }
 events.push({name:'信号中断与恢复',inputs:[{now:0,lux:0,valid:true},{now:1,lux:0,valid:false},{now:2,lux:100000,valid:true}]})
 return events
}
export function headlightImpact(base,spec,source){
 const groups=samples(base.spec,spec).map(({name,inputs})=>{
 const old=createHeadlight(base.spec),expected=createHeadlight(spec)
 const before=controller(base.source),next=source?controller(source):null
 return {name,points:inputs.map(p=>({ms:p.now,input:p.valid?p.lux+' lx':'无效',oldSpec:old(p),before:before(p),expected:expected(p),actual:next?.(p)}))}
 })
 const report=compareTraces(groups,{same:(a,b)=>a.on===b.on&&a.fault===b.fault,label:o=>(o.on?'亮':'灭')+(o.fault?' · 报警':'')})
 const f=report.first
 report.summary=!report.validBase?'旧版未满足原照度条件。':f?f.name+'，场景第 '+f.ms+' 毫秒，旧版为“'+f.before+'”，新要求为“'+f.expected+'”。':'本次检查未发现灯态和报警输出变化。'
 return report
}
