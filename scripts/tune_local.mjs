#!/usr/bin/env node
/**
 * 내 PC 전용 프라이버시 안전 환산 도우미 (Git 저장소에 실제 금액을 남기지 않음)
 * 비밀 배율 설정 파일은 저장소 바깥(%USERPROFILE%\.pension-tracker-secrets.json)에만 저장됩니다.
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const CONFIG_PATH = path.resolve(__dirname, '..', 'data', 'config.json');
const SECRETS_PATH = path.join(os.homedir(), '.pension-tracker-secrets.json');
const BASE_VIRTUAL_PRINCIPAL = 10000000;

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token.startsWith('--')) {
      const key = token.slice(2);
      const next = argv[i + 1];
      if (next && !next.startsWith('--')) {
        args[key] = next;
        i++;
      } else {
        args[key] = true;
      }
    } else {
      args._.push(token);
    }
  }
  return args;
}

async function readJson(filePath, fallback = null) {
  try {
    return JSON.parse(await fs.readFile(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

async function writeJson(filePath, data) {
  await fs.writeFile(filePath, JSON.stringify(data, null, 2) + '\n', 'utf8');
}

function round(val, digits = 6) {
  const f = 10 ** digits;
  return Math.round((val + Number.EPSILON) * f) / f;
}

function resolveTracker(args, config) {
  const id = args.tracker || 'pension';
  if (!config?.trackers?.[id]) {
    throw new Error(`알 수 없는 트래커입니다: ${id} (사용 가능: ${Object.keys(config.trackers).join(', ')})`);
  }
  return { id, tracker: config.trackers[id] };
}

function printHelp() {
  console.log(`
사용법: node scripts/tune_local.mjs <명령> [--tracker pension|isa] [옵션]

비밀 배율 파일 위치 (저장소 외부): ${SECRETS_PATH}

명령:
  init [--tracker pension|isa]
      내 PC에만 저장되는 기준 평가액을 설정합니다.

  deposit [--tracker pension|isa] --date YYYY-MM-DD --amount <실제입금액> [--note <메모>]
      추가 납입금을 비밀 배율로 환산해 data/config.json에 기록합니다.

  rebalance [--tracker pension|isa] --date YYYY-MM-DD [--note <메모>]
      특정 날짜에 목표 비중으로 리밸런싱 이벤트를 기록합니다.

  sync [--tracker pension|isa]
      실제 보유 수량과 기준 단가를 입력하면 1,000만 원 환산 기준으로 data/config.json을 갱신합니다.
`);
}

async function cmdInit(args) {
  const config = await readJson(CONFIG_PATH);
  const { id } = resolveTracker(args, config);
  const rl = readline.createInterface({ input, output });
  try {
    const val = Number(args.amount || (await rl.question(`[${id}] 기준 총 평가액(원): `)).replace(/,/g, ''));
    if (!Number.isFinite(val) || val <= 0) {
      throw new Error('올바른 양의 숫자를 입력해 주세요.');
    }
    const secrets = (await readJson(SECRETS_PATH)) || {};
    secrets[`${id}RealValue`] = val;
    secrets.updatedAt = new Date().toISOString();
    await writeJson(SECRETS_PATH, secrets);
    console.log(`완료: [${id}] 비밀 배율 설정이 저장소 외부(${SECRETS_PATH})에 저장되었습니다.`);
  } finally {
    rl.close();
  }
}

async function cmdDeposit(args) {
  const config = await readJson(CONFIG_PATH);
  const { id, tracker } = resolveTracker(args, config);
  const secrets = await readJson(SECRETS_PATH);
  const realBase = secrets?.[`${id}RealValue`] || (id === 'pension' ? secrets?.portfolioRealValue : null);
  if (!realBase) {
    throw new Error(`먼저 \`node scripts/tune_local.mjs init --tracker ${id}\` 명령으로 기준 평가액을 설정하세요.`);
  }
  const date = args.date;
  const realAmount = Number(String(args.amount || '').replace(/,/g, ''));
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '') || !Number.isFinite(realAmount) || realAmount <= 0) {
    throw new Error('--date YYYY-MM-DD 및 --amount <실제원화> 옵션이 필요합니다.');
  }
  const scale = BASE_VIRTUAL_PRINCIPAL / realBase;
  const virtualAmount = Math.round(realAmount * scale);
  tracker.transactions = tracker.transactions || [];
  tracker.transactions.push({
    date,
    type: 'deposit',
    virtualAmount,
    note: typeof args.note === 'string' ? args.note : '추가 납입',
  });
  await writeJson(CONFIG_PATH, config);
  console.log(`완료: [${id}] ${date} 환산 추가입금 ${virtualAmount.toLocaleString()}원 반영 (실제 금액 미기록)`);
}

async function cmdRebalance(args) {
  const config = await readJson(CONFIG_PATH);
  const { id, tracker } = resolveTracker(args, config);
  const date = args.date;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '')) {
    throw new Error('--date YYYY-MM-DD 옵션이 필요합니다.');
  }
  tracker.transactions = tracker.transactions || [];
  tracker.transactions.push({
    date,
    type: 'rebalance',
    note: typeof args.note === 'string' ? args.note : '목표 비중 리밸런싱',
  });
  await writeJson(CONFIG_PATH, config);
  console.log(`완료: [${id}] ${date} 리밸런싱 이벤트가 data/config.json에 기록되었습니다.`);
}

async function cmdSync(args) {
  const config = await readJson(CONFIG_PATH);
  const { id, tracker } = resolveTracker(args, config);
  const rl = readline.createInterface({ input, output });
  try {
    const codes = tracker.portfolioCodes;
    const inputs = {};
    let totalRealValue = 0;

    for (const code of codes) {
      const name = config.etfs[code].name;
      const shares = Number((await rl.question(`[${name}] 실제 보유 수량(주): `)).replace(/,/g, ''));
      const price = Number((await rl.question(`[${name}] 기준 단가(원): `)).replace(/,/g, ''));
      if (!Number.isFinite(shares) || shares < 0 || !Number.isFinite(price) || price < 0) {
        throw new Error('올바른 숫자를 입력해 주세요.');
      }
      inputs[code] = { shares, price };
      totalRealValue += shares * price;
    }

    if (totalRealValue <= 0) {
      throw new Error('총 평가액이 0보다 커야 합니다.');
    }

    const scale = BASE_VIRTUAL_PRINCIPAL / totalRealValue;
    const newHoldings = {};
    const newWeights = {};
    for (const code of codes) {
      const value = inputs[code].shares * inputs[code].price;
      newHoldings[code] = {
        virtualShares: round(inputs[code].shares * scale, 6),
        avgCost: round(inputs[code].price, 2),
      };
      newWeights[code] = round(value / totalRealValue, 7);
    }

    tracker.initialWeights = newWeights;
    tracker.holdings = newHoldings;
    tracker.initialVirtualPrincipal = BASE_VIRTUAL_PRINCIPAL;
    await writeJson(CONFIG_PATH, config);

    const secrets = (await readJson(SECRETS_PATH)) || {};
    secrets[`${id}RealValue`] = totalRealValue;
    secrets.updatedAt = new Date().toISOString();
    await writeJson(SECRETS_PATH, secrets);

    console.log(`완료: [${id}] 총액 1,000만 원 환산 기준으로 data/config.json 갱신 완료 (실제 금액은 저장소 외부에만 보관)`);
  } finally {
    rl.close();
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const command = args._[0];

  switch (command) {
    case 'init':
      await cmdInit(args);
      break;
    case 'deposit':
    case 'isa-transfer':
      await cmdDeposit(args);
      break;
    case 'rebalance':
      await cmdRebalance(args);
      break;
    case 'sync':
      await cmdSync(args);
      break;
    default:
      printHelp();
      break;
  }
}

main().catch((err) => {
  console.error('[error]', err.message);
  process.exit(1);
});
