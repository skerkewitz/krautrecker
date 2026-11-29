import { exportSong, type SongExport } from '../export/exportSong';
import { migrate } from '../model/schema';
import type { Project } from '../model/types';

/** The project file is the project itself as JSON; samples are already base64 inside. */
export function serializeProject(project: Project): string {
  return JSON.stringify(project);
}

export function parseProject(json: string): Project {
  return migrate(JSON.parse(json));
}

export function downloadProject(project: Project): void {
  download(serializeProject(project), 'application/json', `${fileName(project)}.krautrecker.json`);
}

/** A file name from the project title. */
const fileName = (project: Project) => (project.title || 'project').replace(/[^\w\- ]+/g, '_');

function download(bytes: BlobPart, type: string, name: string): void {
  const url = URL.createObjectURL(new Blob([bytes], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Exports the song for a game (docs/driver.md) and downloads the zip; returns what it wrote. */
export function downloadExport(project: Project): SongExport {
  const out = exportSong(project);
  download(out.zip as Uint8Array<ArrayBuffer>, 'application/zip', `${fileName(project)}.snes.zip`);
  return out;
}
