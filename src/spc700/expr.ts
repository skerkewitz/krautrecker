/**
 * Expressions in assembler operands: numbers, symbols and integer operators. Evaluation returns
 * undefined while a symbol is not yet known, which the first pass uses for forward references.
 *
 * Numbers are decimal, `$1F` or `0x1F` hex, or `%1010` binary. Operators, from tightest to
 * loosest: unary `-`, `~`, `<` (low byte) and `>` (high byte); `*`, `/`, `%`; `+`, `-`; `<<`, `>>`;
 * `&`; `^`; `|`. Parentheses group.
 */

export class ExprError extends Error {}

export type Lookup = (name: string) => number | undefined;

type Token = { kind: 'num'; value: number } | { kind: 'sym'; name: string } | { kind: 'op'; op: string };

const SYMBOL = /^[A-Za-z_@][A-Za-z0-9_@]*/;

function tokenize(text: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  while (i < text.length) {
    const rest = text.slice(i);
    const space = /^\s+/.exec(rest);
    if (space) {
      i += space[0].length;
      continue;
    }
    const num = /^(?:\$([0-9A-Fa-f]+)|0[xX]([0-9A-Fa-f]+)|%([01]+)|([0-9]+))/.exec(rest);
    if (num) {
      const [all, hex1, hex2, bin, dec] = num;
      const value = hex1 !== undefined ? parseInt(hex1, 16) : hex2 !== undefined ? parseInt(hex2, 16) : bin !== undefined ? parseInt(bin, 2) : parseInt(dec, 10);
      out.push({ kind: 'num', value });
      i += all.length;
      continue;
    }
    const sym = SYMBOL.exec(rest);
    if (sym) {
      out.push({ kind: 'sym', name: sym[0] });
      i += sym[0].length;
      continue;
    }
    const op = /^(<<|>>|[-+*/%&|^~<>()])/.exec(rest);
    if (op) {
      out.push({ kind: 'op', op: op[0] });
      i += op[0].length;
      continue;
    }
    throw new ExprError(`Unexpected "${rest[0]}" in expression "${text}"`);
  }
  return out;
}

const BINARY: { ops: string[] }[] = [{ ops: ['|'] }, { ops: ['^'] }, { ops: ['&'] }, { ops: ['<<', '>>'] }, { ops: ['+', '-'] }, { ops: ['*', '/', '%'] }];

/** The symbols an expression names, so the assembler can resolve local labels before evaluating. */
export function symbolsIn(text: string): string[] {
  return tokenize(text).flatMap((t) => (t.kind === 'sym' ? [t.name] : []));
}

export function evaluate(text: string, lookup: Lookup): number | undefined {
  const tokens = tokenize(text);
  if (tokens.length === 0) throw new ExprError('Missing expression');
  let pos = 0;
  const peek = () => tokens[pos];
  const isOp = (op: string) => {
    const t = tokens[pos];
    return t?.kind === 'op' && t.op === op;
  };

  // undefined propagates through every operator: one unknown symbol makes the value unknown.
  const apply = (op: string, a: number | undefined, b: number | undefined): number | undefined => {
    if (a === undefined || b === undefined) return undefined;
    switch (op) {
      case '|':
        return a | b;
      case '^':
        return a ^ b;
      case '&':
        return a & b;
      case '<<':
        return a << b;
      case '>>':
        return a >> b;
      case '+':
        return a + b;
      case '-':
        return a - b;
      case '*':
        return a * b;
      case '/':
      case '%':
        if (b === 0) throw new ExprError(`Division by zero in "${text}"`);
        return op === '/' ? Math.trunc(a / b) : a % b;
    }
    throw new ExprError(`Unknown operator ${op}`);
  };

  const binary = (level: number): number | undefined => {
    if (level === BINARY.length) return unary();
    let left = binary(level + 1);
    for (;;) {
      const t = peek();
      if (t?.kind !== 'op' || !BINARY[level].ops.includes(t.op)) return left;
      pos++;
      left = apply(t.op, left, binary(level + 1));
    }
  };

  const unary = (): number | undefined => {
    const t = peek();
    if (t?.kind === 'op' && ['-', '~', '<', '>', '+'].includes(t.op)) {
      pos++;
      const v = unary();
      if (v === undefined) return undefined;
      if (t.op === '-') return -v;
      if (t.op === '~') return ~v;
      if (t.op === '<') return v & 0xff;
      if (t.op === '>') return (v >> 8) & 0xff;
      return v;
    }
    return primary();
  };

  const primary = (): number | undefined => {
    const t = tokens[pos++];
    if (!t) throw new ExprError(`Expression "${text}" ends too early`);
    if (t.kind === 'num') return t.value;
    if (t.kind === 'sym') return lookup(t.name);
    if (t.op === '(') {
      const v = binary(0);
      if (!isOp(')')) throw new ExprError(`Missing ")" in "${text}"`);
      pos++;
      return v;
    }
    throw new ExprError(`Unexpected "${t.op}" in "${text}"`);
  };

  const value = binary(0);
  if (pos !== tokens.length) throw new ExprError(`Unexpected text after expression in "${text}"`);
  return value;
}
