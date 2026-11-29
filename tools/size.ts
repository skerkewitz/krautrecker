import { compileSong } from '../src/compiler/compile';
import { formatSongSize, measureSongSize } from '../src/analysis/songSize';
import { fail, loadProject, parseArgs } from './cli';

/**
 * npm run size -- <project.json | demo>... [--json]
 *
 * Prints how many bytes each song's IR would take as driver data, for three driver designs, next
 * to the ARAM left after driver, directory, samples and echo. See src/analysis/songSize.ts.
 */

const USAGE = 'Usage: npm run size -- <project.json | demo | demo:<id>>... [--json]';

const { positional, options } = parseArgs(process.argv.slice(2), []);
if (positional.length === 0 || options.has('help')) fail(USAGE);
const unknown = [...options.keys()].filter((k) => k !== 'json');
if (unknown.length) fail(`Unknown option --${unknown[0]}\n${USAGE}`);

const results = positional.map((arg) => {
  let project;
  try {
    project = loadProject(arg);
  } catch (e) {
    fail(`Cannot load ${arg}: ${(e as Error).message}`);
  }
  return { song: arg, title: project.title, size: measureSongSize(compileSong(project)) };
});

if (options.has('json')) process.stdout.write(JSON.stringify(results, null, 2) + '\n');
else process.stdout.write(results.map((r) => formatSongSize(r.title, r.size)).join('\n'));
