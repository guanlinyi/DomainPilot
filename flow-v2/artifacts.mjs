// References are derived from the actual snapshot text, including older snapshots
// that stored every document section in requirements.md.
const sections = {
  goal: { index: 0, headings: ['业务目标分解', '目标分解', '业务目标'], label: '业务目标与小目标' },
  requirements: { index: 1, headings: ['需求文档', '系统行为需求', '本版需求'], label: '结构化需求' },
  acceptance: { file:'acceptance.md', headings: ['验收边界', '系统行为需求', '本版需求', '需求文档'], label: '验收条件' },
  analysis: { index: 2, file: 'analysis.md', headings: ['需求分析', '分析口述要求', '状态与判断'], label: '需求分析与状态转移' },
  review: { file: 'analysis.md', headings: ['模型评审意见（待确认）'], label: '模型评审意见（待确认）' },
  architecture: { index: 3, file: 'architecture.md', headings: ['架构分析', '待确认的系统架构', '数据从哪里来，到哪里去'], label: '系统架构与接口' },
  hardware: { index: 4, file: 'architecture.md', headings: ['硬件开发（并行）', '硬件接口', '硬件准备计划', '硬件任务'], label: '硬件接口与准备计划' },
  implementation: { index: 5, headings: ['软件开发与代码（并行）', '软件实现', '代码实现计划', '实现任务'], label: '软件实现计划' },
  verification: { index: 6, file: 'verification.md', headings: ['代码单元测试', '单元测试', '测试计划'], label: '单元测试用例与判据' },
  bench: { index: 7, file: 'delivery.md', headings: ['软硬件集成台架', '集成台架', '台架准备与测试计划', '待开展的集成试验'], label: '台架验证计划' },
  integration: { index: 8, file: 'delivery.md', headings: ['正式版本集成', '版本集成', '正式版本准备计划', '集成计划'], label: '正式版本集成计划' },
  vehicle: { index: 9, file: 'delivery.md', headings: ['实车验证', '实车测试', '实车准备计划', '计划测试工况'], label: '实车验证计划' },
  delivery: { index: 10, file: 'delivery.md', headings: ['验证与发布', '发布', '发布门槛', '发布核对计划'], label: '发布条件与待审查事项' }
};

const fileRefs = {
  parameters: { file: 'parameters.json', label: '实际运行参数', pattern: /"(?:delay|spec)"\s*:/ },
  controller: { file: 'controller.js', label: '控制器源码' },
  firmware: { file: 'lamp.c', label: '生成的 C99 控制实现', pattern: /^\s*LampOutput\s+lamp_step\s*\(/ },
  header: { file: 'lamp.h', label: 'C99 接口定义', pattern: /\blamp_step\s*\(/ },
  testCode: { file: 'test_lamp.c', label: 'C99 测试程序', pattern: /^\s*int\s+main\s*\(/ },
  testResult: { file: 'tests.json', label: '软件重放实测结果', pattern: /"name"\s*:/ }
};

const flow = {
  start: { input: ['request'], output: ['goal', 'parameters'] },
  doc: { input: ['goal', 'request'], output: ['requirements', 'analysis', 'review'] },
  spec: { input: ['goal', 'requirements'], output: ['acceptance', 'analysis', 'parameters'] },
  arch: { input: ['requirements', 'analysis'], output: ['architecture', 'hardware'] },
  case: { input: ['acceptance', 'analysis'], output: ['verification'] },
  code: { input: ['requirements', 'analysis', 'architecture', 'hardware', 'implementation', 'parameters'], output: ['controller', 'firmware', 'header', 'testCode'] },
  test: { input: ['verification', 'controller', 'firmware', 'testCode', 'parameters'], output: ['testResult'] },
  end: { input: ['testResult', 'verification'], output: ['bench', 'integration', 'vehicle', 'delivery'] }
};

function lines(files, file) {
  return Object.hasOwn(files, file) && typeof files[file] === 'string' && files[file].trim()
    ? files[file].split(/\r?\n/) : [];
}

function heading(line) {
  const match = line.trim().match(/^#{1,6}\s+(.+?)\s*#*\s*$/);
  return match?.[1];
}

function headingIndex(rows, titles) {
  for (const title of titles) {
    const line = rows.findIndex(row => heading(row) === title);
    if (line >= 0) return line;
  }
  return -1;
}

function entry(file, index, label) {
  return index >= 0 ? { file, line: index + 1, label } : null;
}

function requestRef(snapshot, files) {
  // The original request appears immediately after the title in historic
  // monolithic documents. Prefer an exact first raw line when available.
  const raw = typeof snapshot.text === 'string' ? snapshot.text.split(/\r?\n/).find(line => line.trim())?.trim() : null;
  for (const file of ['request.md', 'requirements.md']) {
    const rows = lines(files, file);
    const boundary = file === 'requirements.md' ? rows.findIndex(row => /^##\s/.test(row.trim())) : -1;
    const start = boundary < 0 ? rows : rows.slice(0, boundary);
    const exact = raw ? start.findIndex(row => row.trim() === raw) : -1;
    const fallback = start.findIndex(row => row.trim() && !heading(row));
    const index = exact >= 0 ? exact : fallback;
    if (index >= 0) return entry(file, index, '需求输入原文');
  }
  return null;
}

function sectionRef(key, snapshot, files) {
  const section = sections[key];
  // Titles in manifests with the full workflow remain authoritative if
  // a later generation of the document uses different section titles.
  const manifestTitle = snapshot.docs?.length >= 11 && section.index != null ? snapshot.docs[section.index]?.title : null;
  const titles = [manifestTitle, ...section.headings].filter(Boolean);
  const preferred = section.file ? [section.file, 'requirements.md'] : ['requirements.md'];
  for (const file of preferred) {
    const rows = lines(files, file);
    const index = headingIndex(rows, titles);
    if (index >= 0) return entry(file, index, section.label);
    if (file === 'acceptance.md' && rows[0]?.trim()) return entry(file, 0, section.label);
  }
  // A stand-alone analysis or verification document may omit its outer
  // heading. Anchoring the actual first non-empty line remains meaningful.
  if (key === 'analysis' || key === 'verification') {
    const rows = lines(files, section.file);
    return entry(section.file, rows.findIndex(row => row.trim()), section.label);
  }
  return null;
}

function sourceRef(key, files) {
  const { file, label, pattern } = fileRefs[key];
  const rows = lines(files, file);
  const exact = pattern ? rows.findIndex(row => pattern.test(row)) : -1;
  return entry(file, exact >= 0 ? exact : rows.findIndex(row => row.trim()), label);
}

/** Return artifact references for the built-in workflow node kind. */
export function refs(kind, snapshot) {
  const files = snapshot?.files;
  if (!files || !Object.hasOwn(flow, kind)) return { input: [], output: [] };
  const resolve = key => key === 'request' ? requestRef(snapshot, files) :
    Object.hasOwn(sections, key) ? sectionRef(key, snapshot, files) : sourceRef(key, files);
  const selected = flow[kind];
  return {
    input: selected.input.map(resolve).filter(Boolean),
    output: selected.output.map(resolve).filter(Boolean)
  };
}
