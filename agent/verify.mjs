export const languagePrompt = `请输出逐行 const name = expression; 的 JavaScript 子集，每行一条，不要用 Markdown 代码围栏。
可预定义的输入只有 reverse（是否倒挡，布尔值）、valid（挡位信号是否有效，布尔值）、now（当前模拟毫秒，非负整数）、previousOn（上一周期灯状态，布尔值）、exitAt（之前记录的退出倒挡时间，整数，-1 表示尚未计时）。延迟毫秒数请依据当前需求写为整数字面量。
表达式允许之前已定义的变量、非负整数字面量、true、false、括号、!、&&、||、===、!==、==、!=、<、<=、>、>=、+、- 和三元运算 condition ? a : b。可以使用负号写出 -1。不能调用函数、访问对象、循环、声明其他类型或赋值给已有变量。
最后三行必须依次定义 const on = ...; const fault = ...; const nextExitAt = ...; 。on 和 fault 必须为布尔值；nextExitAt 为整数，供下一周期作为 exitAt 输入。
进入有效倒挡应亮灯并清除退出计时。第一次接收到有效非倒挡且上一周期灯亮时，exitAt 仍可能为 -1，此时从 now 开始计时。保持退出时间直到达到需求中的延迟，恰好满延迟时熄灭并清除计时。延迟为 0 时应立即熄灭。有效倒挡重新进入会取消旧的退出计时。信号无效时立即灭灯、报警并清除计时；其他有效输入不报警。初始灯灭、exitAt 为 -1。`;

const initialNames = ['reverse', 'valid', 'now', 'previousOn', 'exitAt'];
const outputNames = ['on', 'fault', 'nextExitAt'];
const reserved = new Set(('await break case catch class const continue debugger default delete do else enum export extends false finally for function if implements import in instanceof interface let new null package private protected public return static super switch this throw true try typeof var void while with yield arguments eval').split(' '));
const precedence = new Map([
  ['||', 1], ['&&', 2], ['==', 3], ['!=', 3], ['===', 3], ['!==', 3],
  ['<', 4], ['<=', 4], ['>', 4], ['>=', 4], ['+', 5], ['-', 5],
]);

function tokenize(expression) {
  const tokens = [];
  let rest = expression.trim();
  while (rest) {
    if (rest.startsWith('--') || rest.startsWith('++')) {
      throw new Error('不支持自增或自减运算');
    }
    const match = rest.match(/^(?:===|!==|==|!=|<=|>=|&&|\|\||[A-Za-z_][A-Za-z0-9_]*|[0-9]+|[!<>+\-?:()])/);
    if (!match) {
      throw new Error(`不支持的表达式语法：${rest.slice(0, 20)}`);
    }
    tokens.push(match[0]);
    if (tokens.length > 256) {
      throw new Error('单个表达式过长');
    }
    rest = rest.slice(match[0].length).trimStart();
  }
  return tokens;
}

function parseExpression(text, names) {
  const tokens = tokenize(text);
  let position = 0;

  function accept(token) {
    if (tokens[position] !== token) {
      return false;
    }
    position++;
    return true;
  }

  function requireToken(token) {
    if (!accept(token)) {
      throw new Error(`应有 ${token}`);
    }
  }

  function prefix() {
    const token = tokens[position++];
    if (token === '(') {
      const expression = conditional();
      requireToken(')');
      return expression;
    }
    if (token === '!' || token === '-') {
      return { type: 'unary', operator: token, child: prefix() };
    }
    if (token === 'true' || token === 'false') {
      return { type: 'literal', value: token === 'true' };
    }
    if (token && /^[0-9]+$/.test(token)) {
      const value = Number(token);
      if (!/^(?:0|[1-9][0-9]*)$/.test(token) || !Number.isSafeInteger(value)) {
        throw new Error('整数字面量必须能精确表示且没有多余前导零');
      }
      return { type: 'literal', value };
    }
    if (names.has(token)) {
      return { type: 'variable', name: token };
    }
    throw new Error(`未定义的变量或表达式：${token ?? '表达式结尾'}`);
  }

  function binary(minPrecedence) {
    let left = prefix();
    while (precedence.has(tokens[position]) && precedence.get(tokens[position]) >= minPrecedence) {
      const operator = tokens[position++];
      const right = binary(precedence.get(operator) + 1);
      left = { type: 'binary', operator, left, right };
    }
    return left;
  }

  function conditional() {
    const condition = binary(1);
    if (!accept('?')) {
      return condition;
    }
    const whenTrue = conditional();
    requireToken(':');
    const whenFalse = conditional();
    return { type: 'conditional', condition, whenTrue, whenFalse };
  }

  const tree = conditional();
  if (position !== tokens.length) {
    throw new Error(`表达式后有多余内容：${tokens[position]}`);
  }
  return tree;
}

