import { parseProgram, verify } from '../agent/verify.mjs';

const binaryOperators = new Map([
  ['+', 'JS_ADD'], ['-', 'JS_SUB'], ['==', 'JS_EQUAL'], ['!=', 'JS_NOT_EQUAL'],
  ['===', 'JS_STRICT_EQUAL'], ['!==', 'JS_STRICT_NOT_EQUAL'],
  ['<', 'JS_LT'], ['<=', 'JS_LE'], ['>', 'JS_GT'], ['>=', 'JS_GE'],
]);

function integerLiteral(value) {
  return value < 0 ? `(-INT64_C(${-value}))` : `INT64_C(${value})`;
}

function booleanLiteral(value) {
  return value ? 'true' : 'false';
}

// Emit statements from the validated AST. Local C identifiers are generated
// independently of identifiers in the model's source.
function translate(program, light=false) {
  const variables = new Map([
    ['reverse', 'js_bool(reverse)'], ['valid', 'js_bool(valid)'],
    ['now', 'js_int(now)'], ['previousOn', 'js_bool(state->previous_on)'],
    ['exitAt', 'js_int(state->exit_at)'],
  ]);
  if(light){
    variables.set('lux','js_int(valid ? lux : 0)')
    variables.set('since','js_int(state->exit_at)')
  }
  const lines = [];
  let counter = 0;
  let depth = 1;
  const line = text => lines.push(`${'    '.repeat(depth)}${text}`);
  const fresh = () => `value_${counter++}`;

  function emit(tree) {
    switch (tree.type) {
      case 'literal':
        return typeof tree.value === 'boolean'
          ? `js_bool(${booleanLiteral(tree.value)})`
          : `js_int(${integerLiteral(tree.value)})`;
      case 'variable':
        return variables.get(tree.name);
      case 'unary': {
        const child = emit(tree.child);
        const result = fresh();
        const expression = tree.operator === '!' ? `js_bool(!js_truthy(${child}))` : `js_negate(${child})`;
        line(`const JsValue ${result} = ${expression};`);
        return result;
      }
      case 'conditional': {
        const condition = emit(tree.condition);
        const result = fresh();
        line(`JsValue ${result};`);
        line(`if (js_truthy(${condition})) {`);
        depth++;
        line(`${result} = ${emit(tree.whenTrue)};`);
        depth--;
        line('} else {');
        depth++;
        line(`${result} = ${emit(tree.whenFalse)};`);
        depth--;
        line('}');
        return result;
      }
      case 'binary': {
        const left = emit(tree.left);
        const result = fresh();
        if (tree.operator === '&&' || tree.operator === '||') {
          line(`JsValue ${result} = ${left};`);
          const condition = tree.operator === '&&' ? `js_truthy(${result})` : `!js_truthy(${result})`;
          line(`if (${condition}) {`);
          depth++;
          line(`${result} = ${emit(tree.right)};`);
          depth--;
          line('}');
        } else {
          const right = emit(tree.right);
          line(`const JsValue ${result} = js_binary(${binaryOperators.get(tree.operator)}, ${left}, ${right}, &ok);`);
        }
        return result;
      }
      default:
        throw new Error('未知语法节点');
    }
  }

  for (const { name, tree } of program) {
    line(`/* ${name} */`);
    const result = emit(tree);
    const local = `model_${counter++}_${name.slice(0, 32)}`;
    line(`const JsValue ${local} = ${result};`);
    // Even unused const declarations are evaluated by the JS interpreter.
    line(`(void)${local};`);
    variables.set(name, local);
  }
  const outputs = ['on', 'fault', 'nextExitAt'].map(name => variables.get(name));
  return { code: lines.join('\n'), outputs };
}

