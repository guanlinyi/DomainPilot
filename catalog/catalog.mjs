export const catalog = [
  {
    id: "body",
    name: "车身与照明",
    description: "根据驾驶操作和环境信号控制车身执行器，处理启停条件、时间要求与信号失效。",
    features: [
      {
        id: "reverse",
        name: "倒车灯控制",
        status: "ready",
        description: "把倒挡、信号有效性和延时规则转成可执行的灯控逻辑。",
        inputs: "挡位状态、信号有效标志、周期与延时时长。",
        rule: "在支持的需求范围内，用自然语言定义点亮条件、延时熄灭和信号无效时的处理，生成 C99 逻辑。",
        output: "倒车灯开关命令及信号异常报警。",
        evidence: "受限自然语言研发工作台、C99 生成、本机模拟 CAN 软件联测、故障追溯。",
        gap: "需结合整车 CAN 信号定义、任务调度、实物负载和车型要求进行验证。",
        links: [
          { href: "/", label: "进入倒车灯工作台" },
          { href: "/diagnosis", label: "故障追溯" },
          { href: "/architecture#reverse", label: "查看运行链路" },
        ],
      },
      {
        id: "headlight",
        name: "自动大灯控制",
        status: "ready",
        description: "按环境照度和持续时间决定自动大灯的开关。",
        inputs: "环境照度（lx）、信号有效性、暗亮持续时长（ms）。",
        rule: "表单定义开灯、关灯阈值及延迟，失效时采用示例约定的强制开灯和报警策略。",
        output: "大灯开关命令与信号失效报警。",
        evidence: "可配置阈值表单、C99 控制器生成和软件模拟场景。",
        gap: "需验证真实照度传感器、执行器、实际隧道场景及车型标定要求。",
        links: [
          { href: "/headlight", label: "进入自动大灯实验室" },
          { href: "/architecture#headlight", label: "查看运行链路" },
        ],
      },
      {
        id: "wiper",
        name: "雨刮速度控制",
        status: "planned",
        description: "按驾驶员挡位和雨量变化确定雨刮工作速度。",
        inputs: "雨量、驾驶员挡位、雨刮位置反馈。",
        rule: "驾驶员操作优先，雨量按区间映射刮刷速度，换挡与停止时考虑回位条件。",
        output: "停止、间歇、低速或高速刮刷请求。",
        gap: "需明确雨量分级、回位状态、堵转保护和电机反馈，建立软件测试。",
      },
    ],
  },
  {
    id: "thermal",
    name: "热管理与执行器",
    description: "根据温度、工作状态和执行器反馈调节冷却能力。",
    features: [
      {
        id: "pump",
        name: "水泵转速控制",
        status: "planned",
        description: "根据冷却需求计算水泵的目标转速。",
        inputs: "冷却液温度、目标温度、设备工作状态及水泵转速反馈。",
        rule: "根据温差确定转速请求，限制最低和最高允许转速，处理输入失效和执行器异常。",
        output: "水泵目标转速（rpm）、使能和故障状态。",
        gap: "需明确热系统特性、泵控制接口、转速标定、故障策略和真实设备响应。",
        links: [{ href: "/architecture#pump", label: "查看规划链路" }],
      },
      {
        id: "fan",
        name: "冷却风扇控制",
        status: "planned",
        description: "根据冷却系统需求选择风扇转速或挡位。",
        inputs: "温度、冷却需求、风扇反馈及信号有效性。",
        rule: "设置启停滞回与速度限值，定义过温和反馈异常的应对策略。",
        output: "风扇使能、速度请求和异常状态。",
        gap: "需确认散热器性能、风扇响应、功耗约束以及温度边界测试。",
      },
      {
        id: "valve",
        name: "冷却阀位置控制",
        status: "planned",
        description: "按不同冷却回路的需求调节阀门开度。",
        inputs: "热管理模式、冷却需求、阀门位置反馈。",
        rule: "依据回路模式切换目标位置，约束开度和切换速度，检测反馈偏差。",
        output: "阀门目标位置或模式请求。",
        gap: "需定义回路拓扑、阀门接口、机械限位和反馈容差，验证回路切换。",
      },
    ],
  },
  {
    id: "alerts",
    name: "感知与辅助提醒",
    description: "接收感知信号，在确定的车辆状态和距离条件下发出提醒。",
    features: [
      {
        id: "approach",
        name: "低速接近提醒",
        status: "planned",
        description: "车辆低速行驶且前方目标接近时，根据距离发出分级提醒。",
        inputs: "车速、前方目标距离、距离变化、感知信号有效性。",
        rule: "在指定低速区间内，按接近距离或时间定义提醒级别，考虑信号可信度与提示抖动。",
        output: "提示音或界面告警等级请求。",
        gap: "需确定感知接口、目标选择、距离阈值、误报处理及真实低速场景验证。",
      },
      {
        id: "parking",
        name: "驻车距离提醒",
        status: "planned",
        description: "泊车时根据车身周围的障碍距离选择提醒方式。",
        inputs: "泊车状态、方向、周围测距信号及有效标志。",
        rule: "按障碍方向和距离分区，过滤短暂异常并定义提醒优先级。",
        output: "各区域距离等级、声音节奏及界面提醒。",
        gap: "需核对传感器覆盖范围、盲区、噪声、延迟和不同障碍物的测试场景。",
      },
      {
        id: "door",
        name: "开门接近提醒",
        status: "planned",
        description: "停车开门时，根据侧后方接近目标触发提醒。",
        inputs: "停车状态、车门开启请求、侧后方目标距离和相对速度。",
        rule: "结合开门意图和目标接近趋势评估提醒条件，处理动态目标丢失。",
        output: "对应车门的声音或视觉提醒。",
        gap: "需确定目标检测范围、开门信号时序、告警时机及误报测试。",
      },
    ],
  },
  {
    id: "power",
    name: "能源与供电",
    description: "围绕低压电源和负载状态，规划用电管理及上下电请求。",
    features: [
      {
        id: "load",
        name: "低压负载管理",
        status: "planned",
        description: "低压电源能力受限时，按负载优先级管理用电请求。",
        inputs: "低压电池电压、可用功率、负载等级及车辆状态。",
        rule: "按明确的优先级限制非关键负载，设置恢复条件，保障必要负载供电。",
        output: "指定负载降功率或关闭请求。",
        gap: "需确定供电拓扑、负载分类、允许的降级行为和硬件电源验证。",
      },
      {
        id: "wake",
        name: "唤醒与休眠协调",
        status: "planned",
        description: "结合车辆状态与各控制器请求协调唤醒和低功耗状态。",
        inputs: "点火状态、网络唤醒信号、休眠请求和通信状态。",
        rule: "根据状态转换、保持条件与超时约束协调上下电过程。",
        output: "电源模式与网络管理状态请求。",
        gap: "需确认各节点启动时间、网络管理协议、待机电流及异常唤醒测试。",
      },
      {
        id: "power-mode",
        name: "附件供电模式",
        status: "planned",
        description: "根据车辆当前用电模式决定附件供电是否允许。",
        inputs: "车辆电源模式、电池状态、驾驶员的附件用电请求。",
        rule: "根据模式与电池能力判断附件供电权限，明确超时和恢复行为。",
        output: "附件供电允许状态与关闭提示。",
        gap: "需明确附件电源接口、静态耗电、低电压及模式切换验证。",
      },
    ],
  },
  {
    id: "integration",
    name: "整车协同与诊断",
    description: "研究跨功能信号共享、请求协调与故障记录，使控制过程可解释、可追溯。",
    features: [
      {
        id: "signal",
        name: "信号超时与降级",
        status: "planned",
        description: "将信号质量检测与失效状态管理扩展到更多功能。",
        inputs: "通信周期、信号值、有效性标志和接收时间。",
        rule: "依据各信号的定义判断超时或异常，按功能约定切换降级状态。",
        output: "统一信号质量状态及功能降级请求。",
        gap: "需设计跨功能接口与失效策略，验证超时、恢复及不同故障组合。",
      },
      {
        id: "arbitration",
        name: "执行请求仲裁",
        status: "planned",
        description: "多个功能对同一执行器提交请求时，确定执行优先级。",
        inputs: "各功能请求、当前车辆状态、执行器能力及故障状态。",
        rule: "依据已定义的权限、优先级和约束选择有效请求，明确同优先级及恢复行为。",
        output: "统一执行器命令和仲裁原因。",
        gap: "需核对共享执行器接口、冲突场景、状态一致性与时间约束。",
      },
      {
        id: "cross-diagnostics",
        name: "多功能故障追溯",
        status: "planned",
        description: "将现有倒车灯故障追溯思路扩展到多个功能的信号和状态记录。",
        inputs: "各功能输入、状态、输出、故障条件与时间戳。",
        rule: "记录功能上下文，关联触发条件、控制决策和异常结果，支持回放。",
        output: "跨功能故障事件记录和诊断追溯信息。",
        gap: "需统一事件格式、时间基准、记录容量和诊断接口，建立多功能回放验证。",
      },
    ],
  },
];

