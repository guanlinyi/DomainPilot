import {verify} from './verify.mjs'
import {diagnose,repairStep} from '../core/diagnosis.mjs'
const company=process.env.DP_COMPANY==='1'
export const model=process.env.DP_AGENT_MODEL?.trim()||(company?'内网模型未配置':'gemma-4-12b-it-qat')
export function modelEndpoint(){
 const raw=process.env.DP_AGENT_URL?.trim()
 if(company&&(!raw||!process.env.DP_AGENT_MODEL?.trim()||!process.env.DP_AGENT_KEY?.trim()))throw Error('公司模型参数未配置完整。请切换到离线规则，或在本机配置内网地址、模型标识和密钥。')
 let endpoint
 try{endpoint=new URL(raw||'http://127.0.0.1:1234/v1/chat/completions')}catch{throw Error('模型接口地址格式有误，可先切换到离线规则。')}
 if(!/^https?:$/.test(endpoint.protocol)||! /^(localhost|(?:127|10|192\.168|172\.(?:1[6-9]|2\d|3[01]))\.[\d.]+)$/.test(endpoint.hostname)||endpoint.username||endpoint.password||endpoint.search||endpoint.hash)throw Error('仅支持本机或内网模型地址')
 if(company&&!endpoint.pathname.endsWith('/chat/completions'))throw Error('内网模型地址需以 /chat/completions 结尾。')
 return endpoint
}
export async function generate(messages,limit,signal,write,request){
 const endpoint=modelEndpoint()
 const r=await request(endpoint,{method:'POST',redirect:'error',signal:AbortSignal.any([signal,AbortSignal.timeout(180000)]),headers:{'Content-Type':'application/json',...(process.env.DP_AGENT_KEY?{Authorization:'Bearer '+process.env.DP_AGENT_KEY}:{})},body:JSON.stringify({model,messages,stream:true,temperature:0.1,max_tokens:limit})})
 if(!r.ok)throw Error('模型接口 HTTP '+r.status)
 let pending='',answer='',finished=false
 const handle=line=>{
 if(!line.startsWith('data:'))return
 const raw=line.slice(5).trim()
 if(raw==='[DONE]'){finished=true;return}
 const choice=JSON.parse(raw).choices?.[0]
 if(choice?.finish_reason==='length')throw Error('模型输出达到上限，请重新尝试')
 if(choice?.finish_reason==='stop')finished=true
 const text=choice?.delta?.content
 if(typeof text==='string'&&text){answer+=text;if(answer.length>16000)throw Error('输出过长');write(text)}
 }
 for await(const s of r.body.pipeThrough(new TextDecoderStream())){
 signal.throwIfAborted()
 pending+=s
 const lines=pending.split('\n');pending=lines.pop()
 for(const line of lines)handle(line)
 }
 if(pending)handle(pending)
 if(!finished||!answer.trim())throw Error('模型未返回完整的流式答复')
 return answer.trim()
}
export async function run(text,emit,signal,request=fetch,{base=null,prepare,approved,offline=false,expected}={}){
 const start=Date.now()
 const send=(type,fields={})=>{signal.throwIfAborted();emit({type,ms:Date.now()-start,...fields})}
 if(offline)approved=expected
 send('start',{model:offline?'离线规则 · 无模型':model,text,offline})
 const plan=approved!=null?'DELAY='+approved:await generate([{role:'system',content:'你是车身控制软件工程师。当前仅能实现倒车灯。有效倒挡立即亮，退出延迟0至5000整数毫秒后灭，再入倒挡取消计时，信号无效立即灭灯并报警。仅支持调整退出延迟。若用户未指明延迟，默认立即灭灯并声明该假设。若需求无关、矛盾、含糊或不支持，第一行输出 NEED 并用一句中文追问。否则第一行只输出 DELAY=数字，后面用三行简洁中文描述具体需求、接口与执行计划，明确验收边界。只输出工作计划，不输出推理过程或代码。'},{role:'user',content:base?'已有倒车灯正常退出延迟 '+base.delay+' 毫秒，其他默认规则不变。变更请求：'+text:text}],550,signal,token=>send('plan',{token}),request)
 const match=plan.match(/^DELAY\s*=\s*(\d+)\s*$/mi)
 const delay=Number(match?.[1])
 if(!match||!Number.isInteger(delay)||delay>5000||/^NEED/i.test(plan)){send('clarify',{message:'请补充倒车灯关闭条件和时间，例如退出倒挡后延迟 300 毫秒熄灭。'});return}
 if(expected!==undefined&&expected!==delay){send('clarify',{message:'模型识别为 '+delay+' 毫秒，输入中的数值为 '+expected+' 毫秒。请确认后再提交。',choices:['退出倒挡后延迟 '+expected+' 毫秒熄灭']});return}
 send('spec',{delay})
 if(prepare && !prepare(delay,send))return
 if(base){
 const prior=verify(base.source,delay)
 send('regression',{tests:prior.tests,passed:prior.passed})
 if(prior.passed&&base.delay===delay){send('testing',{attempt:0,source:base.source});for(const test of prior.tests)send('test',{test});send('done',{attempt:0,delay,source:base.source,count:prior.tests.length});return}
 }
 const design='按五个变量组织代码。start 取已有退出起点，未计时则取当前时间。holding 仅在之前亮灯且从 start 至今不足 '+delay+' 毫秒时为真。on 仅在信号有效且处于倒挡或保持期时点亮。fault 只看当前信号是否无效。nextExitAt 只在灯仍亮且非倒挡时保存 start，其余返回 -1。保存的是起点，严禁加上延迟。'
 send('design',{design})
 if(offline){
 const source=['const start = exitAt < 0 ? now : exitAt;','const holding = previousOn && (now - start < '+delay+');','const on = valid && (reverse || holding);','const fault = !valid;','const nextExitAt = (on && !reverse) ? start : -1;'].join('\n')
 send('coding',{attempt:1,offline:true})
 send('code',{token:source})
 send('testing',{attempt:1,source})
 const check=verify(source,delay)
 for(const test of check.tests)send('test',{test})
 if(check.passed)send('done',{attempt:1,source,count:check.tests.length,delay,offline:true})
 else send('error',{message:check.error||'离线实现未通过测试'})
 return
 }
 const prompt=feedback=>[{role:'system',content:'Translate the following five specifications literally into five simple JavaScript const declarations. Only output the declarations, one per line ending in semicolon. No comments. No other output.'},{role:'user',content:(feedback?'Previous attempt failed: '+feedback.trim()+'\nRewrite from scratch. ':'')+'Strict variable dependencies for each expression:\n1. start (use ONLY exitAt and now): if exitAt is negative choose now, otherwise choose exitAt.\n2. holding (use ONLY previousOn, now and start): previousOn must be true AND the difference now minus start must be strictly less than '+delay+'.\n3. on (use ONLY valid, reverse, holding): valid AND (reverse OR holding).\n4. fault: negate valid.\n5. nextExitAt (use ONLY on, reverse, start): if on is true and reverse is false choose start, otherwise choose negative one.\nUse only const declarations with JS expressions.'}]
 const messages=prompt('')
 if(base)messages[1].content+='\nExisting source from the previous verified version ('+base.delay+' ms). Preserve unaffected behavior and change only the required delay.\n'+base.source
 for(let attempt=1;attempt<=3;attempt++){
 send('coding',{attempt})
 const raw=await generate(messages,1200,signal,token=>send('code',{token}),request)
 const source=raw.replace(/^```(?:javascript|js)?\s*/i,'').replace(/\s*```$/,'').trim()
 send('testing',{attempt,source})
 const result=verify(source,delay)
 for(const test of result.tests||[])send('test',{test})
 if(result.passed&&result.tests?.length){send('done',{attempt,delay,source,count:result.tests.length});return}
 const seen=new Set(); const feedback=result.error||result.tests.filter(t=>!t.passed).map(t=>{
 const issues=new Map()
 t.expected.forEach((e,i)=>{
 const a=t.actual[i]
 for(const k of ['on','fault','nextExitAt'])if(a[k]!==e[k]&&!seen.has(k)){seen.add(k)
 const prev=t.actual[i-1]
 const hint=k==='fault'?'报警只由当前信号有效性决定，与之前是否亮灯无关，连续无效也必须持续报警。':k==='nextExitAt'?'保存的应是退出起点，不是到期时间。无效、熄灭、重新进入倒挡都必须清除计时。':'请检查第一个退出周期和恰好达到延迟的边界。'
 issues.set(k,t.name+'，第 '+(i+1)+' 个周期（'+e.now+' ms），reverse='+e.reverse+'，valid='+e.valid+'，previousOn='+(prev?.on??false)+'，exitAt='+(prev?.nextExitAt??-1)+'。'+k+' 应为 '+e[k]+'，实际为 '+a[k]+'。'+hint)
 }
 })
 return [...issues.values()].join('\n')
 }).join('\n')
 const step=repairStep(diagnose(result),attempt,3)
 send('failed',{feedback,attempt,step})
 messages.splice(0,messages.length,...prompt(step.note+'\n'+feedback))
 }
 send('error',{message:'三次生成仍未通过验收，已保留失败记录。'})
}


