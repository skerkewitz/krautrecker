import { readFileSync, writeFileSync } from 'node:fs';
import { projectWithSceneBlock, sceneToText, textToBlock, PatternTextError } from '../src/io/patternText';
import { serializeProject } from '../src/io/projectFile';
import type { Project } from '../src/model/types';
import { fail, loadProject, parseArgs } from './cli';

/**
 * npm run pattern -- export <project.json | demo> <scene-id | name> [out.txt]
 * npm run pattern -- import <project.json | demo> <scene-id | name> <in.txt> [--out project.json]
 *
 * Export prints (or writes) a scene as pattern text, as it plays: one column group per song track,
 * clips looped to the scene length. Import replaces the scene's content with the text and writes
 * the project back (to --out, else in place; "demo" needs --out). A track whose content changed
 * gets a new clip of its own, so other scenes that shared its clip stay as they were.
 */

const USAGE = [
  'Usage:',
  '  npm run pattern -- export <project.json | demo> <scene-id | name> [out.txt]',
  '  npm run pattern -- import <project.json | demo> <scene-id | name> <in.txt> [--out project.json]',
].join('\n');

function findScene(project: Project, ref: string) {
  const scene = project.scenes.find((s) => s.id === ref) ?? project.scenes.find((s) => s.name === ref);
  if (!scene) fail(`No scene "${ref}". Scenes: ${project.scenes.map((s) => `${s.id} ("${s.name}")`).join(', ')}`);
  return scene;
}

function load(arg: string): Project {
  try {
    return loadProject(arg);
  } catch (e) {
    fail(`Cannot load ${arg}: ${(e as Error).message}`);
  }
}

const { positional, options } = parseArgs(process.argv.slice(2), ['out']);
const [command, file, ref, path] = positional;

if (command === 'export' && file && ref && positional.length <= 4) {
  const project = load(file);
  const text = sceneToText(project, findScene(project, ref));
  if (path) writeFileSync(path, text);
  else process.stdout.write(text);
} else if (command === 'import' && file && ref && path && positional.length === 4) {
  if (file === 'demo' && !options.has('out')) fail('Importing into the demo song needs --out <project.json>.');
  const project = load(file);
  const scene = findScene(project, ref);
  let updated: Project;
  try {
    updated = projectWithSceneBlock(project, scene.id, textToBlock(readFileSync(path, 'utf8')));
  } catch (e) {
    fail(e instanceof PatternTextError ? `${path}, ${e.message}` : (e as Error).message);
  }
  const lines = updated.scenes.find((s) => s.id === scene.id)!.lines;
  const out = options.get('out');
  const target = typeof out === 'string' ? out : file;
  writeFileSync(target, serializeProject(updated));
  process.stderr.write(`Scene "${scene.name}" (${scene.id}): ${lines} lines imported into ${target}.\n`);
} else fail(USAGE);
