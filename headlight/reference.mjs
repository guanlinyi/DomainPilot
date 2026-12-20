function validateSpec(spec) {
  if (!spec || typeof spec !== 'object') {
    throw new TypeError('需要提供自动大灯配置');
  }
  const { darkLux, brightLux, onDelayMs, offDelayMs } = spec;
  for (const [name, value] of Object.entries({ darkLux, brightLux, onDelayMs, offDelayMs })) {
    if (!Number.isInteger(value) || value < 0 || value > 100000) {
      throw new RangeError(`${name} 必须为 0 至 100000 的整数`);
    }
  }
  if (darkLux >= brightLux) {
    throw new RangeError('暗阈值必须小于亮阈值');
  }
  return { darkLux, brightLux, onDelayMs, offDelayMs };
}

/** Each instance owns its lamp state and pending transition start time. */
export function createHeadlight(spec) {
  const { darkLux, brightLux, onDelayMs, offDelayMs } = validateSpec(spec);
  let on = false;
  let since = -1;
  let lastNow = -1;

  return function update({ lux, valid, now }) {
    if (typeof valid !== 'boolean') {
      throw new TypeError('valid 必须为布尔值');
    }
    if (!Number.isSafeInteger(now) || now < 0 || now < lastNow) {
      throw new RangeError('now 必须为非负且单调不减的安全整数毫秒');
    }
    if (valid && (!Number.isInteger(lux) || lux < 0 || lux > 100000)) {
      throw new RangeError('有效照度必须为 0 至 100000 的整数 lux');
    }
    lastNow = now;

    if (!valid) {
      on = true;
      since = -1;
      return { on, fault: true, since };
    }

    const requestsChange = on ? lux >= brightLux : lux <= darkLux;
    if (!requestsChange) {
      since = -1;
      return { on, fault: false, since };
    }

    if (since === -1) {
      since = now;
    }
    const delay = on ? offDelayMs : onDelayMs;
    if (now - since >= delay) {
      on = !on;
      since = -1;
    }
    return { on, fault: false, since };
  };
}

