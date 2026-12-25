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
      내 PC에만 저장되는 기준 평가액(12.24 리밸런싱 기준 stock1, stock2)을 설정합니다.
      예: node scripts/tune_local.mjs init

  deposit --month YYYY-MM --amount <실제입금액> [--note <메모>]
      계좌 2(적립식)의 특정 월 실제 적립금을 비밀 배율로 환산해 data/config.json에 기록합니다.
      예: node scripts/tune_local.mjs deposit --month 2027-01 --amount 300000 --note "추가 납입"

  isa-transfer --date YYYY-MM-DD --amount <실제이체액> [--note <메모>]
      계좌 1(ISA 만기 이체)의 추가 입금을 비밀 배율로 환산해 data/config.json에 기록합니다.
      예: node scripts/tune_local.mjs isa-transfer --date 2028-03-15 --amount 10000000 --note "ISA 만기 이체"

  sync --account stock1|stock2
      실제 보유 수량과 평균단가를 입력하면 가상 1,000만 원 기준으로 재환산해 data/config.json을 갱신합니다.
`);
}

async function requireSecrets() {
  const secrets = await readJson(SECRETS_PATH);
  if (!secrets?.stock1RealCost || !secrets?.stock2RealCost) {
    console.error('먼저 `node scripts/tune_local.mjs init` 명령으로 기준 배율을 설정하세요.');
    process.exit(1);
  }
  return secrets;
}

async function cmdInit(args) {
  const rl = readline.createInterface({ input, output });
  try {
    const s1 = Number(args.stock1 || (await rl.question('계좌 1 (거치식) 12.24 기준 평가액(원): ')).replace(/,/g, ''));
    const s2 = Number(args.stock2 || (await rl.question('계좌 2 (적립식) 12.24 기준 평가액(원): ')).replace(/,/g, ''));
    if (!Number.isFinite(s1) || s1 <= 0 || !Number.isFinite(s2) || s2 <= 0) {
      throw new Error('올바른 양의 숫자를 입력해 주세요.');
    }
    await writeJson(SECRETS_PATH, {
      stock1RealCost: s1,
      stock2RealCost: s2,
      updatedAt: new Date().toISOString(),
    });
    console.log(`완료: 비밀 배율 설정이 저장소 외부(${SECRETS_PATH})에 저장되었습니다.`);
  } finally {
    rl.close();
  }
}

async function cmdDeposit(args) {
  const secrets = await requireSecrets();
  const month = args.month;
  const realAmount = Number(String(args.amount || '').replace(/,/g, ''));
  if (!/^\d{4}-\d{2}$/.test(month || '') || !Number.isFinite(realAmount) || realAmount < 0) {
    throw new Error('--month YYYY-MM 및 --amount <실제원화> 옵션이 필요합니다.');
  }
  const scale = BASE_VIRTUAL_PRINCIPAL / secrets.stock2RealCost;
  const virtualAmount = Math.round(realAmount * scale);
  const config = await readJson(CONFIG_PATH);
  if (!config) throw new Error(`${CONFIG_PATH} 파일을 찾을 수 없습니다.`);

  config.accounts.stock2.monthlyOverrides = config.accounts.stock2.monthlyOverrides || {};
  config.accounts.stock2.monthlyOverrides[month] = {
    virtualAmount,
    note: typeof args.note === 'string' ? args.note : '실제 납입 반영',
  };
  await writeJson(CONFIG_PATH, config);
  console.log(`완료: ${month} 가상 적립금 ${virtualAmount.toLocaleString()}원으로 data/config.json 반영 (실제 금액 미기록)`);
}

async function cmdIsaTransfer(args) {
  const secrets = await requireSecrets();
  const date = args.date;
  const realAmount = Number(String(args.amount || '').replace(/,/g, ''));
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '') || !Number.isFinite(realAmount) || realAmount <= 0) {
    throw new Error('--date YYYY-MM-DD 및 --amount <실제원화> 옵션이 필요합니다.');
  }
  const scale = BASE_VIRTUAL_PRINCIPAL / secrets.stock1RealCost;
  const virtualAmount = Math.round(realAmount * scale);
  const config = await readJson(CONFIG_PATH);
  if (!config) throw new Error(`${CONFIG_PATH} 파일을 찾을 수 없습니다.`);

  config.accounts.stock1.transactions = config.accounts.stock1.transactions || [];
  config.accounts.stock1.transactions.push({
    date,
    type: 'deposit',
    virtualAmount,
    note: typeof args.note === 'string' ? args.note : 'ISA 만기 이체',
  });
  await writeJson(CONFIG_PATH, config);
  console.log(`완료: ${date} 계좌 1 가상 추가입금 ${virtualAmount.toLocaleString()}원 반영 (실제 금액 미기록)`);
}

async function cmdSync(args) {
  const account = args.account;
  if (account !== 'stock1' && account !== 'stock2') {
    throw new Error('--account stock1 또는 --account stock2 옵션을 지정하세요.');
  }
  const config = await readJson(CONFIG_PATH);
  if (!config) throw new Error(`${CONFIG_PATH} 파일을 찾을 수 없습니다.`);

  const rl = readline.createInterface({ input, output });
  try {
    const codes = Object.keys(config.etfs);
    const inputs = {};
    let totalRealCost = 0;

    for (const code of codes) {
      const name = config.etfs[code].name;
      const shares = Number((await rl.question(`[${name}] 실제 보유 수량(주): `)).replace(/,/g, ''));
      const avgCost = Number((await rl.question(`[${name}] 실제 평균매입단가(원): `)).replace(/,/g, ''));
      if (!Number.isFinite(shares) || shares < 0 || !Number.isFinite(avgCost) || avgCost < 0) {
        throw new Error('올바른 숫자를 입력해 주세요.');
      }
      inputs[code] = { shares, avgCost };
      totalRealCost += shares * avgCost;
    }

    if (totalRealCost <= 0) {
      throw new Error('총 매수원금이 0보다 커야 합니다.');
    }

    const scale = BASE_VIRTUAL_PRINCIPAL / totalRealCost;
    const newHoldings = {};
    const newWeights = {};
    for (const code of codes) {
      const value = inputs[code].shares * inputs[code].avgCost;
      newHoldings[code] = {
        virtualShares: round(inputs[code].shares * scale, 6),
        avgCost: round(inputs[code].avgCost, 2),
      };
      newWeights[code] = round(value / totalRealCost, 7);
    }

    config.accounts[account].initialWeights = newWeights;
    config.accounts[account].holdings = newHoldings;
    config.accounts[account].initialVirtualPrincipal = BASE_VIRTUAL_PRINCIPAL;
    await writeJson(CONFIG_PATH, config);

    const secrets = (await readJson(SECRETS_PATH)) || {};
    secrets[`${account}RealCost`] = totalRealCost;
    secrets.updatedAt = new Date().toISOString();
    await writeJson(SECRETS_PATH, secrets);

    console.log(`완료: ${account} 가상 1,000만 원 기준으로 data/config.json 재환산 완료 (실제 금액은 저장소 외부에만 보관)`);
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
      await cmdDeposit(args);
      break;
    case 'isa-transfer':
      await cmdIsaTransfer(args);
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