const header = `#ifndef DOMAINPILOT_LAMP_H
#define DOMAINPILOT_LAMP_H

#include <stdbool.h>
#include <stdint.h>

typedef struct {
    bool previous_on;
    int64_t exit_at;
    int64_t last_now;
} LampState;

typedef struct {
    bool on;
    bool fault;
    int64_t next_exit_at;
} LampOutput;

/* Initialize each controller instance before its first update. */
void lamp_init(LampState *state);

/* now is a nonnegative, nondecreasing timestamp in milliseconds. */
LampOutput lamp_step(LampState *state, bool reverse, bool valid, int64_t now);

#endif
`;

function implementation(program, light=false) {
  const { code, outputs: [on, fault, nextExitAt] } = translate(program, light);
  return `#include "lamp.h"
#include <stddef.h>

#define JS_MAX_SAFE_INTEGER INT64_C(9007199254740991)

/* The restricted JS language has only Boolean and safe integer values. */
typedef struct {
    int64_t number;
    bool is_boolean;
} JsValue;

typedef enum {
    JS_ADD, JS_SUB, JS_EQUAL, JS_NOT_EQUAL, JS_STRICT_EQUAL,
    JS_STRICT_NOT_EQUAL, JS_LT, JS_LE, JS_GT, JS_GE
} JsOperator;

static inline JsValue js_int(int64_t number)
{
    const JsValue result = { number, false };
    return result;
}

static inline JsValue js_bool(bool value)
{
    const JsValue result = { value ? 1 : 0, true };
    return result;
}

static inline bool js_truthy(JsValue value)
{
    return value.number != 0;
}

static inline JsValue js_negate(JsValue value)
{
    return js_int(-value.number);
}

static inline JsValue js_checked(int64_t number, bool *ok)
{
    if (number < -JS_MAX_SAFE_INTEGER || number > JS_MAX_SAFE_INTEGER) {
        *ok = false;
        return js_int(0);
    }
    return js_int(number);
}

static inline JsValue js_binary(JsOperator op, JsValue left, JsValue right, bool *ok)
{
    /* Both operands are bounded safe integers; their sum/difference fits int64_t. */
    switch (op) {
        case JS_ADD: return js_checked(left.number + right.number, ok);
        case JS_SUB: return js_checked(left.number - right.number, ok);
        case JS_EQUAL: return js_bool(left.number == right.number);
        case JS_NOT_EQUAL: return js_bool(left.number != right.number);
        case JS_STRICT_EQUAL: return js_bool(left.is_boolean == right.is_boolean && left.number == right.number);
        case JS_STRICT_NOT_EQUAL: return js_bool(left.is_boolean != right.is_boolean || left.number != right.number);
        case JS_LT: return js_bool(left.number < right.number);
        case JS_LE: return js_bool(left.number <= right.number);
        case JS_GT: return js_bool(left.number > right.number);
        case JS_GE: return js_bool(left.number >= right.number);
    }
    *ok = false;
    return js_int(0);
}

void lamp_init(LampState *state)
{
    if (state != NULL) {
        state->previous_on = false;
        state->exit_at = -1;
        state->last_now = -1;
    }
}

static LampOutput fail_safe(LampState *state)
{
    const LampOutput output = { false, true, -1 };
    if (state != NULL) {
        state->previous_on = false;
        state->exit_at = -1;
    }
    return output;
}

LampOutput lamp_step(LampState *state, bool reverse, bool valid, int64_t now)
{
    if (state == NULL || now < 0 || now > JS_MAX_SAFE_INTEGER || now < state->last_now ||
        state->exit_at < -1 || state->exit_at > now) {
        return fail_safe(state);
    }
    state->last_now = now;
    bool ok = true;
    (void)${light?'lux':'reverse'};
    (void)valid;

${code}

    if (!ok || !${on}.is_boolean || !${fault}.is_boolean || ${nextExitAt}.is_boolean ||
        ${nextExitAt}.number < -1 || ${nextExitAt}.number > now) {
        return fail_safe(state);
    }
    const LampOutput output = { js_truthy(${on}), js_truthy(${fault}), ${nextExitAt}.number };
    state->previous_on = output.on;
    state->exit_at = output.next_exit_at;
    return output;
}
`;
}

