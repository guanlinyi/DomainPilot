const lamp=v=>v==null?'未记录':v?'亮':'灭'
const status=v=>v==null?'未知':v?'是':'否'
const actions={
 data:'补齐缺失字段，核对记录是否从初始状态开始，确认各通道使用相同的时钟。',
 input:'对齐发送端、接收端和采集端记录。用同一时刻的正常报文做一次对照，检查灯是否仍提前熄灭。',
 control:'核对实际标定和构建版本。固定输入，仅替换延迟参数，检查首次分歧有没有消失。',
 output:'核对反馈延迟，再检查驱动输出、供电和灯具。需要独立测量才能继续定位。'
}
export function buildTree(data,report){
 const rows=report.timeline
 const focus=rows.find(r=>r.ms===report.firstMs)??rows.at(-1)
 const missing=r=>r.command==null||r.fault==null||r.lamp==null&&data.source!=='software-can'||r.valid==null||r.age==null
 const branches=[
 ['data','记录是否完整',missing,()=>false,r=>[
 ['采样字段',missing(r)?'有缺失':'本点齐全'],['时间顺序','递增 · '+rows.length+' 点']
 ]],
 ['input','挡位是否可信',r=>r.valid===false&&r.age!==null,r=>r.valid==null||r.age==null,r=>[
 ['新报文',r.gear],['距上帧',r.age===null?'未知':r.age+' ms'],['可用',status(r.valid)]
 ]],
 ['control','控制逻辑是否符合要求',r=>r.issues.includes('software')||r.issues.includes('parameter'),r=>r.command==null||r.fault==null||r.expected==null,r=>[
 ['要求 / 配置',data.requiredMs+' / '+(data.configuredMs??'未知')+' ms'],['预期 / 命令',lamp(r.expected)+' / '+lamp(r.command)],['报警',status(r.fault)]
 ]],
 ['output','反馈是否跟随命令',r=>r.command!=null&&r.lamp!=null&&r.command!==r.lamp,r=>r.command==null||r.lamp==null,r=>[
 ['控制命令',lamp(r.command)],['灯具反馈',lamp(r.lamp)]
 ]]
 ]
 const nodes=branches.map(([id,title,hit,incomplete,details])=>{
 const issue=rows.find(hit),lack=rows.find(incomplete)
 const point=issue??lack??focus
 const state=issue?(id==='data'?'unknown':'flag'):lack?'unknown':'ok'
 const facts=details(point)
 const detail=state==='ok'?'当前记录的可核对项均符合本层规则。':state==='unknown'?'有字段缺失，暂时不能排除这一分支。':id==='control'&&point.issues.includes('parameter')?'换成记录中的延迟值后，模拟输出与该点一致。还需核对运行版本。':id==='input'?point.age>=100?'报文间隔达到 100 ms 超时条件，控制器应灭灯并报警。':'收到的挡位有效标志为假。':id==='output'?'命令和反馈在同一采样点不同，还需检查采集延迟。':'实际输出不同于独立规则的结果。'
 return {id,title,state,ms:point.ms,facts,detail,action:state==='ok'?'保留这些检查点作为修复后的回归用例。':state==='unknown'?actions.data:actions[id],count:rows.filter(hit).length}
 })
 const selected=({input:'input',feedback:'output',software:'control',parameter:'control',missing:'data',clear:'control'})[report.code]
 return {nodes,selected}
}
