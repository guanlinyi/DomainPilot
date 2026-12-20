import {diagnoseTrace} from './trace.mjs'
import {buildTree} from './tree.mjs'
const titles={data:'检查记录是否完整',input:'追踪挡位信号和超时',control:'重放关灯逻辑和报警',output:'核对灯具反馈和控制命令',overall:'查找最早异常'}
const unrelated=/雨刮|大灯|车窗|空调|气囊|转向灯|刹车|轮速|胎压|电池|温度|扭矩|电机|影像|雷达|视频|摄像头/
export function intent(text){
 if(unrelated.test(text))return 'other'
 if(/日志|缺失|缺什么|证据|漏采|字段|没采|未采|没记录|未记录|(?:记录|采集|数据).{0,8}(?:齐|完整|全|够|缺|漏)/.test(text))return 'data'
 if(/报文|信号|丢帧|超时|通信|挡位|档位|can|上游|帧.{0,6}间隔|两帧|收.{0,8}消息|消息.{0,6}(?:断|刷新|收到)/i.test(text))return 'input'
 if(/灯泡|实物|实体灯|命令.{0,12}(?:实际|却|没亮|不亮|亮了|灭了|灯具|反馈|同步)|实际.{0,6}(?:亮|灭)/.test(text))return 'output'
 if(/反馈|灯具|硬件|驱动|实物|供电|电路/.test(text))return 'output'
 if(/命令|设成|设的|设置为/.test(text))return 'control'
 if(/代码|程序|软件|逻辑|参数|标定|配置|报警|告警|延迟|计时/.test(text))return 'control'
 if(/灯具|反馈|驱动|硬件|烧了|坏了|电路|供电/.test(text))return 'output'
 return /灯|亮|灭|问题|异常|故障|排查|原因|追溯|毫秒|最先|第一处|哪一拍|开始错|\d+\s*ms/i.test(text)?'overall':'other'
}
const lamp=v=>v==null?'未知':v?'亮':'灭'
function inspectPoint(input,target,r){
 const index=input.rows.findIndex(sample=>sample.ms===r.ms)
 const direct=r.command==null?'控制命令未记录':'控制命令为'+lamp(r.command)
 const facts=[r.ms+' ms，预期灯态为'+lamp(r.expected)+'，'+direct+'，反馈为'+lamp(r.lamp)+'。']
 if(target==='control'||target==='overall'){
 facts.push('要求延迟 '+input.requiredMs+' ms，'+(input.configuredMs==null?'运行配置未记录。':'运行配置为 '+input.configuredMs+' ms。'))
 if(r.fault!=null)facts.push(r.fault?'此时有报警。':'此时没有报警。')
 }
 if(target==='input'||r.issues.includes('input')){
 facts.push(r.age==null||r.valid==null?'无法确认上次接收时刻。':'最近一帧在 '+(r.ms-r.age)+' ms 收到，已经过 '+r.age+' ms。')
  if(r.age>0&&r.valid!=null){
   const firstGap=input.rows.find(s=>s.ms>r.ms-r.age&&s.ms<=r.ms&&s.frame===null)
   if(firstGap)facts.push('本段首次记录无新帧是 '+firstGap.ms+' ms，无法据此确定发送端中断的精确时刻。')
  }
 }
 if(target==='data'){
 const fields=Object.entries({command:'控制命令',lamp:'灯具反馈',fault:'报警'}).filter(([k])=>r[k]==null).map(([,label])=>label)
 if(r.valid==null||r.age==null)fields.push('挡位输入')
 if(fields.length)facts.push('需要补充'+fields.join('、')+'。')
 }
 let comparison
 if(r.age>=100&&r.valid===false&&input.rows[index].frame===null){
 const frame=input.rows.find(s=>s.ms===r.ms-r.age)?.frame
 if(frame?.valid){
 const rows=input.rows.map((sample,i)=>i===index?{...sample,frame:{...frame}}:sample)
 const alt=diagnoseTrace({...input,rows}).timeline[index]
 comparison={ms:r.ms,gear:frame.gear,on:alt.expected,fault:alt.expectedFault,
 message:'模拟对照 · 仅在 '+r.ms+' ms 补入上一有效挡位 '+frame.gear+'，规则会输出“'+lamp(alt.expected)+'”，'+(alt.expectedFault?'仍报警':'不报警')+'。这是模拟结果，无法证明当时的真实挡位。'}
 }
 }
 return {facts:facts.join(''),comparison}
}
export async function investigate(input,question,emit,model,signal){
 const text=question.normalize('NFKC').trim()
 if(!text||text.length>400)throw Error('请输入 1 至 400 字的问题。')
 const send=async (type,payload)=>{signal?.throwIfAborted();await emit({type,...payload});signal?.throwIfAborted()}
 const times=[...text.matchAll(/([+-]?\d+(?:\.\d+)?)\s*(毫秒|ms|秒|s)/gi)].map(m=>Number(m[1])*(/^(秒|s)$/i.test(m[2])?1000:1))
 const pointQuery=/时刻|那一刻|第\s*\d|在\s*\d|(?:ms|毫秒|秒)\s*(时|那|为啥|为什么|发生|有没|是|的)|^\s*\d+(?:\.\d+)?\s*(?:毫秒|ms|秒|s)\s*[?？]?$/i.test(text)
 const when=pointQuery?times[0]:undefined
 const emitQuestion=message=>send('clarify',{message})
 if(pointQuery&&times.length!==1)return emitQuestion('请指定一个记录时刻并带上单位，例如“第 150 毫秒为什么灭灯”。')
 if(/退出.{0,8}后\s*\d+/.test(text))return emitQuestion('时间表使用记录起点。请说明要查的绝对时刻，例如“记录第 150 毫秒”。')
 let target=intent(text)
 if(model&&!unrelated.test(text)){
 await send('activity',{message:'模型正在识别问题关注的环节，仅发送问题文字。'})
 const picked=await model(text,signal)
 if(!Object.hasOwn(titles,picked)&&picked!=='other')throw Error('模型没有识别排查范围，请换一种问法或选择离线分析。')
 if(target==='other')target=picked
 else if(target==='overall'&&when==null&&!/为什么|为啥|原因|怎么回事|发生了什么|灯没亮|不亮|灭了|最先|最早|第一处|哪一拍/.test(text)&&picked!=='other')target=picked
 await send('routing',{suggested:picked,selected:target,message:picked===target?'模型识别和本地检查一致。':'模型建议与本地范围不一致，按问题中的明确条件核查。'})
 }
 if(!Object.hasOwn(titles,target))return emitQuestion('这份记录只能查倒车灯的挡位报文、关灯时机、报警和灯具反馈。请指定要检查的现象。')
 const scope=when==null?'整段记录':when+' ms'
 const plan=['定位'+scope+'，核对采样是否完整','沿时间线检查报文有效性和超时','用同一组输入重放控制逻辑，核对报警和反馈','汇总差异，指出下一步能验证什么']
 await send('plan',{plan,target,title:titles[target]})
 const report=diagnoseTrace(input)
 const all=report.timeline
 const row=when==null?all.find(r=>r.ms===report.firstMs)??all.at(-1):all.find(r=>r.ms===when)
 if(!row){
 const before=all.filter(r=>r.ms<when).at(-1),after=all.find(r=>r.ms>when)
 return emitQuestion('没有 '+when+' ms 的采样，不能推断当时的输出。相邻记录为 '+[before,after].filter(Boolean).map(r=>r.ms+' ms').join('、')+'。')
 }
 const focus=when==null?report:{...report,firstMs:when,timeline:[row]}
 const tree=buildTree(input,focus)
 const selected=target==='overall'?(when==null?tree.selected:({input:'input',missing:'data',parameter:'control',software:'control',feedback:'output'})[row.issues[0]]??'control'):target
 for(const node of tree.nodes)await send('check',{node,step:({data:0,input:1,control:2,output:2})[node.id]})
 const hit=tree.nodes.find(n=>n.id===selected)
 const evidence=all.find(r=>r.ms===hit.ms)
 let finding=target==='overall'&&when==null?report.evidence:hit.detail
 if(target==='overall'&&when!=null&&!row.issues.length)finding='这个采样点的各项记录均符合规则。'
 const {facts,comparison}=inspectPoint(input,target,evidence)
 if(comparison)await send('experiment',comparison)
 const inputNode=tree.nodes.find(n=>n.id==='input')
 if(selected==='control'&&hit.state==='ok'&&inputNode.state==='flag')finding+=' 请先检查 '+inputNode.ms+' ms 的挡位信号。'
 const next=hit.state==='ok'&&inputNode.state==='flag'?inputNode.action:hit.action
 await send('answer',{scope,selected,ms:evidence.ms,finding,facts,next,comparison,tree:{...tree,selected}})
}
