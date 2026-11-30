import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { exportSong } from '../src/export/exportSong';
import { readSpc } from '../src/export/spc';
import { DEMOS } from '../src/model/demos';
import { Apu } from '../src/spc700/apu';
import { fail, loadProject, parseArgs } from './cli';

/**
 * npm run mesen-check -- <Mesen.exe> [project.json | demo:id ...] [--ticks n]
 *
 * Checks the driver write for write against Mesen, an emulator that is not Krautrecker's own. Each
 * song's .spc runs in Mesen headless, where a Lua script hooks the SPC700's writes to $F2/$F3 and logs
 * every DSP write with the driver tick it belongs to. The same .spc runs on Krautrecker's APU, and the
 * tool reports the first write where the two logs differ. Without songs it checks every demo.
 */

const USAGE = 'Usage: npm run mesen-check -- <Mesen.exe> [project.json | demo:id ...] [--ticks n]';
const TICK = 0x48;
/** Ticks past the song's end, so the loop back is covered. */
const AFTER_END = 40;
/** The script's exit code once it has logged every tick; anything else means Mesen stopped early. */
const DONE = 42;
/**
 * Mesen's audio player moves on after 3 s of quiet or at a fixed track length, which would end a run
 * early, and its Lua scripts may only write files when allowed. These override the user's settings.
 */
const MESEN_SETTINGS = [
  '--audio.AudioPlayerAutoDetectSilence=false',
  '--audio.AudioPlayerEnableTrackLength=false',
  '--debug.scriptWindow.AllowIoOsAccess=true',
];

const { positional, options } = parseArgs(process.argv.slice(2), ['ticks']);
if (positional.length < 1 || options.has('help')) fail(USAGE);
const mesen = positional[0];
const songs = positional.length > 1 ? positional.slice(1) : DEMOS.map((d) => `demo:${d.id}`);
const dir = mkdtempSync(join(tmpdir(), 'krautrecker-mesen-'));

/** One DSP write as both sides log it: tick, register and value, in hex. */
const line = (tick: number, register: number, value: number) =>
  `${tick} ${register.toString(16).padStart(2, '0')} ${value.toString(16).padStart(2, '0')}`;

function ourWrites(spc: Uint8Array, ticks: number): string[] {
  const s = readSpc(spc);
  const apu = new Apu();
  apu.ram.set(s.ram);
  apu.write(0xf1, s.ram[0xf1]);
  for (let r = 0; r < 128; r++) apu.dspRegisters.write(r, s.dspRegisters[r]);
  apu.cpu.state = s.cpu;
  const writes: string[] = [];
  const tick = () => apu.ram[TICK] | (apu.ram[TICK + 1] << 8);
  apu.onDspWrite = (r, v) => {
    if (tick() < ticks) writes.push(line(tick(), r, v));
  };
  while (tick() < ticks) apu.runUntil(apu.cycles + 10_000);
  return writes;
}

function mesenWrites(spcPath: string, ticks: number): string[] {
  const logPath = join(dir, 'mesen.log').replaceAll('\\', '/');
  const script = join(dir, 'log.lua');
  writeFileSync(
    script,
    `
local out = io.open("${logPath}", "w")
local reg, done = 0, false
local function tick() return emu.read(${TICK}, emu.memType.spcRam) + emu.read(${TICK + 1}, emu.memType.spcRam) * 256 end
emu.addMemoryCallback(function(address, value)
  if address == 0xF2 then reg = value return end
  if reg >= 0x80 then return end
  local t = tick()
  if t < ${ticks} then out:write(string.format("%d %02x %02x\\n", t, reg, value)) end
end, emu.callbackType.write, 0xF2, 0xF3, emu.cpuType.spc, emu.memType.spcMemory)
emu.addEventCallback(function()
  if done or tick() < ${ticks} then return end
  done = true
  out:close()
  emu.stop(${DONE})
end, emu.eventType.endFrame)
`,
  );
  const r = spawnSync(mesen, ['--testrunner', spcPath, script, ...MESEN_SETTINGS], { timeout: 600_000 });
  if (r.status !== DONE || !existsSync(logPath)) {
    fail(`Mesen stopped before tick ${ticks} (exit ${r.status ?? r.error?.message ?? r.signal})`);
  }
  // Lua writes text files with CRLF on Windows.
  return readFileSync(logPath, 'utf8').split(/\r?\n/).filter(Boolean);
}

let failed = 0;
for (const arg of songs) {
  let project;
  try {
    project = loadProject(arg);
  } catch (e) {
    fail(`Cannot load ${arg}: ${(e as Error).message}`);
  }
  const out = exportSong(project);
  const spc = out.files.find((f) => f.name === 'song.spc')?.bytes;
  if (!spc) fail(`${arg}: the export has no .spc (${out.diagnostics.map((d) => d.message).join('; ')})`);
  const spcPath = join(dir, 'song.spc');
  writeFileSync(spcPath, spc);
  const ticks = options.has('ticks') ? Number(options.get('ticks')) : out.manifest.loop.totalTicks + AFTER_END;

  const ours = ourWrites(spc, ticks);
  const theirs = mesenWrites(spcPath, ticks);
  let i = 0;
  while (i < ours.length && i < theirs.length && ours[i] === theirs[i]) i++;
  if (i === ours.length && i === theirs.length) {
    process.stdout.write(`${arg}: ${ours.length} DSP writes in ${ticks} ticks, the same in Mesen\n`);
    continue;
  }
  failed++;
  const show = (w: string | undefined) => {
    if (!w) return 'no write';
    const [t, r, v] = w.split(' ');
    return `tick ${t}, $${r} = $${v}`;
  };
  process.stdout.write(
    `${arg}: differs from Mesen at DSP write ${i} of ${ours.length}: ours ${show(ours[i])}, Mesen ${show(theirs[i])}\n`,
  );
}
if (failed) process.exit(1);
