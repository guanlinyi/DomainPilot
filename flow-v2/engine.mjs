import { example, readEvidence, diagnoseTrace } from '../diagnosis/trace.mjs';
import { buildTree } from '../diagnosis/tree.mjs';
import { intent } from '../diagnosis/inquiry.mjs';

const kinds = ['input', 'parameter', 'feedback', 'software', 'missing', 'clear'];
const issueBranch = {
  input: 'input', parameter: 'control', software: 'control',
  feedback: 'output', missing: 'data', clear: 'control'
};
const light = value => value == null ? '未记录' : value ? '亮' : '灭';
const alert = value => value == null ? '未记录' : value ? '报警' : '无报警';
const validity = value => value == null ? '未知' : value ? '可用' : '不可用';
const time = value => value == null ? '未知' : `${value} ms`;
const pair = (command, fault) => `${light(command)}，${alert(fault)}`;
const matches = (point, expected) => point.command === expected.expected && point.fault === expected.expectedFault;
const known = value => typeof value === 'boolean';

function node(id, title, input, operation, output, status, evidence, children = []) {
  return { id, title, input: String(input), operation, output, status, evidence, children };
}

function parent(raw, input, operation, output, children) {
  const status = { ok: 'ok', flag: 'error', unknown: 'unknown' }[raw.state];
  return node(raw.id, raw.title, input, operation, output, status,
    `${time(raw.ms)} · ${raw.facts.map(([key, value]) => `${key} ${value}`).join('；')}。${raw.detail}`, children);
}

export function getTrace(kind = 'input') {
  if (typeof kind === 'string') {
    if (!kinds.includes(kind)) throw new Error(`未知的教学案例 ${kind}。`);
    return example(kind);
  }
  if (!kind || typeof kind !== 'object' || Array.isArray(kind)) {
    throw new Error('请输入案例名称或导入诊断 JSON 对象。');
  }
  return readEvidence(kind);
}

function questionScope(question) {
  const text = String(question ?? '').normalize('NFKC').trim();
  if (!text) return { target: 'overall' };
  if (/退出.{0,8}后\s*\d+/.test(text)) return { error: '请指定记录起点后的绝对时刻，例如记录第 150 毫秒。' };
  const target = intent(text);
  if (target === 'other' && /雨刮|大灯|车窗|空调|气囊|转向灯|刹车|轮速|胎压|电池|温度|扭矩|电机|影像|雷达|视频|摄像头/.test(text)) {
    return { error: '当前诊断记录只覆盖倒车灯，请选择该功能的故障现象。' };
  }
  const times = [...text.matchAll(/([+-]?\d+(?:\.\d+)?)\s*(毫秒|ms|秒|s)/gi)]
    .map(match => Number(match[1]) * (/^(秒|s)$/i.test(match[2]) ? 1000 : 1));
  const pointQuery = /时刻|那一刻|第\s*\d|在\s*\d|(?:ms|毫秒|秒)\s*(时|那|为啥|为什么|发生|有没|是|的|查)|^\s*\d+(?:\.\d+)?\s*(?:毫秒|ms|秒|s)\s*[?？]?$/i.test(text);
  const parameterQuery = /(?:延迟|参数|标定|配置|设置|设成|间隔|超时|门限|阈值).{0,12}\d|\d+\s*(?:ms|毫秒|秒|s).{0,5}(?:延迟|参数|标定|配置|间隔|超时|门限|阈值)/i.test(text);
  const timed = pointQuery || times.length > 0 && !parameterQuery;
  if (timed && times.length !== 1) return { error: '请指定一个记录时刻并带上单位，例如第 150 毫秒为什么灭灯。' };
  if (target === 'other' && !timed) return { error: '这份记录支持排查倒车灯的挡位、关灯命令、报警及灯具反馈。请指定要查的现象。' };
  return { target: target === 'other' ? 'overall' : target, when: timed ? times[0] : undefined };
}

function noScope(message, evidence) {
  const steps = [node('scope', '确认排查范围', '当前的诊断问题', '核对支持的记录及时间点',
    message, 'unknown', evidence)];
  return { summary: message, steps, focus: ['scope'], next: message };
}