export function parseProgram(source, inputNames = initialNames) {
  if (typeof source !== 'string' || source.length > 12000) {
    throw new Error('控制器源码必须是最多 12000 字符的文字');
  }
  const lines = source.split(/\r?\n/);
  const names = new Set(inputNames);
  const statements = [];
  for (const [index, line] of lines.entries()) {
    if (!line.trim()) {
      continue;
    }
    try {
      const match = line.match(/^\s*const\s+([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.+?)\s*;\s*$/);
      if (!match) {
        throw new Error('只允许单行 const name = expression;');
      }
      const [, name, expression] = match;
      if (names.has(name) || reserved.has(name)) {
        throw new Error(`不能定义变量 ${name}`);
      }
      statements.push({ name, tree: parseExpression(expression, names) });
      names.add(name);
      if (statements.length > 64) {
        throw new Error('最多允许 64 条赋值语句');
      }
    } catch (error) {
      throw new Error(`第 ${index + 1} 行：${error.message}`);
    }
  }
  if (statements.slice(-3).map(statement => statement.name).join(',') !== outputNames.join(',')) {
    throw new Error('最后三行必须依次定义 on、fault、nextExitAt');
  }
  return statements;
}

function safeInteger(value) {
  if (!Number.isSafeInteger(value)) {
    throw new Error('算术结果超出精确整数范围');
  }
  return value;
}

function interpret(tree, variables) {
  switch (tree.type) {
    case 'literal': return tree.value;
    case 'variable': return variables.get(tree.name);
    case 'unary': {
      const value = interpret(tree.child, variables);
      return tree.operator === '!' ? !value : safeInteger(-value);
    }
    case 'conditional':
      return interpret(tree.condition, variables)
        ? interpret(tree.whenTrue, variables)
        : interpret(tree.whenFalse, variables);
    case 'binary': {
      const left = interpret(tree.left, variables);
      if (tree.operator === '&&') {
        return left && interpret(tree.right, variables);
      }
      if (tree.operator === '||') {
        return left || interpret(tree.right, variables);
      }
      const right = interpret(tree.right, variables);
      switch (tree.operator) {
        case '+': return safeInteger(left + right);
        case '-': return safeInteger(left - right);
        case '===': return left === right;
        case '!==': return left !== right;
        case '==': return left == right;
        case '!=': return left != right;
        case '<': return left < right;
        case '<=': return left <= right;
        case '>': return left > right;
        case '>=': return left >= right;
      }
    }
  }
  throw new Error('无法解释表达式');
}

export function executeStep(program, input) {
  const variables = new Map(Object.entries(input));
  for (const { name, tree } of program) {
    variables.set(name, interpret(tree, variables));
  }
  const on = variables.get('on');
  const fault = variables.get('fault');
  const nextExitAt = variables.get('nextExitAt');
  if (typeof on !== 'boolean' || typeof fault !== 'boolean' || !Number.isSafeInteger(nextExitAt)) {
    throw new Error('on、fault 必须为布尔值，nextExitAt 必须为整数');
  }
  return { on, fault, nextExitAt };
}

// 每组独立提供期望状态和时间，不调用模型代码来计算期望。
// 行字段：当前时间、是否倒挡、有效性、期望灯状态、故障、退出时间。
function scenarios(delayMs) {
  const waits = delayMs > 0;
  const firstExit = [100, false, true, waits, false, waits ? 100 : -1];
  const beforeClose = delayMs > 1 ? [[100 + delayMs - 1, false, true, true, false, 100]] : [];
  const reentryTime = 20 + Math.max(0, delayMs - 1);
  const secondExit = 21 + delayMs;
  const beforeSecondClose = delayMs > 1
    ? [[secondExit + delayMs - 1, false, true, true, false, secondExit]] : [];
  return [
    { name: '初始状态与有效倒挡', rows: [
      [0, false, true, false, false, -1],
      [1, true, true, true, false, -1],
      [2, true, true, true, false, -1],
    ] },
    { name: `退出倒挡 ${delayMs}ms 边界`, rows: [
      [0, true, true, true, false, -1],
      firstExit,
      ...beforeClose,
      [100 + delayMs, false, true, false, false, -1],
      [100 + delayMs + 1, false, true, false, false, -1],
    ] },
    { name: '重新入倒挡取消计时并再次退出', rows: [
      [0, true, true, true, false, -1],
      [20, false, true, waits, false, waits ? 20 : -1],
      [reentryTime, true, true, true, false, -1],
      [secondExit, false, true, waits, false, waits ? secondExit : -1],
      ...beforeSecondClose,
      [secondExit + delayMs, false, true, false, false, -1],
    ] },
    { name: '信号无效立即关闭并报警', rows: [
      [0, true, true, true, false, -1],
      [1, true, false, false, true, -1],
      [2, false, false, false, true, -1],
      [3, false, true, false, false, -1],
      [4, true, true, true, false, -1],
      [5, false, true, waits, false, waits ? 5 : -1],
      [5, false, false, false, true, -1],
      [6, false, true, false, false, -1],
      [7, true, true, true, false, -1],
    ] },
    { name: '模拟时刻零可作为退出时间', rows: [
      [0, true, true, true, false, -1],
      [0, false, true, waits, false, waits ? 0 : -1],
      ...(delayMs > 1 ? [[delayMs - 1, false, true, true, false, 0]] : []),
      [delayMs, false, true, false, false, -1],
    ] },
  ];
}

function runScenario(program, scenario) {
  const expected = [];
  const actual = [];
  let previousOn = false;
  let exitAt = -1;
  let passed = true;
  for (const [now, reverse, valid, on, fault, nextExitAt] of scenario.rows) {
    expected.push({ now, reverse, valid, on, fault, nextExitAt });
    const output = executeStep(program, { now, reverse, valid, previousOn, exitAt });
    actual.push({ now, reverse, valid, ...output });
    if (output.on !== on || output.fault !== fault || output.nextExitAt !== nextExitAt) {
      passed = false;
    }
    previousOn = output.on;
    exitAt = output.nextExitAt;
  }
  return { name: scenario.name, passed, expected, actual };
}

export function verify(source, delayMs) {
  try {
    if (!Number.isSafeInteger(delayMs) || delayMs < 0 || !Number.isSafeInteger(delayMs * 2 + 1000)) {
      throw new Error('测试延迟必须是可精确表示的非负整数毫秒数');
    }
    const program = parseProgram(source);
    const tests = scenarios(delayMs).map(scenario => runScenario(program, scenario));
    return { passed: tests.every(result => result.passed), tests };
  } catch (error) {
    return { passed: false, tests: [], error: error.message };
  }
}
