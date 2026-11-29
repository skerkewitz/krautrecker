import { writeFileSync } from 'node:fs';
import { exportSong } from '../src/export/exportSong';
import { fail, loadProject, parseArgs } from './cli';

/**
 * npm run export -- <project.json | demo:id> <out.zip>
 *
 * Writes the song's export for a game: the driver, the song data, the samples and their directory,
 * a manifest, a preview and a .spc (docs/driver.md). The hardware warnings and errors are printed;
 * with an error the zip is still written, and the command exits with 1.
 */

const USAGE = 'Usage: npm run export -- <project.json | demo:id> <out.zip>';

const { positional, options } = parseArgs(process.argv.slice(2), []);
if (positional.length !== 2 || options.size) fail(USAGE);

let project;
try {
  project = loadProject(positional[0]);
} catch (e) {
  fail(`Cannot load ${positional[0]}: ${(e as Error).message}`);
}
const out = exportSong(project);
writeFileSync(positional[1], out.zip);

const kb = (bytes: number) => `${(bytes / 1024).toFixed(1)} KB`;
const hex = (v: number) => `$${v.toString(16).toUpperCase()}`;
process.stdout.write(`${positional[1]}: ${out.files.map((f) => f.name).join(', ')} (${kb(out.zip.length)})\n`);
const a = out.manifest.aram;
if (a) {
  process.stdout.write(
    `ARAM: song ${kb(a.song.bytes)}, samples ${kb(a.samples.bytes)}, echo ${kb(a.echo.bytes)}; ` +
      `free for effects ${kb(a.free.bytes)} at ${hex(a.free.address)}, directory entries ${a.directory.firstFree}-${a.directory.capacity - 1}\n`,
  );
}
for (const d of out.diagnostics) process.stdout.write(`${d.severity}: ${d.message}\n`);
if (out.diagnostics.some((d) => d.severity === 'error')) process.exit(1);
