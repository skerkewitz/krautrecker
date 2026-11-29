import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { OPCODES } from '../src/spc700/opcodes';
import { compactCase, runCase, selectCases, type CompactCase, type SuiteCase } from '../src/spc700/singleStep';
import { fail, parseArgs } from './cli';

/**
 * npm run spc700-tests -- <dir> [--download] [--fixture]
 *
 * Runs the full SingleStepTests SPC700 suite (256 files of 1000 cases) against the CPU, from a
 * directory holding the suite's v1 files (00.json ... ff.json). --download fetches the missing files
 * into it first (81 MB). --fixture also rewrites src/spc700/fixtures/singleStep.json, the subset the
 * unit tests run.
 */

const USAGE = 'Usage: npm run spc700-tests -- <dir> [--download] [--fixture]';
const SOURCE = 'https://raw.githubusercontent.com/SingleStepTests/spc700/main/v1';
const FIXTURE = join('src', 'spc700', 'fixtures', 'singleStep.json');
const FIXTURE_CASES = 8;

const { positional, options } = parseArgs(process.argv.slice(2), []);
if (positional.length !== 1 || options.has('help')) fail(USAGE);
const unknown = [...options.keys()].filter((k) => k !== 'download' && k !== 'fixture');
if (unknown.length) fail(`Unknown option --${unknown[0]}\n${USAGE}`);
const dir = positional[0];
const file = (opcode: number) => join(dir, `${opcode.toString(16).padStart(2, '0')}.json`);

if (options.has('download')) {
  mkdirSync(dir, { recursive: true });
  for (const op of OPCODES) {
    if (existsSync(file(op.opcode))) continue;
    const name = `${op.opcode.toString(16).padStart(2, '0')}.json`;
    const res = await fetch(`${SOURCE}/${name}`);
    if (!res.ok) fail(`Download of ${name} failed: HTTP ${res.status}`);
    writeFileSync(file(op.opcode), await res.text());
    process.stdout.write(`downloaded ${name}\n`);
  }
}

const fixture: Record<string, CompactCase[]> = {};
let failedOpcodes = 0;
let cases = 0;
for (const op of OPCODES) {
  const key = op.opcode.toString(16).padStart(2, '0');
  if (!existsSync(file(op.opcode))) fail(`Missing ${file(op.opcode)}; run with --download`);
  const suite = JSON.parse(readFileSync(file(op.opcode), 'utf8')) as SuiteCase[];
  cases += suite.length;
  const failures = suite.map((c) => ({ c, problems: runCase(compactCase(c)) })).filter((x) => x.problems.length);
  if (failures.length) {
    failedOpcodes++;
    const first = failures[0];
    process.stdout.write(`${key} ${op.mnemonic} ${op.operands.join(', ')}: ${failures.length}/${suite.length} fail, e.g. ${first.c.name}: ${first.problems.slice(0, 3).join('; ')}\n`);
  }
  fixture[key] = selectCases(suite, FIXTURE_CASES);
}
process.stdout.write(`${256 - failedOpcodes}/256 opcodes pass (${cases} cases)\n`);

if (options.has('fixture')) {
  // One opcode per line keeps the file diffable.
  const body = Object.entries(fixture)
    .map(([k, v]) => `  ${JSON.stringify(k)}: ${JSON.stringify(v)}`)
    .join(',\n');
  writeFileSync(FIXTURE, `{\n${body}\n}\n`);
  process.stdout.write(`wrote ${FIXTURE}\n`);
}
if (failedOpcodes) process.exit(1);
