import {generate,model} from '../agent/loop.mjs'
import {validateSpec,verifyHeadlight,offlineSource,explainFailure} from './controller.mjs'
const syntax='Write exactly seven one-line JS const declarations. No comments, no markdown. Only use simple const assignments, comparisons, boolean expressions, ternaries and subtraction. Inputs already provided: lux (integer), valid (boolean), now (ms), previousOn (boolean), since (start in ms or -1). Output declarations in order: change, start, wait, due, on, fault, nextExitAt. The last name is the generic runtime timer slot for next since.'
function design(s){return [
 'change: when previousOn, request a change if lux is at least '+s.brightLux+'; otherwise request if lux is at most '+s.darkLux+'.',
 'start: when since is negative take now, else keep since.',
 'wait: choose '+s.offDelayMs+' if previousOn, otherwise '+s.onDelayMs+'.',
 'due: true iff change is true AND now minus start is greater than or equal to wait.',
 'on: valid=false MUST turn the light ON (boolean true), even if the previous lamp was off. For valid=true, invert previousOn if due, else keep previousOn.',
 'fault: true iff invalid.',
 'nextExitAt: keep start when valid AND change AND not due, else return negative one.'
 ].map((a,i)=>i+1+'. '+a).join('\n')}
import {diagnose,repairStep} from '../core/diagnosis.mjs'
export async function develop(input,emit,signal,request=fetch){
 const s=validateSpec(input.spec),offline=input.mode==='offline'
 const start=Date.now()
 const send=(type,data)=>{signal.throwIfAborted();emit({type,ms:Date.now()-start,...data})}
 send('headstart',{spec:s,model:offline?'离线规则':model,offline})
 let feedback=''
 for(let n=1;n<=(offline?1:3);n++){
 send('coding',{attempt:n})
 const raw=offline?offlineSource(s):await generate([{role:'system',content:syntax},{role:'user',content:(feedback?'Correct the failed output: '+feedback+'\n':'')+design(s)}],650,signal,token=>send('code',{token}),request)
 const source=raw.replace(/^```(?:javascript|js)?\s*/i,'').replace(/\s*```$/,'').trim()
 if(offline)send('code',{token:source})
 send('testing',{attempt:n})
 const v=verifyHeadlight(source,s)
 send('checked',{attempt:n,result:v})
 if(v.passed){send('headDone',{source,spec:s,attempt:n});return}
 const step=repairStep(diagnose(v),n,offline?1:3)
 feedback=step.note+'\n'+explainFailure(v);send('failed',{feedback,step})
 }
 send('error',{message:'未通过独立验收。已停止生成，未交给仿真。'})
}

