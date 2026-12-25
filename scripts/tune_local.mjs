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

function printHelp() {
  console.log(`
사용법: node scripts/tune_local.mjs <명령> [옵션]

비밀 배율 파일 위치 (저장소 외부): ${SECRETS_PATH}

명령:
  init
      내 PC에만 저장되는 12.24 기준 평가액을 설정합니다.
      예: node scripts/tune_local.mjs init

  isa-transfer --date YYYY-MM-DD --amount <실제이체액> [--note <메모>]
      ISA 만기 추가 이체금을 비밀 배율로 환산해 data/config.json에 기록합니다.
      예: node scripts/tune_local.mjs isa-transfer --date 2028-03-15 --amount 10000000 --note "ISA 만기 이체"

  rebalance --date YYYY-MM-DD [--note <메모>]
      특정 날짜에 목표 비중(70:20:10)으로 리밸런싱 이벤트를 기록합니다.
      예: node scripts/tune_local.mjs rebalance --date 2027-06-30 --note "정기 리밸런싱"

  sync
      실제 보유 수량과 현재단가/평단을 입력하면 가상 1,000만 원 기준으로 data/config.json을 재환산합니다.
`);
}

async function requireSecrets() {
  const secrets = await readJson(SECRETS_PATH);
  if (!secrets?.portfolioRealValue) {
    console.error('먼저 `node scripts/tune_local.mjs init` 명령으로 기준 평가액을 설정하세요.');
    process.exit(1);
  }
  return secrets;
}

async function cmdInit(args) {
  const rl = readline.createInterface({ input, output });
  try {
    const val = Number(args.amount || (await rl.question('12.24 리밸런싱 기준 총 평가액(원): ')).replace(/,/g, ''));
    if (!Number.isFinite(val) || val <= 0) {
      throw new Error('올바른 양의 숫자를 입력해 주세요.');
    }
    await writeJson(SECRETS_PATH, {
      portfolioRealValue: val,
      updatedAt: new Date().toISOString(),
    });
    console.log(`완료: 비밀 배율 설정이 저장소 외부(${SECRETS_PATH})에 저장되었습니다.`);
  } finally {
    rl.close();
  }
}

async function cmdIsaTransfer(args) {
  const secrets = await requireSecrets();
  const date = args.date;
  const realAmount = Number(String(args.amount || '').replace(/,/g, ''));
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '') || !Number.isFinite(realAmount) || realAmount <= 0) {
    throw new Error('--date YYYY-MM-DD 및 --amount <실제원화> 옵션이 필요합니다.');
  }
  const scale = BASE_VIRTUAL_PRINCIPAL / secrets.portfolioRealValue;
  const virtualAmount = Math.round(realAmount * scale);
  const config = await readJson(CONFIG_PATH);
  if (!config) throw new Error(`${CONFIG_PATH} 파일을 찾을 수 없습니다.`);

  config.portfolio.transactions = config.portfolio.transactions || [];
  config.portfolio.transactions.push({
    date,
    type: 'deposit',
    virtualAmount,
    note: typeof args.note === 'string' ? args.note : 'ISA 만기 이체',
  });
  await writeJson(CONFIG_PATH, config);
  console.log(`완료: ${date} 가상 추가입금 ${virtualAmount.toLocaleString()}원 반영 (실제 금액 미기록)`);
}

async function cmdRebalance(args) {
  const date = args.date;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '')) {
    throw new Error('--date YYYY-MM-DD 옵션이 필요합니다.');
  }
  const config = await readJson(CONFIG_PATH);
  if (!config) throw new Error(`${CONFIG_PATH} 파일을 찾을 수 없습니다.`);

  config.portfolio.transactions = config.portfolio.transactions || [];
  config.portfolio.transactions.push({
    date,
    type: 'rebalance',
    note: typeof args.note === 'string' ? args.note : '목표 비중 리밸런싱',
  });
  await writeJson(CONFIG_PATH, config);
  console.log(`완료: ${date} 리밸런싱 이벤트가 data/config.json에 기록되었습니다.`);
}

async function cmdSync() {
  const config = await readJson(CONFIG_PATH);
  if (!config) throw new Error(`${CONFIG_PATH} 파일을 찾을 수 없습니다.`);

  const rl = readline.createInterface({ input, output });
  try {
    const codes = Object.keys(config.etfs);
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

    config.portfolio.initialWeights = newWeights;
    config.portfolio.holdings = newHoldings;
    config.portfolio.initialVirtualPrincipal = BASE_VIRTUAL_PRINCIPAL;
    await writeJson(CONFIG_PATH, config);

    const secrets = (await readJson(SECRETS_PATH)) || {};
    secrets.portfolioRealValue = totalRealValue;
    secrets.updatedAt = new Date().toISOString();
    await writeJson(SECRETS_PATH, secrets);

    console.log('완료: 가상 1,000만 원 기준으로 data/config.json 재환산 완료 (실제 금액은 저장소 외부에만 보관)');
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
    case 'isa-transfer':
      await cmdIsaTransfer(args);
      break;
    case 'rebalance':
      await cmdRebalance(args);
      break;
    case 'sync':
      await cmdSync();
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
