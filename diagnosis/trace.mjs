import {createController} from '../lighting/controller.mjs'
const bit=x=>typeof x==='boolean'
const delay=x=>Number.isInteger(x)&&x>=0&&x<=5000
const gears=['P','R','D','N']
export function readEvidence(input){
 const isProject=input?.format==='DomainPilot-LAMP-1'
 const can=isProject?input.events?.find(e=>e.type==='can')?.evidence:input
 if(isProject&&!can)throw Error('工程没有 CAN 联测记录。请先勾选编译与联测。')
 if(!can?.build||!Array.isArray(can.rows))return input
 const m=/^lamp-(\d+)-[a-zA-Z0-9]+$/.exec(can.build)
 if(!m||!delay(+m[1])||!can.rows.length||can.rows.length>2000)throw Error('无法确认 CAN 工程的延迟或采样数。')
 const configuredMs=+m[1]
 const requiredMs=isProject?input.baseline?.delay:can.requiredMs??configuredMs
 const rows=can.rows.filter(r=>r.wrap===false&&r.reset===false).map(r=>{
 if(!Array.isArray(r.actual)||r.actual.length!==5||r.actual[0]!==r.time||r.actual[1]!==1057||r.actual[2]!==2||!r.actual.slice(3).every(v=>v===0||v===1))throw Error('输出报文时间、编号或载荷不符合当前教学协议。')
 if(![r.time,r.gear,r.valid,r.id,r.length].every(Number.isSafeInteger))throw Error('输入报文字段不完整。')
 const frame=r.id===801?{gear:gears[r.gear]??'P',valid:r.valid===1&&r.length===2&&gears[r.gear]!==undefined}:null
 return {ms:r.time,frame,command:!!r.actual[3],fault:!!r.actual[4],lamp:null}
 })
 const samples=rows.filter((r,i)=>{
 const prev=rows[i-1]
 if(!prev||prev.ms!==r.ms)return true
 // For delay 0 or 1 the exit and a passive readback share a timestamp.
 if(r.frame!==null||r.command!==prev.command||r.fault!==prev.fault)throw Error('同一时刻有不同输入或输出，请先确认采样顺序。')
 return false
 })
 return {configuredMs,requiredMs,rows:samples,source:'software-can',buildId:can.build}
}
const explain={
 missing:['记录不足，暂时无法归因','补齐同一时钟下的挡位、有效标志、控制命令、报警和灯具反馈，再重放。'],
 input:['先查挡位输入','核对报文发送端、接收端和采集器的时间记录。确认是信号丢失、数据无效还是日志漏采。'],
 parameter:['先核对运行参数与版本','比对批准的延迟、构建版本和实际标定。确认后在隔离环境仅调整延迟，并复测超时与再入倒挡。'],
 software:['控制命令与独立规则不符','保留异常前后的输入，核对软件状态与计时起点。先在相同版本复现，再判断是否要改代码。'],
 feedback:['控制命令与反馈不一致','先核对反馈采集延迟与时钟，再核对驱动输出、供电和灯具。仅凭这份记录无法判定哪个部件损坏。'],
 clear:['这段记录没有发现异常','保留版本和采样条件。若现象仍存在，请补充覆盖发生时刻的记录。']
}
export function diagnoseTrace(data){
 const {requiredMs,configuredMs,rows}=data??{}
 if(!delay(requiredMs)||configuredMs!=null&&!delay(configuredMs))throw Error('需要 0 至 5000 的整数毫秒参数。')
 if(!Array.isArray(rows)||rows.length<2||rows.length>2000)throw Error('需要 2 至 2000 个采样点。')
 const required=createController(requiredMs),deployed=configuredMs==null?null:createController(configuredMs)
 let last=-1,rx=-Infinity,gear,valid,unknown=false
 const timeline=rows.map((r,i)=>{
 if(!r||!Number.isSafeInteger(r.ms)||r.ms<=last)throw Error('第 '+(i+1)+' 行时间必须递增且非负。')
 last=r.ms
 if(!['command','fault','lamp'].every(k=>r[k]==null||bit(r[k])))throw Error('第 '+(i+1)+' 行输出必须是布尔值或 null。')
 if(r.frame===undefined)unknown=true
 else if(r.frame!==null){
 if(!gears.includes(r.frame.gear)||!bit(r.frame.valid))throw Error('第 '+(i+1)+' 行的挡位或有效标志不正确。')
 rx=r.ms;gear=r.frame.gear;valid=r.frame.valid
 }
 const age=Number.isFinite(rx)?r.ms-rx:null
 const usable=age!==null&&age<100&&valid
 const want=required(gear,usable,r.ms),sim=deployed?.(gear,usable,r.ms)
 const matches=o=>o&&r.command===o.on&&r.fault===o.fault
 const issues=[]
 if(unknown||age===null||!bit(r.command)||!bit(r.fault))issues.push('missing')
 else {
 if(!usable)issues.push('input')
 if(!matches(want))issues.push(matches(sim)&&configuredMs!==requiredMs?'parameter':'software')
 if(bit(r.lamp)&&r.command!==r.lamp)issues.push('feedback')
 if(!bit(r.lamp)&&data.source!=='software-can')issues.push('missing')
 }
 return {ms:r.ms,gear:r.frame?.gear??(r.frame===null?'无新帧':'未记录'),age,valid:unknown?null:usable,expected:unknown||age===null?null:want.on,expectedFault:unknown||age===null?null:want.fault,command:r.command??null,fault:r.fault??null,lamp:r.lamp??null,issues}
 })
 const first=timeline.find(r=>r.issues.length)
 const code=first?.issues[0]??'clear'
 const [title,next]=explain[code]
 const evidence=first?({
 missing:'记录存在空缺。没有记录到信号，不能直接当作没有收到信号。',
 input:first.age>=100?'距上一帧已有 '+first.age+' ms，达到示例的 100 ms 超时条件。':'最近一次挡位报文的有效标志为假。',
 parameter:'要求延迟 '+requiredMs+' ms，记录中的配置为 '+configuredMs+' ms。固定输入，仅替换延迟后，可以复现这个时刻的输出。',
 software:'使用相同挡位输入，独立规则算出的灯光命令或报警与记录不同。',
 feedback:'命令为'+(first.command?'亮':'灭')+'，反馈为'+(first.lamp?'亮':'灭')+'。本例假设两路同步。'
 })[code]:'所有采样点都满足当前检查条件。'
 return {code,title,next,evidence,firstMs:first?.ms??null,timeline,issues:[...new Set(timeline.flatMap(t=>t.issues))].map(k=>explain[k][0])}
}
export function example(kind){
 const configuredMs=kind==='parameter'?100:300
 const rows=[0,50,100,149,150,200,250,300,349,350].map(ms=>{
 const lost=kind==='input'&&ms>=100
 const on=ms<(kind==='input'||kind==='parameter'||kind==='software'?150:350)
 const frame=lost?null:{gear:ms===0?'R':'D',valid:true}
 const lamp=kind==='feedback'||kind==='missing'?ms<150:on
 return {ms,frame,command:kind==='missing'&&ms===150?null:on,fault:lost&&ms>=150,lamp}
 })
 return {requiredMs:300,configuredMs,rows}
}
