// Resolve only the verifiable parts of this teaching requirement before generation.
function chineseInt(raw){
 const chars='零一二三四五六七八九'
 raw=raw.replaceAll('两','二').replaceAll('〇','零')
 if(!/[十百千]/.test(raw))return Number([...raw].map(c=>chars.indexOf(c)).join(''))
 let sum=0,digit=null,prev=10000
 for(const c of raw){
 const n=chars.indexOf(c)
 if(n>=0){if(digit!==null&&digit!==0)return NaN;digit=n;continue}
 const unit=({十:10,百:100,千:1000})[c]
 if(!unit||unit>=prev)return NaN
 sum+=(digit??1)*unit;digit=null;prev=unit
 }
 if(prev>10&&digit>0&&!raw.includes('零'))return NaN
 return sum+(digit??0)
}
export function analyse(text,base=null){
 const s=text.normalize('NFKC').replace(/\s+/g,'').replaceAll('倒档','倒挡')
 const ask=(message,choices=[])=>({message,choices})
 if(/先别|先不|不要改|不要调|不改|别改|取消|不确定|还没|不执行|暂缓|暂不|为什么|是否|[?？]|合适吗|怎么样|只是问|仅讨论|只分析|可以吗|可不可以|能否/.test(s))
 return ask('当前输入包含疑问、取消或尚未确认的意图。未启动开发，也没有修改上一版。确定要改时请给出明确指令。')
 if(/雨刮|车窗|天窗|水泵|空调|大灯|转向灯|刹车灯|制动灯|雾灯|双闪/.test(s))
 return ask('当前可执行工程只支持倒车灯。请先单独说明倒车灯的行为，其他功能需要建立独立的工程和测试。')
 if(/(信号|挡位|输入).{0,5}(无效|丢失|异常|失效|断开).{0,16}(不报警|不告警|不报错|不灭|继续亮|保持亮|延迟|等待|不关)|不要报警|取消报警|不报警|禁止报警/.test(s))
 return ask('这与示例的异常处理规则冲突。当前约定是信号无效立即关灯并持续报警。请先核对失效策略。')
 if(/延迟.{0,12}(点亮|开灯|亮起)|闪烁|渐灭|渐亮/.test(s))return ask('现在只支持调整正常退出倒挡后的关灯时间，不能改变点亮方式。')
 if((!base&&!/倒车灯|倒挡|倒车时/.test(s))||(base&&!/倒车灯|倒挡|倒车时|调整|改|关灯|灭灯|熄灭|延迟|缩短|延长|再加|加上|减少|提前|增加/.test(s)))return ask('你要控制的是倒车灯吗？请说明进入和退出倒挡时的行为。',['挂倒挡时点亮倒车灯，退出倒挡后立即灭灯。'])
 let times=[]
 for(const m of s.matchAll(/([-+]?\d+(?:\.\d+)?|[零〇一二两三四五六七八九十百千]+|半)(毫秒|ms|秒|s)/gi)){
 const num=m[1]==='半'?.5:/^[+-]?\d/.test(m[1])?Number(m[1]):chineseInt(m[1])
 const factor=/^(s|秒)$/i.test(m[2])?1000:1
 times.push(Math.round(num*factor*1e6)/1e6)
 }
 if(times.some(t=>!Number.isInteger(t)||t<0||t>5000))return ask('请给出 0 到 5000 之间的整数毫秒。0 毫秒表示退出倒挡时立即灭灯。')
 if(times.length===2&&base&&times[0]===base.delay&&/(改成|调整为|改为|变为|调到|改到)/.test(s))times.shift()
 if(times.length>1)return ask('同一句话中有多个时间，请只给出正常退出倒挡后的关灯延迟。',[...new Set(times)].map(n=>(base?'改成':'退出倒挡后延迟')+n+'毫秒熄灭'))
 const immediate=/(退出倒挡|离开倒挡|退出|挂回|改成|改为|倒车灯).{0,6}(立即|立刻|马上)(关闭|灭灯|关灯|熄灭|灭)/.test(s.split(/信号无效|挡位无效|输入无效|信号异常/)[0])
 if(immediate&&times.length&&times[0]!==0)return ask('正常退出时既要求立即关灯又指定了延时。请确认采用哪一个。',['退出倒挡立即熄灭','退出倒挡延迟'+times[0]+'毫秒熄灭'])
 if(times.length===0&&!immediate){
 const v=base?.delay??300
 return ask('还缺一个关灯条件。正常退出倒挡后，是立即灭灯，还是再保持一段时间？信号无效时仍立即关灯并报警。',['挂倒挡时点亮，退出倒挡立即熄灭','挂倒挡时点亮，退出倒挡延迟'+(v||300)+'毫秒熄灭'])
 }
 if(/增加|加上|再加|缩短|减少|减去|加长|延长|提前/.test(s)&&!/(变为|延长至|延长到|缩短到|缩短至|改为|改成)/.test(s)){
 if(!base)return ask('这是相对时间。请先选择已有版本，或直接说最终的关灯延迟。')
 const value=base.delay+(/缩短|减少|减去|提前/.test(s)?-1:1)*times[0]
 return ask('当前为 '+base.delay+' 毫秒，请确认修改后的总延迟。',value>=0&&value<=5000?['改成'+value+'毫秒']:[])
 }
 return {delay:times[0]??0}
}