export function headlightRuntime(source) {
  const program=parseProgram(source,['lux','valid','now','previousOn','since'])
  const signature=s=>s.replace('bool reverse, bool valid','int64_t lux, bool valid')
  return {
    'lamp.h':signature(header),
    'lamp.c':signature(implementation(program,true)).replace('if (state == NULL || now < 0', 'if ((valid && (lux < 0 || lux > 100000)) || state == NULL || now < 0')
  }
}

function testFile(tests, delayMs) {
  // The verifier's expected rows come from the requirement scenarios, while
  // actual rows come from the interpreted model. Only expected rows go into C.
  const arrays = tests.map(({ expected }, index) => {
    const rows = expected.map(({ now, reverse, valid, on, fault, nextExitAt }) =>
      `    { ${integerLiteral(now)}, ${booleanLiteral(reverse)}, ${booleanLiteral(valid)}, ${booleanLiteral(on)}, ${booleanLiteral(fault)}, ${integerLiteral(nextExitAt)} },`);
    return `static const TestRow scenario_${index + 1}[] = {\n${rows.join('\n')}\n};`;
  });
  const calls = tests.map((_, index) =>
    `    failures += run_scenario(${index + 1}, scenario_${index + 1}, ARRAY_LENGTH(scenario_${index + 1}));`);
  return `#include "lamp.h"
#include <inttypes.h>
#include <stdio.h>

#define ARRAY_LENGTH(rows) (sizeof(rows) / sizeof((rows)[0]))

/* Independent requirement scenarios for a ${delayMs} ms exit delay. */
typedef struct {
    int64_t now;
    bool reverse;
    bool valid;
    bool on;
    bool fault;
    int64_t next_exit_at;
} TestRow;

${arrays.join('\n\n')}

static int run_scenario(int id, const TestRow *rows, size_t count)
{
    LampState state;
    int failures = 0;
    lamp_init(&state);
    for (size_t i = 0; i < count; ++i) {
        const TestRow expected = rows[i];
        const LampOutput actual = lamp_step(&state, expected.reverse, expected.valid, expected.now);
        if (actual.on != expected.on || actual.fault != expected.fault || actual.next_exit_at != expected.next_exit_at) {
            fprintf(stderr, "scenario %d row %zu at %" PRId64 " ms: expected (%d,%d,%" PRId64 "), got (%d,%d,%" PRId64 ")\\n",
                id, i + 1, expected.now, expected.on, expected.fault, expected.next_exit_at,
                actual.on, actual.fault, actual.next_exit_at);
            ++failures;
        }
    }
    return failures;
}

static int test_clock_validation(void)
{
    static const TestRow clock_rows[] = {
        { INT64_C(10), true, true, true, false, -1 },
        { INT64_C(9), true, true, false, true, -1 },
        { -1, true, true, false, true, -1 },
        { INT64_C(9007199254740992), true, true, false, true, -1 },
        { INT64_C(10), true, true, true, false, -1 },
    };
    return run_scenario(${tests.length + 1}, clock_rows, ARRAY_LENGTH(clock_rows));
}

int main(void)
{
    int failures = 0;
${calls.join('\n')}
    failures += test_clock_validation();
    if (failures != 0) {
        fprintf(stderr, "%d failed rows\\n", failures);
        return 1;
    }
    puts("PASS: ${tests.length + 1} scenarios (delay ${delayMs} ms)");
    return 0;
}
`;
}

/** Convert the verified restricted controller program to a standalone C99 project. */
export function generateFirmware(source, delayMs) {
  const result = verify(source, delayMs);
  if (!result.passed) {
    const failedScenarios = result.tests.filter(test => !test.passed).map(test => test.name).join('、');
    throw new Error(result.error || `需求验证未通过：${failedScenarios}`);
  }
  const program = parseProgram(source);
  return {
    'lamp.h': header,
    'lamp.c': implementation(program),
    'test_lamp.c': testFile(result.tests, delayMs),
  };
}
