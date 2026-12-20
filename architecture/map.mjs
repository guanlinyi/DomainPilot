export const layers={
 scope:['整车功能分解','控制 · 监控 · 诊断','明确域控要完成的任务，分清上游信号和下游执行器。'],
 allocation:['软硬件分工','算力 · 时序 · 接口','给计算、通信和硬件响应分配时间预算。'],
 contract:['接口与验证策略','约定 · 验收判据','把可观察的输入和预期结果写成可复查的测试条件。'],
 app:['APP　应用逻辑与算法','目标、模式与控制量','根据输入、历史状态和参数决定本周期输出。复杂算法可以调用外部库。'],
 framework:['Framework　框架','组件调用、信号交换与任务组织','安排各组件的调用顺序，管理输入快照和状态更新。'],
 bsw:['BSW　基础软件','通信、信号解析、诊断与存储','将收到的报文转换为应用信号，核对数据质量并报告异常。'],
 bsp:['BSP　板级支持','初始化、引脚及通道映射','把逻辑端口对应到具体板卡上的收发器、输入与输出通道。'],
 drv:['DRV　外设驱动','ADC 采样、CAN 收发、PWM 输出','通过微控制器外设完成采样、收发或输出。'],
 os:['OS　操作系统','任务调度、时钟与中断','为采样、计算和发送任务提供时钟和执行机会。'],
 common:['Common','类型、工具与数学','约定共用数据类型、单位和换算方式。'],
 ext:['ExternalLib','供应商与第三方库','引入经过适配和验证的外部组件，保留来源与版本。'],
 cfg:['ProjectCfg','参数与构建配置','管理硬件选择、功能开关、标定参数和构建环境。'],
 hsi:['HSI　软硬件接口','引脚、外设、采样、通信、资源与时序','软件与硬件共同约定信号来源、接线、单位、采样周期和故障表现。'],
 input:['通信与采样','整车网络 / 传感器','信号通过收发器或采样电路进入控制器。'],
 cpu:['MCU / SoC 主控','处理器、内存、外设','在目标硬件上执行编译后的程序并与外设交换数据。'],
 output:['输出与功率驱动','信号输出 / 功率级','由输出通道或功率级驱动执行器。命令发出与执行器动作需要分别测量。'],
 power:['公共硬件　·　电源管理、时钟、复位、保护与连接器','','向系统提供稳定的电源、时间基准和复位条件。'],
 integration:['集成控制器','样件 + 目标固件','将选定版本的固件、标定与控制器样件配对，记录软硬件标识。'],
 verify:['台架与实车','功能 · 性能 · 接口','用台架、硬件在环和实车逐级验证，保留测试条件和原始记录。'],
 release:['需求闭环','证据 · 版本 · 准入','逐项核对验收证据、未关闭问题及发布审批。']
}
export const cases={
 reverse:{title:'倒车灯',status:'已实现 · 主机软件',goal:'挂入倒挡点亮，正常退出后延迟熄灭。',feedback:'↶　灯具状态与电流反馈　·　待实测',link:'/',route:[
 ['input','接收挡位','读取整车挡位和有效标志。','教学报文 0x321，未连接真实网络。'],
 ['bsw','检查报文','检查报文长度、有效性和 100 ms 超时。','已用 Eclipse OpenBSW 的 CANFrame 在主机上重放。'],
 ['app','计算何时关灯','退出倒挡后开始计时，重新挂入时取消计时。信号失效立即灭灯并报警。','已验证 300 → 500 ms 的两版控制逻辑。'],
 ['drv','发送灯光命令','把灯态和异常标志编码到输出通道。','仅构造了教学报文 0x421。未接真实 CAN 驱动。'],
 ['output','确认灯具响应','对照命令、驱动电流和实测亮灭时刻。','故障追溯支持导入同步记录，尚无真实灯具证据。'],
 ['verify','核对时间边界','对比退出前后、临界毫秒、信号丢失与恢复时的表现。','完成软件仿真和 C99 主机构建，尚缺台架与实车测量。']
 ]},
 headlight:{title:'自动大灯',status:'已实现 · 主机软件',goal:'通过两条照度阈值与两段持续时间，避免亮暗变化时频繁开关灯。',feedback:'↶　实际照度与大灯状态　·　待实测',link:'/headlight',route:[
 ['input','读取环境照度','输入照度和传感器有效标志。','已支持表单与模拟采样。'],
 ['cfg','选择阈值和时长','示例在 200 lx 以下或相等时开始开灯计时，在 500 lx 以上或相等时开始关灯计时。','可修改四个参数，尚未在实车上标定。'],
 ['app','判断持续时间','持续变暗达到 300 ms 后开灯，持续变亮达到 2000 ms 后关灯。','测试覆盖进入隧道、中途恢复、失效与恢复。'],
 ['hsi','核对传感器接口','明确光照单位、采样周期和传感器失效的上报方式。','目前使用软件变量，传感器和采样电路待确定。'],
 ['output','发出灯光命令','核对输出通道与灯具响应。','主机能给出灯态，未验证驱动器和灯具。'],
 ['verify','重放照度变化','比较更改前后的开灯时间，检查异常状态。','已有独立参考规则和编译测试，待实测。']
 ]},
 pump:{title:'水泵转速',status:'规划 · 仅架构说明',goal:'从目标转速出发，理解电机控制量和实际转速怎样形成反馈。',feedback:'↶　转速、电流、位置、温度与状态　·　规划',link:'/catalog',route:[
 ['input','接收目标转速','读取目标转速和启停条件。'],
 ['bsw','解析请求和状态','确认单位、信号有效性、超时与故障表示。'],
 ['app','计算控制量','对照目标和反馈，按选定的电机方案计算控制量。原图以 FOC 为算法示例。'],
 ['drv','安排采样与输出','明确采样触发方式、控制周期和外设通道。'],
 ['output','驱动水泵','功率级驱动电机，观察泵的实际运行状态。'],
 ['hsi','反馈转速与电流','明确测量范围、反馈时序和保护信号，再返回算法环节。'],
 ['verify','验收跟踪表现','先确认转速误差、响应时间和异常工况的验收口径。']
 ]}
}
export function mount(){
 const el=id=>document.getElementById(id),nodes=new Map(),tabs=new Map()
 function make(parent,tag,text){
 const n=document.createElement(tag);n.textContent=text;parent.append(n);return n
 }
 let current,position
 for(const [group,ids] of Object.entries({system:['scope','allocation','contract'],stack:['app','framework','bsw','bsp','drv'],shared:['os','common','ext','cfg'],hsi:['hsi'],hardware:['input','cpu','output'],power:['power'],validation:['integration','verify','release']})){
 ids.forEach((id,i)=>{
 if(i&&['system','hardware','validation'].includes(group))make(el(group),'span','→')
 const [title,note]=layers[id]
 const b=make(el(group),'button','');b.className=id==='power'?'node common':'node'
 make(b,'b',title);if(note)make(b,'small',note)
 b.onclick=()=>select(id,true);nodes.set(id,b)
 })
 }
 function select(id,manual=false){
 const item=cases[current]
 position=item.route.findIndex(step=>step[0]===id)
 const step=item.route[position]
 for(const [key,b] of nodes)b.setAttribute('aria-pressed',String(key===id))
 for(const [i,b] of Array.from(el('steps').children).entries())b.setAttribute('aria-pressed',String(i===position))
 el('selected').textContent=layers[id][0];el('role').textContent=layers[id][2]
 el('case').textContent=step?.[2]??'这是共享职责，具体分工需要结合'+item.title+'的接口、任务和选用的板卡确认。'
 el('proof').textContent=step?.[3]??(current==='pump'?'规划项，缺少水泵控制程序、目标板和测试数据。':'暂无这一层的独立工程验证记录。')
 el('position').textContent=position<0?'单独查看模块':(position+1)+' / '+item.route.length
 el('prev').disabled=position<=0
 el('next').textContent=position===item.route.length-1?'从头查看':position<0?'回到路径':'下一步 →'
 if(manual&&matchMedia('(max-width:1100px)').matches)el('selected').scrollIntoView({block:'center'})
 }
 function load(){
 const value=location.hash.slice(1)
 current=Object.hasOwn(cases,value)?value:'reverse'
 const item=cases[current]
 for(const [key,b] of tabs)b.setAttribute('aria-pressed',String(key===current))
 for(const [id,text] of Object.entries({feature:item.title,status:item.status,goal:item.goal,feedback:item.feedback}))el(id).textContent=text
 el('launch').href=item.link;el('launch').textContent=current==='pump'?'查看功能规划 →':'进入'+item.title+'开发 →'
 el('catalog').href='/catalog#'+current
 el('steps').replaceChildren()
 item.route.forEach(([id,name],index)=>{
 const b=make(el('steps'),'button','');make(b,'i',index+1);make(b,'span',name);b.onclick=()=>select(id)
 })
 select(item.route[0][0])
 }
 for(const [key,item] of Object.entries(cases)){
 const b=make(el('tabs'),'button',item.title);b.onclick=()=>{if(location.hash==='#'+key)load();else location.hash=key};tabs.set(key,b)
 }
 el('next').onclick=()=>{const r=cases[current].route;select(r[(position+1)%r.length][0])}
 el('prev').onclick=()=>select(cases[current].route[position-1][0])
 addEventListener('hashchange',load);load()
}
if(typeof document!=='undefined')mount()