function rawFrame(frame) {
  if (frame === undefined) return '接收情况未记录';
  if (frame === null) return '已记录无新帧';
  return `${frame.gear} 挡，有效标志 ${frame.valid}`;
}

function recordNode(data, rows, point, index, branch) {
  const sample = data.rows[index];
  const fields = [
    node('data-command', '控制命令', 'command', '核对布尔值', light(sample.command), known(sample.command) ? 'ok' : 'unknown', `原始记录 command = ${String(sample.command)}`),
    node('data-alarm', '报警', 'fault', '核对布尔值', alert(sample.fault), known(sample.fault) ? 'ok' : 'unknown', `原始记录 fault = ${String(sample.fault)}`),
    node('data-lamp', '灯具反馈', 'lamp', '核对布尔值', light(sample.lamp), known(sample.lamp) ? 'ok' : 'unknown',
      data.source === 'software-can' ? 'CAN 软件重放不采集物理灯态。' : `原始记录 lamp = ${String(sample.lamp)}`)
  ];
  const incomplete = !known(sample.command) || !known(sample.fault) || !known(sample.lamp) && data.source !== 'software-can';
  const missing = fields.filter(field => field.status === 'unknown' && !(field.id === 'data-lamp' && data.source === 'software-can'));
  const children = [
    node('data-time', '采样时刻', `${rows.length} 个采样点`, '验证时间严格递增，查找指定采样点', `定位第 ${index + 1} 点 · ${time(point.ms)}`, 'ok',
      `全段 ${time(rows[0].ms)} 至 ${time(rows.at(-1).ms)}；上一点 ${time(rows[index - 1]?.ms)}；下一点 ${time(rows[index + 1]?.ms)}。`),
    node('data-frame', '原始挡位记录', 'frame', '区分收到报文、无新帧与未记录', rawFrame(sample.frame), sample.frame === undefined || point.valid == null || point.age == null ? 'unknown' : 'ok',
      `第 ${index + 1} 行 frame = ${String(JSON.stringify(sample.frame))}。${point.valid == null ? '此前输入记录有缺失或尚无可确认接收时间。' : ''}`),
    node('data-fields', '控制和反馈字段', 'command / fault / lamp', '逐字段检查记录是否存在', incomplete ? `需补充 ${missing.map(field => field.title).join('、')}` : '当前来源要求的字段已记录', incomplete ? 'unknown' : 'ok',
      `原始记录 · ${light(sample.command)}、${alert(sample.fault)}、灯具反馈${light(sample.lamp)}。`, fields),
    node('data-source', '记录来源', data.source ?? '同步采样 JSON / 教学案例', '识别软件联测记录与灯具反馈字段',
      data.source === 'software-can' ? '主机软件 CAN 重放' : '同步采样记录格式', 'ok', data.buildId ? `记录中的构建编号 ${data.buildId}。` : '当前输入没有独立的构建编号。')
  ];
  return parent(branch, `同一采样点 ${time(point.ms)}`, '检查时间、输入及输出字段', branch.detail, children);
}