export function getCounts(domains = catalog) {
  const features = domains.flatMap(domain => domain.features);
  const ready = features.filter(feature => feature.status === "ready").length;
  return { domains: domains.length, total: features.length, ready, planned: features.length - ready };
}

export function filterCatalog(query = "", status = "all") {
  const term = query.trim().toLocaleLowerCase();
  return catalog.map(domain => {
    const features = domain.features.filter(feature => {
      const matchesStatus = status === "all" || feature.status === status;
      const searchable = [
        domain.name, feature.name, feature.description,
        feature.inputs, feature.rule, feature.output, feature.evidence, feature.gap,
      ].join(" ").toLocaleLowerCase();
      return matchesStatus && searchable.includes(term);
    });
    return { ...domain, features };
  }).filter(domain => domain.features.length > 0);
}

export function findNode(id, domains = catalog) {
  if (id === "root") return { kind: "root" };
  for (const domain of domains) {
    if (domain.id === id) return { kind: "domain", domain };
    const feature = domain.features.find(item => item.id === id);
    if (feature) return { kind: "feature", domain, feature };
  }
  return undefined;
}

function element(tag, className, content) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (content !== undefined) node.textContent = content;
  return node;
}

function nodeButton(id, className) {
  const button = element("button", className);
  button.type = "button";
  button.dataset.node = id;
  button.id = id;
  button.setAttribute("aria-pressed", "false");
  return button;
}

