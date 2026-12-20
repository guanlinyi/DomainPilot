import { scenarios } from './reference.mjs';

function configuration({ darkLux, brightLux, onDelayMs, offDelayMs }) {
  return `暗阈值 ${darkLux} lux，亮阈值 ${brightLux} lux，点亮延时 ${onDelayMs}ms，熄灭延时 ${offDelayMs}ms`;
}

function boundary({ darkLux, brightLux, onDelayMs, offDelayMs }) {
  const offStart = onDelayMs + 10;
  const on = onDelayMs === 0
    ? `初始关灯，0ms 输入有效 ${darkLux} lux，当次点亮`
    : `初始关灯，0ms 输入并持续保持有效 ${darkLux} lux，${onDelayMs - 1}ms 仍关，${onDelayMs}ms 点亮`;
  const off = offDelayMs === 0
    ? `已亮灯，${offStart}ms 输入有效 ${brightLux} lux，当次熄灭`
    : `已亮灯，${offStart}ms 输入并持续保持有效 ${brightLux} lux，${offStart + offDelayMs - 1}ms 仍亮，${offStart + offDelayMs}ms 熄灭`;
  return { on, off };
}

export function documents(spec, previous = null) {
  // The existing independent scenario builder validates the parameter contract.
  const currentTests = scenarios(spec);
  if (previous !== null) scenarios(previous);
  const { darkLux, brightLux, onDelayMs, offDelayMs } = spec;
  const config = configuration(spec);
  const limits = boundary(spec);
  const oldLimits = previous === null ? null : boundary(previous);
  const count = currentTests.reduce((sum, scenario) => sum + scenario.rows.length, 0);
  const version = previous === null
    ? `首次建立教学需求，当前配置为${config}。`
    : `上一版配置为${configuration(previous)}。本版配置为${config}。按两版对应的阈值和延迟更新验收输入与时间，复用信号故障、状态保持和取消计时的测试意图。`;
  const comparison = previous === null
    ? `- 当前点亮边界：${limits.on}。\n- 当前关灯边界：${limits.off}。`
    : `| 验收项目 | 上一版测试条件及期望 | 本版测试条件及期望 |\n|---|---|---|\n| 点亮 | ${oldLimits.on} | ${limits.on} |\n| 熄灭 | ${oldLimits.off} | ${limits.off} |`;
  const middle = brightLux - darkLux > 1
    ? `如输入 ${darkLux + 1} lux，两个阈值之间应保持灯态并清除计时。`
    : '两阈值之间无整数 lux 取值，验收时直接切换至另一照度区间来检查取消计时。';

  return [
    {
      id: 'goal', title: '业务目标分解',
      goal: '环境变暗时自动点亮大灯，环境变亮时自动熄灭，并处理光照短时波动和传感器故障。',
      input: '教学案例的照度阈值、点亮和熄灭延时，以及上一版参数（如有）。',
      constraint: '当前参数用于功能模拟，真实车型的阈值、延时和故障策略需要需求及标定审批。',
      output: '各阶段小目标、分工、接口和可执行的验收标准。',
      body: `## 业务目标
驾驶员驶入隧道等昏暗环境时，大灯自动点亮。环境持续恢复明亮后，大灯自动熄灭。用两个不同阈值和持续时间减少光照波动导致的反复开关灯。

当前教学配置为${config}。传感器信号无效时约定强制点亮并报警。

## 小目标计划

1. 整理需求与验收条件。输入为照度阈值、延时和故障约定，约束为当前模拟参数，输出为需求文档和明确的通过标准。
2. 分析状态并设计架构。输入为需求，约束为软件每周期接收照度、有效性和时间，输出为状态转移、传感器与灯具驱动接口。
3. 并行开展硬件准备和软件实现。输入为架构接口，约束为统一的信号类型和单位，输出为待评审的硬件设计、控制器代码及独立单元测试。
4. 组织台架、正式工程、实车和发布。输入为各层验证记录，约束为实际车辆、灯具、测量条件及发布准则，输出为逐项可追溯的候选版本与验收证据。

${version}`,
    },
    {
      id: 'req', title: '需求文档',
      goal: '为自动大灯的阈值、延时、灯态保持及故障处理定义可观察的需求。',
      input: '业务目标、四项参数及上一版需求（如有）。',
      constraint: '照度等于阈值时满足对应的切换条件。计时从第一次收到有效、满足条件的输入开始。',
      output: '编号需求、软件输入输出口径和验收时间边界。',
      body: `## 本版需求
${version}

| 编号 | 功能要求 | 验收标准 |
|---|---|---|
| HL-01 | 初始灯关闭，未计时 | on=false，since=-1 |
| HL-02 | 关灯时照度 ≤ ${darkLux} lux 持续 ${onDelayMs}ms 后点亮 | ${limits.on} |
| HL-03 | 开灯时照度 ≥ ${brightLux} lux 持续 ${offDelayMs}ms 后熄灭 | ${limits.off} |
| HL-04 | 照度离开正在计时的区间 | 保持当前灯态，取消计时，下次满足条件重新起算 |
| HL-05 | 信号无效 | 本周期 on=true、fault=true、since=-1 |
| HL-06 | 信号恢复有效 | fault=false，根据当前灯态重新判断照度和计时 |

## 输入与输出

- lux 为 0～100000 的整数照度（lux），valid 为布尔有效位，now 为非负且单调不减的整数毫秒。
- on 为当前大灯目标状态，fault 为输入故障标志，since 为计时起点（ms），-1 表示未计时。
- 同一时刻允许重复输入。${middle}
- 物理灯具响应时间、照度精度和故障策略需按车型需求确认。`,
    },
    {
      id: 'analysis', title: '需求分析',
      goal: '确定需要记住的状态、各输入条件与计时的关系。',
      input: 'HL-01 至 HL-06、当前照度和计时参数。',
      constraint: '无效信号优先，正常计算使用上一周期灯态和计时起点。',
      output: '状态转移表、时间差规则及故障恢复行为。',
      body: `## 状态与判断
只看一个照度读数无法知道它持续了多久。控制器需保存上一周期灯态 previousOn 和计时起点 since（初始 -1），并使用 now-since 计算持续时间。

| 当前灯态 | 本轮输入 | 操作 |
|---|---|---|
| 任意 | valid=false | 点亮，fault=true，清除计时 |
| 关灯 | 有效且 lux ≤ ${darkLux} | ${onDelayMs === 0 ? '立即点亮' : `记录起点，持续 ${onDelayMs}ms 后点亮`} |
| 开灯 | 有效且 lux ≥ ${brightLux} | ${offDelayMs === 0 ? '立即熄灭' : `记录起点，持续 ${offDelayMs}ms 后熄灭`} |
| 任意 | 有效且未满足当前灯态对应的切换条件 | 保持并将 since 置为 -1 |

切换灯态后清除计时。有效输入使 fault=false。无效信号强制亮灯后恢复有效明亮输入，按熄灭延时 ${offDelayMs}ms 重新计时。

${middle}`,
    },
    {
      id: 'arch', title: '架构分析',
      goal: '定义光照输入、时间服务、灯光控制和物理驱动的分工。',
      input: '系统需求、状态转移表、车辆传感器及灯具待确认资料。',
      constraint: '真实传感器、输入通信、调度周期、输出电路和诊断接口需确认。',
      output: '待评审的组件接口表和硬件软件分工。',
      body: `## 数据从哪里来，到哪里去

| 组件 | 输入 | 输出 |
|---|---|---|
| 照度传感器及信号接收 | 环境光、信号诊断信息 | lux（lux）、valid |
| 时间服务 | 控制器计时源 | now（ms） |
| 自动大灯软件 | lux、valid、now、历史灯态和计时 | on、fault、新计时 |
| 大灯驱动接口 | on 及硬件诊断 | 灯具控制命令和可用的硬件反馈 |

接口设计时需核对照度量程、精度、信号刷新及故障有效位来源。软件延时 ${onDelayMs}ms / ${offDelayMs}ms 需要结合真实任务周期确定计时分辨率。硬件及软件以统一接口并行准备。`,
    },
    {
      id: 'hardware', title: '硬件开发（并行）',
      goal: '准备光照采集、控制器和灯具驱动的物理连接及测量条件。',
      input: '接口表、候选照度传感器、车辆供电和大灯规格。',
      constraint: '传感器接线与输出形式、驱动电路、灯具供电及负载须依据实际规格。',
      output: '待评审的传感器和灯具接口、原理图、样件与硬件测试方案。',
      body: `## 硬件任务

- 照度传感器负责将环境光转换为可用信号，核对安装位置、量程和故障识别方式。软件的 ${darkLux} lux / ${brightLux} lux 阈值需要与实际照度标定关联。
- 灯具驱动接收开关灯命令并控制实际灯具，需核对负载、电压、电流、接插件及可用反馈。
- 准备可控制照度和故障输入的台架条件，以及记录输入信号、驱动命令和灯具状态的测量点。

完成标准为接口和硬件方案经过项目评审，样件具备相应的硬件测试记录。以上为待执行计划。`,
    },
    {
      id: 'code', title: '软件开发与代码（并行）',
      goal: '依据需求和接口实现自动大灯周期更新函数。',
      input: '需求编号、状态转移、当前参数和上一版代码（如有）。',
      constraint: '每周期以当前输入、上一周期灯态和计时起点计算，故障优先。',
      output: '待生成和评审的控制器代码、接口及需求对应关系。',
      body: `## 实现任务

1. 按 HL-01 初始化灯态为关闭，since=-1。
2. 按 HL-02、HL-03 使用当前阈值 ${darkLux} lux、${brightLux} lux 和延时 ${onDelayMs}ms、${offDelayMs}ms 判断切换。
3. 按 HL-04 取消失效的计时，达到延时时清除计时并切换灯态。
4. 按 HL-05、HL-06 处理无效和恢复，有效输入按当前灯态继续判断。

${version}

生成代码需能够用模拟周期输入独立执行，并输出灯态、故障标志和下一周期计时状态。实际执行与正确性由随后的单测报告判定。`,
    },
    {
      id: 'unit', title: '代码单元测试',
      goal: '使用独立期望的逐周期输入输出验证控制器实际代码。',
      input: '待测控制器代码、当前参数和独立需求用例。',
      constraint: '每组重新初始化灯态和计时，用模拟时间，期望值由需求定义。',
      output: '待执行的测试报告，记录场景、实际输出、预期输出和失败位置。',
      body: `## 测试计划

${comparison}

当前计划执行 ${currentTests.length} 组场景，共 ${count} 个周期。覆盖阈值等号和时间边界、进出隧道、${brightLux - darkLux > 1 ? '中间区小幅波动、' : ''}计时取消和重启、故障与恢复。

每个周期比较 on、fault、since。故障时必须立即点亮并清除计时。恢复有效明亮输入后，等待 ${offDelayMs}ms 才熄灭。失败记录用于定位对应需求并重新运行全部用例。实际通过情况以测试执行结果为准。`,
    },
    {
      id: 'bench', title: '软硬件集成台架',
      goal: '将实际传感器、控制器和灯具连接起来，验证信号及物理灯态。',
      input: '硬件接口、样件及测试记录、软件单测结果、台架方案。',
      constraint: '确认接线、供电和测量设备，物理输出响应的允许偏差由系统需求确定。',
      output: '待执行台架用例、输入信号与灯具实测记录和问题清单。',
      body: `## 待开展的集成试验

| 测试条件 | 观测内容 |
|---|---|
| 控制光照到 ${darkLux} lux 附近 | 传感器读数、有效位、${onDelayMs}ms 软件点亮计时及实际亮灯时刻 |
| 控制光照到 ${brightLux} lux 附近 | 传感器读数、${offDelayMs}ms 软件关灯计时及实际灭灯时刻 |
| 短时照度波动 | 计时是否取消及实际灯态是否符合需求 |
| 按约定注入传感器异常及恢复 | fault、控制命令、实际大灯状态和恢复计时 |

记录样件、软件版本和测量设备，分别核对软件动作时刻与灯具物理状态。此阶段需要实际台架证据。`,
    },
    {
      id: 'integration', title: '正式版本集成',
      goal: '将满足集成条件的自动大灯模块纳入完整域控软件。',
      input: '控制代码、消息和驱动接口、配置、单测及台架证据。',
      constraint: '核对软件与硬件版本、调度周期，确认实际照度参数的审批和接口兼容情况。',
      output: '待构建的正式候选版本、变更记录和回归报告。',
      body: `## 集成计划

- 核对当前教学配置 ${config} 与正式车型待确认的标定参数。
- 接入车辆信号输入、时间服务和大灯驱动，验证软件能在规定周期更新。
- 构建候选版本，按 HL-01 至 HL-06 运行集成和相关灯光功能回归，记录版本及结果。

${version}

正式候选版本、车型标定与集成证据需按项目流程落实。`,
    },
    {
      id: 'vehicle', title: '实车验证',
      goal: '核对真实道路光照条件下的传感器、控制命令和灯光响应。',
      input: '完成规定前置验证的候选版本、目标车辆及实车测试方案。',
      constraint: '使用项目确认的阈值和延迟、车辆与测试场地，以及对应信号记录和测量条件。',
      output: '待执行的车辆测试工况、实测数据和需求核对报告。',
      body: `## 计划测试工况

- 驶入及驶出隧道，记录传感器照度、有效位、控制命令和真实大灯状态及时间。教学时使用 ${darkLux} lux / ${brightLux} lux、${onDelayMs}ms / ${offDelayMs}ms 模拟这些条件。
- 明暗短时变化时，检查灯态和计时行为是否满足经确认的整车要求。
- 按车辆试验方案检查传感器异常及恢复，记录实际灯动作与诊断信息。

车型及工况、真实测量和允许偏差需确认后据此判定。教学模拟的通过结果与实车测量分别记录。`,
    },
    {
      id: 'release', title: '验证与发布',
      goal: '汇总从需求到真实车辆的验证证据，形成候选交付版本。',
      input: '需求版本、软硬件设计、代码及构建产物、各层测试和问题处理记录。',
      constraint: '量产发布须依据车型正式审批和项目发布准则，核对版本及证据一致性。',
      output: '待审查的发布包、版本清单、验证报告及变更记录。',
      body: `## 发布核对计划

| 核对事项 | 所需证据 |
|---|---|
| HL-01 至 HL-06 | 每项需求的单测、台架、集成及相应车辆验证证据 |
| 教学参数与车型标定 | 当前教学配置 ${config} 及车型正式审批记录 |
| 版本和变更 | 源码、硬件、配置、构建产物及回归记录 |
| 遗留问题 | 问题清单及项目责任方处理决定 |

${version}

完成发布的依据为项目规定的验收和审批记录。本份文档描述后续工作及完成条件。`,
    },
  ];
}