function inputNode(data, point, index, branch) {
  const sample = data.rows[index];
  const previous = point.age == null ? null : data.rows.find(row => row.ms === point.ms - point.age);
  const ageKnown = point.age != null && point.valid != null;
  const gap = previous && data.rows.find(row => row.ms > previous.ms && row.ms <= point.ms && row.frame === null);
  const raw = previous?.frame;
  const timeout = ageKnown && point.age >= 100;
  const ageStatus = !ageKnown ? 'unknown' : timeout ? 'error' : 'ok';
  const children = [
    node('input-reception', '接收记录', rawFrame(sample.frame), '回查最近一次明确记录接收的挡位报文',
      previous ? `${time(previous.ms)} · ${rawFrame(raw)}` : '尚无可确认的接收时刻', point.valid == null || !previous ? 'unknown' : 'ok',
      gap ? `最后一帧后首个记录无新帧的采样点为 ${time(gap.ms)}。` : '当前范围没有额外的无新帧记录。'),
    node('input-age', '报文新鲜度', `当前 ${time(point.ms)}；上次接收 ${time(previous?.ms)}`, '当前采样时刻减去最近接收时刻',
      ageKnown ? `${point.age} ms` : '无法确认间隔', ageStatus, ageKnown ? `${point.ms} - ${previous.ms} = ${point.age} ms。` : '输入记录缺失，无法确认完整接收历史。', [
        node('input-timeout', '超时条件', ageKnown ? `${point.age} ms` : '间隔未知', '与教学规则的 100 ms 门限比较',
          ageKnown ? timeout ? `${point.age} ≥ 100 ms，超时` : `${point.age} < 100 ms，未超时` : '无法判定', ageStatus,
          '独立控制规则要求最近一次接收间隔小于 100 ms。')
      ]),
    node('input-validity', '报文有效标志', previous ? `最近记录 valid = ${raw.valid}` : '有效标志未确认', '验证有效标志为 true',
      !ageKnown ? '未知' : raw.valid ? '有效标志为真' : '有效标志为假', !ageKnown ? 'unknown' : raw.valid ? 'ok' : 'error',
      previous ? `对应 ${time(previous.ms)} 收到的 ${raw.gear} 挡报文。` : '尚无可核对的报文。'),
    node('input-result', '送入控制器的输入', '最近挡位、有效标志、接收间隔', '合并报文有效性和超时检查', ageKnown ? validity(point.valid) : '未知',
      !ageKnown ? 'unknown' : point.valid ? 'ok' : 'error', `${time(point.ms)} · 独立规则输出 ${pair(point.expected, point.expectedFault)}。`)
  ];
  return parent(branch, `同一采样点 ${time(point.ms)}`, '沿接收记录核对挡位可信度与超时', ageKnown ? validity(point.valid) : '未知', children);
}

function timerContext(data, rows, index) {
  let gear = null;
  const gears = data.rows.slice(0, index + 1).map(sample => {
    if (sample.frame) gear = sample.frame.gear;
    return gear;
  });
  const current = rows[index];
  if (current.valid == null || current.age == null) return { message: '挡位的接收历史不完整。', status: 'unknown' };
  if (!current.valid) return { message: '无效或超时输入会让规则关闭灯光、报警并清除退出计时状态。', status: 'ok' };
  if (gears[index] === 'R') return { message: '当前有效挡位为 R，规则打开灯光并清除退出计时状态。', status: 'ok' };
  let start = index;
  while (start > 0 && rows[start - 1].valid === true && gears[start - 1] !== 'R') start--;
  if (start === 0 || rows[start - 1].valid !== true || gears[start - 1] !== 'R') {
    return { message: '当前有效挡位不是 R，本段可确认输入中未观察到有效 R 转向非 R 的起点。', status: 'unknown' };
  }
  const exit = rows[start].ms;
  return { message: `记录中最后一个有效 R 采样为 ${time(rows[start - 1].ms)}，之后首次观察到有效非 R 为 ${time(exit)}。`,
    status: 'ok', exit, elapsed: current.ms - exit };
}