function drawDomain(domain) {
  const row = element("li", "domain-row");
  const button = nodeButton(domain.id, "domain-button");
  const stats = getCounts([domain]);
  const counts = [];
  if (stats.ready) counts.push(`${stats.ready} 已实现`);
  if (stats.planned) counts.push(`${stats.planned} 规划`);
  button.append(element("strong", "", domain.name), element("small", "", counts.join(" · ")));
  const leaves = element("ul", "leaf-list");
  leaves.setAttribute("aria-label", domain.name);
  for (const feature of domain.features) {
    const leaf = element("li", "leaf-row");
    const featureButton = nodeButton(feature.id, `leaf-button ${feature.status}`);
    featureButton.append(
      element("span", "leaf-title", feature.name),
      element("span", "leaf-state", feature.status === "ready" ? "已实现" : "规划"),
    );
    leaf.append(featureButton);
    leaves.append(leaf);
  }
  row.append(button, leaves);
  return row;
}

function detailHeading(parent, breadcrumb, title, status, description) {
  const heading = element("div", "detail-title-row");
  heading.append(element("h2", "", title));
  if (status) heading.append(element("span", `pill ${status}`, status === "ready" ? "已实现" : "规划"));
  parent.append(
    element("p", "crumb", breadcrumb),
    heading,
    element("p", "detail-desc", description),
  );
}

function detailSection(parent, label, content, className = "") {
  const section = element("section", `section ${className}`);
  section.append(element("h3", "", label), element("p", "", content));
  parent.append(section);
}

function drawFeatureDetail(parent, domain, feature) {
  detailHeading(parent, `域控制功能 / ${domain.name}`, feature.name, feature.status, feature.description);
  const flow = element("ol", "flow");
  for (const [label, content] of [
    ["输入信号", feature.inputs],
    ["控制条件与限制", feature.rule],
    ["执行输出", feature.output],
  ]) {
    const step = element("li");
    step.append(element("strong", "", label), element("p", "", content));
    flow.append(step);
  }
  parent.append(element("h3", "detail-label", "控制逻辑"), flow);
  if (feature.evidence) {
    detailSection(parent, "已有能力", feature.evidence, "existing");
  } else {
    detailSection(parent, "开发状态", "概念示例，尚未实现控制器与测试入口。");
  }
  detailSection(parent, "待完成的验证", feature.gap);
  if (feature.links) {
    const actions = element("div", "actions");
    for (const [index, link] of feature.links.entries()) {
      const action = element("a", index === 0 && feature.status === "ready" ? "action" : "action secondary");
      action.href = link.href;
      action.append(element("span", "", link.label), element("span", "", "→"));
      actions.append(action);
    }
    parent.append(actions);
  }
}

