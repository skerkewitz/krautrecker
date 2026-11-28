import { describe, expect, it } from 'vitest';
import { renderSong } from '../../analysis/render';
import { compileSong } from '../../compiler/compile';
import { parseProject, serializeProject } from '../../io/projectFile';
import { DEMOS } from '.';

describe('the demo songs', () => {
  it('have unique IDs and titles', () => {
    expect(new Set(DEMOS.map((d) => d.id)).size).toBe(DEMOS.length);
    expect(new Set(DEMOS.map((d) => d.title)).size).toBe(DEMOS.length);
  });

  for (const demo of DEMOS) {
    describe(demo.title, () => {
      it('compiles the same IR every time, and after a save and load', () => {
        const ir = JSON.stringify(compileSong(demo.make()));
        expect(JSON.stringify(compileSong(demo.make()))).toBe(ir);
        expect(JSON.stringify(compileSong(parseProject(serializeProject(demo.make()))))).toBe(ir);
      });

      it('has no hardware warnings: no steals, no dropped notes, no aliasing, ARAM in budget', () => {
        const ir = compileSong(demo.make());
        expect(ir.diagnostics.filter((d) => d.severity !== 'info').map((d) => d.message)).toEqual([]);
      });

      it('never clamps the voice mix, the echo or the output', () => {
        const r = renderSong(demo.make(), { stems: false });
        const total = r.mix.clips.reduce((a, c) => ({ voice: a.voice + c.voice, echo: a.echo + c.echo, output: a.output + c.output }), { voice: 0, echo: 0, output: 0 });
        expect(total).toEqual({ voice: 0, echo: 0, output: 0 });
      });
    });
  }
});