function controlNode(data, rows, point, configured, index, branch) {
  const timer = timerContext(data, rows, index);
  const canCompare = known(point.command) && known(point.fault) && known(point.expected) && known(point.expectedFault);
  const configKnown = configured && known(configured.expected) && known(configured.expectedFault);
  const configuredMatches = configKnown && canCompare && matches(point, configured);
  const requirementMatches = canCompare && matches(point, point);
  const compareField = (id, title, actual, wanted, format) => node(id, title, '实际记录与独立规则输出', '逐字段比较',
    `${format(actual)} / ${format(wanted)}`, !known(actual) || !known(wanted) ? 'unknown' : actual === wanted ? 'ok' : 'error', `采样点 ${time(point.ms)}。`);
  const parameterDiff = data.configuredMs != null && data.configuredMs !== data.requiredMs;
  const timerChildren = timer.exit == null ? [] : [
    node('control-origin', '退出倒挡的采样时刻', '有效挡位序列', '定位连续非 R 段的起始采样点', time(timer.exit), 'ok', timer.message),
    node('control-elapsed', '退出后的时间', `${time(point.ms)} / ${time(timer.exit)}`, '计算退出后经过的时间，与延迟参数比较',
      `${timer.elapsed} ms；要求 ${time(data.requiredMs)}；记录配置 ${time(data.configuredMs)}`, 'ok', `${point.ms} - ${timer.exit} = ${timer.elapsed} ms。`)
  ];
  const children = [
    node('control-parameter', '要求与记录配置', 'requiredMs / configuredMs', '读取两个参数并比较',
      `${time(data.requiredMs)} / ${time(data.configuredMs)}`, data.configuredMs == null ? 'unknown' : parameterDiff ? 'warn' : 'ok',
      data.configuredMs == null ? '没有记录运行配置。' : `记录参数差值 ${data.configuredMs - data.requiredMs} ms。`),
    node('control-timer', '计时起点与经过时间', '同一段有效挡位序列', '定位从有效 R 转到有效非 R 的记录',
      timer.elapsed == null ? timer.message : `从 ${time(timer.exit)} 起经过 ${time(timer.elapsed)}`, timer.status, timer.message, timerChildren),
    node('control-replay', '独立规则重放', '相同的全段挡位及采样时间', '分别按要求参数与记录配置执行现有控制规则',
      `要求 ${pair(point.expected, point.expectedFault)}；配置 ${configured ? pair(configured.expected, configured.expectedFault) : '未知'}`,
      !canCompare ? 'unknown' : requirementMatches ? 'ok' : 'error', '使用 diagnosis/trace.mjs 的独立控制器从记录起点顺序重放。', [
        node('control-required', '按要求延迟重放', `${time(data.requiredMs)} · 同一输入序列`, '运行独立控制规则', pair(point.expected, point.expectedFault),
          !known(point.expected) || !known(point.expectedFault) ? 'unknown' : 'ok', `重放到 ${time(point.ms)} 的规则输出。`),
        node('control-configured', '按记录配置重放', `${time(data.configuredMs)} · 同一输入序列`, '只替换规则延迟值，比较实测命令和报警',
          configured ? pair(configured.expected, configured.expectedFault) : '配置未知，无法重放', !configKnown || !canCompare ? 'unknown' : configuredMatches ? 'ok' : 'error',
          !configKnown || !canCompare ? '缺少可验证的配置或输出记录。' : configuredMatches ? '按此参数重放的命令和报警均与记录一致。' : '按此参数重放仍与记录有差异。')
      ]),
    node('control-compare', '对照记录与要求', `实际 ${pair(point.command, point.fault)}；要求 ${pair(point.expected, point.expectedFault)}`, '比较命令和报警',
      !canCompare ? '证据不足' : requirementMatches ? '命令及报警均一致' : '存在输出差异', !canCompare ? 'unknown' : requirementMatches ? 'ok' : 'error', branch.detail, [
        compareField('control-command', '灯光命令', point.command, point.expected, light),
        compareField('control-alarm', '故障报警', point.fault, point.expectedFault, alert)
      ])
  ];
  return parent(branch, `挡位输入与参数 · ${time(point.ms)}`, '按独立规则重放，比较命令与报警', branch.detail, children);
}

function outputNode(data, point, branch) {
  const comparable = known(point.command) && known(point.lamp);
  const same = comparable && point.command === point.lamp;
  const children = [
    node('output-command', '控制指令', 'command', '读取实际控制命令', light(point.command), known(point.command) ? 'ok' : 'unknown', `采样 ${time(point.ms)}。`),
    node('output-lamp', '灯具反馈', 'lamp', '读取同一采样点的灯具反馈', light(point.lamp), known(point.lamp) ? 'ok' : 'unknown',
      data.source === 'software-can' ? '来源是主机 CAN 软件重放，未测实际灯具。' : `采样 ${time(point.ms)}。`),
    node('output-compare', '命令与反馈一致性', `${light(point.command)} / ${light(point.lamp)}`, '比较同一时刻两路布尔值',
      !comparable ? '无法比较' : same ? '命令与反馈一致' : '命令与反馈不一致', !comparable ? 'unknown' : same ? 'ok' : 'error',
      '此项比较依赖两路记录时钟对齐的假设。', [
        node('output-clock', '反馈采集时序', '当前同步记录格式', '确认反馈采集延迟与时钟关系', '需要通道时钟与独立反馈测量', 'unknown',
          '这些附加测量未包含在当前格式中，无法独立验证时钟偏移。'),
        node('output-hardware', '驱动、供电、灯具', '实际命令与反馈', '核对进一步的物理测量', '具体部件状态待确认', 'unknown',
          '当前输入无驱动电压、供电或独立灯具状态测量。')
      ])
  ];
  return parent(branch, `同一采样点 ${time(point.ms)}`, '比较控制指令与灯具反馈', branch.detail, children);
}