function drawSummaryList(parent, items) {
  const list = element("ul", "summary-list");
  for (const item of items) {
    const row = element("li");
    const button = element("button", "summary-button");
    button.type = "button";
    button.dataset.jump = item.id;
    button.append(element("strong", "", item.name), element("small", "", item.summary));
    row.append(button);
    list.append(row);
  }
  parent.append(list);
}

function drawDetail(parent, selection, shownDomains) {
  parent.replaceChildren();
  if (selection.kind === "feature") {
    drawFeatureDetail(parent, selection.domain, selection.feature);
    return;
  }
  if (selection.kind === "domain") {
    const domain = selection.domain;
    detailHeading(parent, "域控制功能 / 功能领域", domain.name, "", domain.description);
    parent.append(element("h3", "detail-label", "当前显示的功能"));
    drawSummaryList(parent, domain.features.map(feature => ({
      id: feature.id,
      name: feature.name,
      summary: feature.status === "ready" ? "已实现 →" : "规划 →",
    })));
    return;
  }
  detailHeading(parent, "域控制功能", "功能概览", "", "按功能领域查看控制需求，已实现的入口可直接体验相应的软件开发流程。");
  parent.append(element("h3", "detail-label", "当前显示的领域"));
  drawSummaryList(parent, shownDomains.map(domain => {
    const stats = getCounts([domain]);
    return { id: domain.id, name: domain.name, summary: `${stats.total} 项功能 →` };
  }));
}

function initialize() {
  const domainList = document.getElementById("domain-list");
  const detail = document.getElementById("detail-content");
  const tree = document.getElementById("tree-content");
  const search = document.getElementById("search");
  const filterButtons = document.querySelectorAll("[data-filter]");
  const counts = getCounts();
  document.getElementById("domain-count").textContent = counts.domains;
  document.getElementById("ready-count").textContent = counts.ready;
  document.getElementById("planned-count").textContent = counts.planned;
  let status = "all";
  let shownDomains = catalog;
  const anchor = window.location.hash.slice(1);
  let selectedId = findNode(anchor) ? anchor : "reverse";

  function select(id, userAction = false) {
    const selection = findNode(id, shownDomains);
    if (!selection) return;
    selectedId = id;
    for (const button of tree.querySelectorAll("[data-node]")) {
      button.setAttribute("aria-pressed", String(button.dataset.node === id));
    }
    drawDetail(detail, selection, shownDomains);
    if (userAction) {
      window.history.replaceState(null, "", `#${id}`);
      if (window.matchMedia("(max-width: 820px)").matches) {
        document.getElementById("detail").scrollIntoView({ block: "start" });
      }
    }
  }

  function refresh() {
    shownDomains = filterCatalog(search.value, status);
    const result = getCounts(shownDomains);
    domainList.replaceChildren(...shownDomains.map(drawDomain));
    document.getElementById("result-count").textContent = `显示 ${result.domains} 个领域 · ${result.total} 项功能`;
    document.getElementById("empty").hidden = result.total > 0;
    if (!findNode(selectedId, shownDomains) || (selectedId === "root" && search.value.trim())) {
      selectedId = shownDomains[0]?.features[0]?.id ?? "root";
    }
    select(selectedId);
  }

  search.addEventListener("input", refresh);
  for (const button of filterButtons) {
    button.addEventListener("click", () => {
      status = button.dataset.filter;
      for (const option of filterButtons) {
        option.setAttribute("aria-pressed", String(option === button));
      }
      refresh();
    });
  }
  tree.addEventListener("click", event => {
    const button = event.target.closest("[data-node]");
    if (button) select(button.dataset.node, true);
  });
  detail.addEventListener("click", event => {
    const button = event.target.closest("[data-jump]");
    if (button) select(button.dataset.jump, true);
  });
  window.addEventListener("hashchange", () => {
    const id = window.location.hash.slice(1);
    if (!findNode(id)) return;
    if (!findNode(id, shownDomains)) {
      search.value = "";
      status = "all";
      for (const option of filterButtons) {
        option.setAttribute("aria-pressed", String(option.dataset.filter === status));
      }
      selectedId = id;
      refresh();
    } else {
      select(id);
    }
  });
  refresh();
}

if (typeof document !== "undefined") initialize();