/** Expected rows are specified from the requirements, independently of the controller. */
export function scenarios(spec) {
  const { darkLux, brightLux, onDelayMs: turnOn, offDelayMs: turnOff } = validateSpec(spec);
  const dark = Math.max(0, darkLux - 1);
  const bright = Math.min(100000, brightLux + 1);
  const hasMiddle = brightLux - darkLux > 1;
  const middleLow = darkLux + 1;
  const middleHigh = brightLux - 1;
  const row = (lux, now, on, since = -1, valid = true, fault = false) =>
    ({ lux, valid, now, on, fault, since });

  const brightStart = turnOn + 10;
  const threshold = [
    row(brightLux, 0, false),
    row(darkLux, 0, turnOn === 0, turnOn > 0 ? 0 : -1),
    ...(turnOn > 1 ? [row(darkLux, turnOn - 1, false, 0)] : []),
    row(darkLux, turnOn, true),
    row(brightLux, brightStart, turnOff > 0, turnOff > 0 ? brightStart : -1),
    ...(turnOff > 1 ? [row(brightLux, brightStart + turnOff - 1, true, brightStart)] : []),
    row(brightLux, brightStart + turnOff, false),
    row(brightLux, brightStart + turnOff + 1, false),
  ];

  const tunnelEnter = 100;
  const tunnelLeave = tunnelEnter + turnOn + 200;
  const tunnel = [
    row(bright, 0, false),
    row(dark, tunnelEnter, turnOn === 0, turnOn > 0 ? tunnelEnter : -1),
    row(dark, tunnelEnter + turnOn, true),
    row(darkLux, tunnelEnter + turnOn + 50, true),
    ...(hasMiddle ? [row(middleLow, tunnelEnter + turnOn + 100, true)] : []),
    row(bright, tunnelLeave, turnOff > 0, turnOff > 0 ? tunnelLeave : -1),
    row(bright, tunnelLeave + turnOff, false),
    row(bright, tunnelLeave + turnOff + 50, false),
  ];

  const restartOn = 30 + turnOn;
  const cancelOn = turnOn > 0 ? [
    row(darkLux, 10, false, 10),
    row(hasMiddle ? middleLow : brightLux, 10 + Math.min(turnOn - 1, 1), false),
    row(darkLux, restartOn, false, restartOn),
    ...(turnOn > 1 ? [row(darkLux, restartOn + turnOn - 1, false, restartOn)] : []),
    row(darkLux, restartOn + turnOn, true),
  ] : [
    row(darkLux, 10, true),
    row(hasMiddle ? middleLow : darkLux, 11, true),
    row(brightLux, 12, turnOff > 0, turnOff > 0 ? 12 : -1),
    row(brightLux, 12 + turnOff, false),
    row(darkLux, 13 + turnOff, true),
  ];

  const firstOff = turnOn + 10;
  const restartOff = firstOff + turnOff + 20;
  const cancelOff = [
    row(darkLux, 0, turnOn === 0, turnOn > 0 ? 0 : -1),
    row(darkLux, turnOn, true),
    ...(turnOff > 0 ? [
      row(brightLux, firstOff, true, firstOff),
      row(hasMiddle ? middleHigh : darkLux, firstOff + Math.min(turnOff - 1, 1), true),
      row(brightLux, restartOff, true, restartOff),
      ...(turnOff > 1 ? [row(brightLux, restartOff + turnOff - 1, true, restartOff)] : []),
      row(brightLux, restartOff + turnOff, false),
    ] : [
      row(brightLux, firstOff, false),
      row(hasMiddle ? middleHigh : brightLux, firstOff + 1, false),
      row(darkLux, firstOff + 2, turnOn === 0, turnOn > 0 ? firstOff + 2 : -1),
      row(darkLux, firstOff + 2 + turnOn, true),
      row(brightLux, firstOff + 3 + turnOn, false),
    ]),
  ];

  const recoverBright = 20 + turnOff;
  const faultRecovery = [
    row(brightLux, 0, false),
    row(darkLux, 1, turnOn === 0, turnOn > 0 ? 1 : -1),
    row(brightLux, 1, true, -1, false, true),
    row(darkLux, 2, true, -1, false, true),
    row(darkLux, 3, true),
    row(brightLux, 5, turnOff > 0, turnOff > 0 ? 5 : -1),
    row(brightLux, 5, true, -1, false, true),
    row(hasMiddle ? middleLow : darkLux, 6, true),
    row(brightLux, recoverBright, turnOff > 0, turnOff > 0 ? recoverBright : -1),
    ...(turnOff > 1 ? [row(brightLux, recoverBright + turnOff - 1, true, recoverBright)] : []),
    row(brightLux, recoverBright + turnOff, false),
    row(brightLux, recoverBright + turnOff + 1, true, -1, false, true),
  ];

  const result = [
    { name: '阈值等号和延时边界（含时刻零）', rows: threshold },
    { name: '进出隧道', rows: tunnel },
    { name: '点亮计时取消和重新计时', rows: cancelOn },
    { name: '关灯计时取消和重新计时', rows: cancelOff },
    { name: '信号故障强制点亮及恢复', rows: faultRecovery },
  ];
  if (hasMiddle) {
    result.push({ name: '中间区照度小幅波动', rows: [
      row(middleLow, 0, false),
      row(middleHigh, 1, false),
      row(middleLow, 2, false),
      row(darkLux, 10, turnOn === 0, turnOn > 0 ? 10 : -1),
      row(darkLux, 10 + turnOn, true),
      row(middleLow, 11 + turnOn, true),
      row(middleHigh, 12 + turnOn, true),
      row(middleLow, 13 + turnOn, true),
    ] });
  }
  return result;
}