function comparison(data, branches, point, index, configured) {
  const baseline = pair(point.expected, point.expectedFault);
  let changed;
  let variable;
  if (point.issues.includes('parameter') && configured) {
    changed = configured;
    variable = `规则延迟从 ${time(data.requiredMs)} 改为 ${time(data.configuredMs)}；挡位输入及时间固定`;
  } else if (point.issues.includes('input')) {
    const previous = point.age == null ? null : data.rows.findIndex(row => row.ms === point.ms - point.age);
    if (point.age >= 100 && data.rows[index].frame === null && data.rows[previous]?.frame?.valid) {
      const replacement = data.rows[previous].frame;
      const rows = data.rows.map((sample, i) => i === index ? { ...sample, frame: { ...replacement } } : sample);
      changed = diagnoseTrace({ ...data, rows }).timeline[index];
      variable = `仅在 ${time(point.ms)} 补入上一帧 ${replacement.gear} 挡有效报文；其他采样及参数固定`;
    } else if (previous != null && data.rows[previous]?.frame?.valid === false && point.age < 100) {
      const rows = data.rows.map((sample, i) => i === previous ? { ...sample, frame: { ...sample.frame, valid: true } } : sample);
      changed = diagnoseTrace({ ...data, rows }).timeline[index];
      variable = `仅将 ${time(data.rows[previous].ms)} 报文的有效标志改为真；其余字段固定`;
    }
  } else if (point.issues.includes('software') && configured && data.requiredMs !== data.configuredMs) {
    changed = configured;
    variable = `仅将规则延迟从 ${time(data.requiredMs)} 改为 ${time(data.configuredMs)}；输入及时间固定`;
  }
  if (!changed) {
    const output = point.issues.length ? '现有证据不足以构造有依据的单变量运行对照。' : '保留当前采样作为回归检查点。';
    return node('experiment', '单变量对照', `原记录 · ${time(point.ms)}`, '评估当前记录可支持的模拟对照', output,
      point.issues.length ? 'unknown' : 'ok', branches[issueBranch[point.issues[0] ?? 'clear']].action);
  }
  const result = pair(changed.expected, changed.expectedFault);
  const sameAsRecord = matches(point, changed);
  const differs = point.expected !== changed.expected || point.expectedFault !== changed.expectedFault;
  const children = [
    node('experiment-baseline', '原始规则输出', '原输入及要求参数', '保留原始规则重放', baseline, 'ok', `采样点 ${time(point.ms)}，实际记录 ${pair(point.command, point.fault)}。`),
    node('experiment-variable', '唯一干预', '原数据的独立副本', '仅改变所列变量', variable, 'ok', '原始记录保留，模拟副本单独计算。'),
    node('experiment-result', '再次重放结果', variable, '以相同诊断规则重新执行', result, 'ok',
      differs ? `模拟规则输出由 ${baseline} 变为 ${result}。` : `模拟规则输出保持 ${result}。`),
    node('experiment-conclusion', '对照结果解读', `模拟 ${result}；记录 ${pair(point.command, point.fault)}`, '比较两组输出',
      sameAsRecord ? '模拟输出与原记录一致' : '模拟输出与原记录存在差异', sameAsRecord ? 'ok' : 'warn',
      '该结果说明当前变量在独立规则中的作用；实际输入、运行参数和硬件状态仍需现场记录复核。')
  ];
  return node('experiment', '单变量对照', `原记录 · ${time(point.ms)}`, '构造独立副本并重放', `${baseline} → ${result}`, 'ok',
    `模拟条件：${variable}。`, children);
}

