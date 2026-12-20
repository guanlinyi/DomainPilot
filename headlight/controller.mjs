import {parseProgram,executeStep} from '../agent/verify.mjs'
import {scenarios,createHeadlight} from './reference.mjs'
export const fields=['darkLux','brightLux','onDelayMs','offDelayMs']
export const inputs=['lux','valid','now','previousOn','since']
export function validateSpec(spec){
 if(!spec||!fields.every(k=>Number.isInteger(spec[k])&&spec[k]>=0&&spec[k]<=100000))throw Error('四项参数都应为 0 至 100000 的整数。')
 if(spec.darkLux>=spec.brightLux)throw Error('开灯照度必须低于关灯照度，留出不切换灯态的范围。')
 return Object.fromEntries(fields.map(f=>[f,spec[f]]))
}
export function controller(source){
 const program=parseProgram(source,inputs)
 let previousOn=false,since=-1,time=-1
 return ({lux,valid,now})=>{
 if(!Number.isSafeInteger(now)||now<0||now<time||typeof valid!=='boolean'||(valid&&(!Number.isInteger(lux)||lux<0||lux>100000)))throw Error('照度或模拟时钟无效。')
 const out=executeStep(program,{lux:valid?lux:0,valid,now,previousOn,since})
 if(out.nextExitAt< -1||out.nextExitAt>now)throw Error('计时起点必须是 -1 或过去的时刻。')
 previousOn=out.on;since=out.nextExitAt;time=now
 return {on:out.on,fault:out.fault,since}
 }
}
export function offlineSource(s){
 const {darkLux,brightLux,onDelayMs,offDelayMs}=validateSpec(s)
 return [
 'const change = previousOn ? lux >= '+brightLux+' : lux <= '+darkLux+';',
 'const start = since < 0 ? now : since;',
 'const wait = previousOn ? '+offDelayMs+' : '+onDelayMs+';',
 'const due = change && (now - start >= wait);',
 'const on = !valid || (due ? !previousOn : previousOn);',
 'const fault = !valid;',
 'const nextExitAt = valid && change && !due ? start : -1;'
 ].join('\n')
}
export function verifyHeadlight(source,spec){
 const tests=[]
 const s=validateSpec(spec)
 try{
 for(const scenario of scenarios(s)){
 const step=controller(source)
 const rows=scenario.rows.map(row=>{
 const actual=step(row)
 const passed=['on','fault','since'].every(k=>actual[k]===row[k])
 return {expected:row,actual,passed}
 })
 tests.push({name:scenario.name,passed:rows.every(r=>r.passed),rows})
 }
 // An additional deterministic sequence with a separate reference implementation.
 const reference=createHeadlight(s),step=controller(source)
 let seed=421,now=0,previous
 const rand=()=>seed=(Math.imul(seed,1664525)+1013904223)>>>0
 const levels=[0,s.darkLux,s.brightLux,100000,Math.floor((s.darkLux+s.brightLux)/2)]
 const advances=[0,1,2,s.onDelayMs,s.offDelayMs,Math.max(0,s.offDelayMs-1),s.onDelayMs+1,19]
 const rows=[]
 for(let i=0;i<512;i++){
 now+=advances[rand()%advances.length]
 const x={now,lux:levels[rand()%levels.length],valid:rand()%13!==0}
 const expected={...x,...reference(x)},actual=step(x)
 const passed=['on','fault','since'].every(k=>actual[k]===expected[k])
 if(!passed||i<4||i===511)rows.push({passed,expected,actual,index:i,previous})
 previous=actual
 if(!passed)break
 }
 tests.push({name:'连续 512 个采样点对照（通过时展示首四点与末点）',passed:rows.every(r=>r.passed),rows})
 return {passed:tests.every(t=>t.passed),tests}
 }catch(error){return {passed:false,tests,error:error.message}}
}
export function explainFailure(result){
 if(result.error)return result.error
 return result.tests.filter(t=>!t.passed).map(t=>{
 const {expected:e,actual:a}=t.rows.find(r=>!r.passed)
 const diff=['on','fault','since'].filter(k=>a[k]!==e[k]).map(k=>k+' 应为 '+e[k]+'，实际 '+a[k]).join('；')
 return t.name+'，'+e.now+' ms，照度 '+e.lux+' lx，信号'+(e.valid?'有效':'无效')+'。'+diff
 }).join('\n')
}
