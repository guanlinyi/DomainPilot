import {run} from './loop.mjs'
import {makeProcess} from './process.mjs'
import {verify} from './verify.mjs'
import {randomUUID} from 'node:crypto'
import {analyse} from './intake.mjs'
import {impact} from './impact.mjs'
const drafts=new Map()
export function baseline(input){
 if(!input)return null
 const {delay,version,source,text}=input
 if(!Number.isInteger(delay)||delay<0||delay>5000||!Number.isInteger(version)||version<1||version>9999||typeof source!=='string'||source.length>9000||typeof text!=='string'||text.length>1200)throw Error('基线格式不符，请选择本工作台导出的工程记录。')
 if(!verify(source,delay).passed)throw Error('旧版源码未通过原需求复测，不能作为已验证版本。')
 return {delay,version,source,text}
}
export async function work(input,emit,signal,request=fetch){
 let {text,base,review,ticket}=input
 let offline=input.mode==='offline'
 let approved
 if(ticket){
 const d=drafts.get(ticket)
 if(!d||Date.now()-d.at>3600000)throw Error('草案已过期，请重新分析需求。')
 ;({text,base,delay:approved,offline}=d)
 drafts.delete(ticket)
 review=false
 }
 base=baseline(base)
 if(base)emit({type:'base',base,ms:0})
 const intake=analyse(text,base)
 if(intake.message){emit({type:'clarify',ms:0,...intake});return}
 const relay=e=>{
 if(base&&e.type==='done'){
 const report=impact(base,e.delay,e.source)
 emit({type:'impact',ms:e.ms,report})
 if(!report.passed){emit({type:'error',message:'新旧版本对照中发现不符，已停止后续构建。请核对需求分析中的时间表。'});return}
 }
 emit(e)
 }
 return run(text,relay,signal,request,{base,approved,offline,expected: intake.delay,prepare(delay,send){
 const docs=makeProcess({text,delay,base})
 send('process',{docs,delay,version:(base?.version||0)+1})
 if(base){
 const report=impact(base,delay)
 send('impact',{report})
 if(!report.validBase){send('error',{message:report.summary});return false}
 }
 if(!review)return true
 if(drafts.size>=32)drafts.delete(drafts.keys().next().value)
 const ticket=randomUUID()
 drafts.set(ticket,{at:Date.now(),text,base,delay,offline})
 send('review',{ticket});return false
 }})
}
