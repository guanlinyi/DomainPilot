import {develop} from '../headlight/model.mjs'
import {headlightImpact} from '../headlight/impact.mjs'
import {documents} from '../headlight/documents.mjs'
import {validateSpec,verifyHeadlight} from '../headlight/controller.mjs'
import {headlightFiles} from '../headlight/firmware.mjs'

// V2 uses the configured model transport without modifying the original example.
export async function runHeadlight(input,emit,signal,request){
 const start=Date.now(),spec=validateSpec(input.spec)
 const prior=input.base?validateSpec(input.base.spec):null
 const report=(type,data)=>emit({type,ms:Date.now()-start,...data})
 if(prior&&!verifyHeadlight(input.base.source,prior).passed)throw Error('旧版没有通过原条件复测，请重新核对基线。')
 report('process',{spec,docs:documents(spec,prior)})
 if(prior){
 const result=headlightImpact(input.base,spec)
 report('impact',{result})
 if(!result.validBase)throw Error(result.summary)
 }
 if(input.review){report('review',{});return}
 if(prior){
 const check=verifyHeadlight(input.base.source,spec)
 report('regression',{passed:check.passed,tests:check.tests.map(t=>({name:t.name,passed:t.passed}))})
 }
 let done
 await develop(input,e=>{if(e.type==='headDone')done=e;else emit(e)},signal,request)
 if(!done||signal.aborted)return
 if(prior){
 const result=headlightImpact(input.base,spec,done.source)
 report('impact',{result})
 if(!result.passed)throw Error('变更对照发现不符，已停止构建。')
 }
 report('firmware',{artifact:{status:'source',files:headlightFiles(done.source,spec).files}})
 emit({...done,ms:Date.now()-start})
}