function focusPath(branch, point, data, index) {
  if (branch === 'input') {
    if (point.age == null || point.valid == null) return ['input', 'input-reception'];
    if (point.age >= 100) return ['input', 'input-age', 'input-timeout'];
    return ['input', 'input-validity'];
  }
  if (branch === 'control') {
    if (point.issues.includes('parameter')) return ['control', 'control-replay', 'control-configured'];
    if (known(point.command) && known(point.expected) && point.command !== point.expected) return ['control', 'control-compare', 'control-command'];
    if (known(point.fault) && known(point.expectedFault) && point.fault !== point.expectedFault) return ['control', 'control-compare', 'control-alarm'];
    return ['control', 'control-replay', 'control-required'];
  }
  if (branch === 'output') return ['output', 'output-compare'];
  if (data.rows[index].frame === undefined || point.valid == null || point.age == null) return ['data', 'data-frame'];
  if (!known(point.command)) return ['data', 'data-fields', 'data-command'];
  if (!known(point.fault)) return ['data', 'data-fields', 'data-alarm'];
  if (!known(point.lamp) && data.source !== 'software-can') return ['data', 'data-fields', 'data-lamp'];
  return ['data', 'data-time'];
}

export function tracePlan(data, question = '') {
  const input = getTrace(data);
  const report = diagnoseTrace(input);
  const rows = report.timeline;
  const scope = questionScope(question);
  if (scope.error) {
    const result=noScope(scope.error, `当前记录共 ${rows.length} 个采样点。`);
    return {...result,stages:result.steps.map(step=>({preview:{...step,output:'待核对',children:[]},run:()=>step}))};
  }
  const originalTree = buildTree(input, report);
  const branchPoint = originalTree.nodes.find(item => item.id === scope.target)?.ms;
  const when = scope.when ?? branchPoint ?? report.firstMs ?? rows.at(-1).ms;
  const index = rows.findIndex(row => row.ms === when);
  if (index < 0) {
    const before = rows.filter(row => row.ms < when).at(-1);
    const after = rows.find(row => row.ms > when);
    const neighbors = [before, after].filter(Boolean).map(row => time(row.ms)).join('、');
    const result=noScope(`没有 ${time(when)} 的采样，无法确认该时刻的输出。`, `相邻记录 ${neighbors || '无'}。`);
    return {...result,stages:result.steps.map(step=>({preview:{...step,output:'待核对',children:[]},run:()=>step}))};
  }
  const point = rows[index];
  const tree = buildTree(input, { ...report, firstMs: point.ms, timeline: [point] });
  const branches = Object.fromEntries(tree.nodes.map(item => [item.id, item]));
  const selected = scope.target === 'overall' ? issueBranch[point.issues[0] ?? 'clear'] : scope.target;
  const configured = input.configuredMs == null ? null : diagnoseTrace({ ...input, requiredMs: input.configuredMs }).timeline[index];
  const stage = (id,title,operation,run) => ({preview:node(id,title,`采样 ${point.ms} ms`,operation,'待核对','unknown',''),run});
  const stages = [
    stage('data',branches.data.title,'检查原始采样记录',()=>recordNode(input,rows,point,index,branches.data)),
    stage('input',branches.input.title,'核对报文接收及有效性',()=>inputNode(input,point,index,branches.input)),
    stage('control',branches.control.title,'重放控制逻辑及参数',()=>controlNode(input,rows,point,configured,index,branches.control)),
    stage('output',branches.output.title,'核对命令与反馈',()=>outputNode(input,point,branches.output)),
    stage('experiment','单变量对照','用独立副本进行对照',()=>comparison(input,branches,point,index,configured))
  ];
  // The original report remains visible while all expanded branches use one and the same sample.
  const overall = report.firstMs == null ? report.title : `整段首个异常 ${time(report.firstMs)} · ${report.title}`;
  const hit = branches[selected];
  const selectedDescription = scope.target === 'overall' && when === report.firstMs ? report.evidence : hit.detail;
  const next = selected === issueBranch[report.code] && when === report.firstMs ? report.next :
    hit.state === 'ok' && branches.input.state === 'flag' ? branches.input.action : hit.action;
  const issue=point.issues.find(value=>issueBranch[value]===selected)??'clear';
  return {summary:`${overall}。当前展开 ${time(point.ms)} · ${selectedDescription}`,stages,focus:focusPath(selected,point,input,index),next,pointMs:point.ms,branch:selected,issue};
}

export function traceSteps(data, question = '') {
  const {stages,...context}=tracePlan(data,question);
  return {...context,steps:stages.map(stage=>stage.run())};
}
