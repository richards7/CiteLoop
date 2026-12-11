/**
 * Safe recursive-descent mathematical expression evaluator.
 * Supports +, -, *, /, %, ^ (right-associative), parentheses, unary +/-,
 * scientific notation, percentage suffix (e.g. 15%), constants (PI, E),
 * and standard Math functions (sqrt, abs, round, floor, ceil, log, log10,
 * ln, exp, pow, min, max, sin, cos, tan).
 * Never uses eval() or new Function().
 */

type TokenType = 'NUMBER' | 'IDENT' | 'OP' | 'LPAREN' | 'RPAREN' | 'COMMA' | 'EOF';

interface Token {
  type: TokenType;
  value: string;
}

const MAX_EXPRESSION_LENGTH = 256;

const CONSTANTS: Record<string, number> = {
  pi: Math.PI,
  e: Math.E,
};

const FUNCTIONS: Record<string, (...args: number[]) => number> = {
  sqrt: (x) => Math.sqrt(x),
  abs: (x) => Math.abs(x),
  round: (x, digits = 0) => {
    const factor = Math.pow(10, digits);
    return Math.round(x * factor) / factor;
  },
  floor: (x) => Math.floor(x),
  ceil: (x) => Math.ceil(x),
  log: (x) => Math.log10(x),
  log10: (x) => Math.log10(x),
  ln: (x) => Math.log(x),
  exp: (x) => Math.exp(x),
  pow: (base, exp) => Math.pow(base, exp),
  min: (...args) => {
    if (args.length === 0) throw new Error('min() requires at least one argument');
    return Math.min(...args);
  },
  max: (...args) => {
    if (args.length === 0) throw new Error('max() requires at least one argument');
    return Math.max(...args);
  },
  sin: (x) => Math.sin(x),
  cos: (x) => Math.cos(x),
  tan: (x) => Math.tan(x),
};

function tokenize(input: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;

  while (i < input.length) {
    const ch = input[i];

    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }

    // Number (including decimals & scientific notation like 1.5e6)
    if (/[0-9]/.test(ch) || (ch === '.' && i + 1 < input.length && /[0-9]/.test(input[i + 1]))) {
      let numStr = '';
      let hasDot = false;
      while (i < input.length && (/[0-9]/.test(input[i]) || input[i] === '.' || input[i] === '_')) {
        if (input[i] === '_') {
          i += 1;
          continue;
        }
        if (input[i] === '.') {
          if (hasDot) throw new Error(`Invalid number syntax near "${numStr}."`);
          hasDot = true;
        }
        numStr += input[i];
        i += 1;
      }
      if (i < input.length && (input[i] === 'e' || input[i] === 'E')) {
        let expStr = input[i];
        i += 1;
        if (i < input.length && (input[i] === '+' || input[i] === '-')) {
          expStr += input[i];
          i += 1;
        }
        let expDigits = '';
        while (i < input.length && /[0-9]/.test(input[i])) {
          expDigits += input[i];
          i += 1;
        }
        if (!expDigits) {
          throw new Error(`Invalid scientific notation exponent near "${numStr}${expStr}"`);
        }
        numStr += expStr + expDigits;
      }
      tokens.push({ type: 'NUMBER', value: numStr });
      continue;
    }

    // Identifiers (function names or constants)
    if (/[a-zA-Z]/.test(ch)) {
      let ident = '';
      while (i < input.length && /[a-zA-Z0-9]/.test(input[i])) {
        ident += input[i];
        i += 1;
      }
      tokens.push({ type: 'IDENT', value: ident.toLowerCase() });
      continue;
    }

    if (ch === '(') {
      tokens.push({ type: 'LPAREN', value: ch });
      i += 1;
      continue;
    }
    if (ch === ')') {
      tokens.push({ type: 'RPAREN', value: ch });
      i += 1;
      continue;
    }
    if (ch === ',') {
      tokens.push({ type: 'COMMA', value: ch });
      i += 1;
      continue;
    }
    if ('+-*/%^'.includes(ch)) {
      // Support ** as ^
      if (ch === '*' && input[i + 1] === '*') {
        tokens.push({ type: 'OP', value: '^' });
        i += 2;
        continue;
      }
      tokens.push({ type: 'OP', value: ch });
      i += 1;
      continue;
    }

    throw new Error(`Unsupported character "${ch}" in expression`);
  }

  tokens.push({ type: 'EOF', value: '' });
  return tokens;
}

class Parser {
  private pos = 0;

  constructor(private readonly tokens: Token[]) {}

  private peek(): Token {
    return this.tokens[this.pos];
  }

  private consume(): Token {
    const t = this.tokens[this.pos];
    this.pos += 1;
    return t;
  }

  parse(): number {
    const val = this.parseAddSub();
    if (this.peek().type !== 'EOF') {
      throw new Error(`Unexpected token "${this.peek().value}"`);
    }
    return val;
  }

  private parseAddSub(): number {
    let left = this.parseMulDiv();
    while (this.peek().type === 'OP' && (this.peek().value === '+' || this.peek().value === '-')) {
      const op = this.consume().value;
      const right = this.parseMulDiv();
      left = op === '+' ? left + right : left - right;
    }
    return left;
  }

  private parseMulDiv(): number {
    let left = this.parseUnary();
    while (this.peek().type === 'OP' && (this.peek().value === '*' || this.peek().value === '/' || this.peek().value === '%')) {
      const op = this.consume().value;
      const right = this.parseUnary();
      if (op === '*') {
        left *= right;
      } else if (op === '/') {
        if (right === 0) throw new Error('Division by zero');
        left /= right;
      } else {
        if (right === 0) throw new Error('Modulo by zero');
        left %= right;
      }
    }
    return left;
  }

  private parseUnary(): number {
    if (this.peek().type === 'OP' && (this.peek().value === '+' || this.peek().value === '-')) {
      const op = this.consume().value;
      const val = this.parseUnary();
      return op === '-' ? -val : val;
    }
    return this.parsePower();
  }

  private parsePower(): number {
    const base = this.parsePostfix();
    if (this.peek().type === 'OP' && this.peek().value === '^') {
      this.consume();
      const exponent = this.parseUnary();
      return Math.pow(base, exponent);
    }
    return base;
  }

  private parsePostfix(): number {
    let val = this.parsePrimary();
    // Allow percentage suffix like `15%` when not followed by a number/ident/lparen
    while (
      this.peek().type === 'OP' &&
      this.peek().value === '%' &&
      this.tokens[this.pos + 1] &&
      !['NUMBER', 'IDENT', 'LPAREN'].includes(this.tokens[this.pos + 1].type)
    ) {
      this.consume();
      val = val / 100;
    }
    return val;
  }

  private parsePrimary(): number {
    const token = this.peek();

    if (token.type === 'NUMBER') {
      this.consume();
      const num = Number(token.value);
      if (Number.isNaN(num)) throw new Error(`Invalid number "${token.value}"`);
      return num;
    }

    if (token.type === 'IDENT') {
      this.consume();
      if (this.peek().type === 'LPAREN') {
        const fn = FUNCTIONS[token.value];
        if (!fn) {
          throw new Error(`Unknown function "${token.value}"`);
        }
        this.consume(); // '('
        const args: number[] = [];
        if (this.peek().type !== 'RPAREN') {
          args.push(this.parseAddSub());
          while (this.peek().type === 'COMMA') {
            this.consume();
            args.push(this.parseAddSub());
          }
        }
        if (this.peek().type !== 'RPAREN') {
          throw new Error(`Expected closing ")" after arguments to ${token.value}()`);
        }
        this.consume(); // ')'
        return fn(...args);
      }

      if (token.value in CONSTANTS) {
        return CONSTANTS[token.value];
      }
      throw new Error(`Unknown identifier "${token.value}"`);
    }

    if (token.type === 'LPAREN') {
      this.consume();
      const val = this.parseAddSub();
      if (this.peek().type !== 'RPAREN') {
        throw new Error('Missing closing parenthesis ")"');
      }
      this.consume();
      return val;
    }

    throw new Error(`Unexpected token "${token.value || 'end of expression'}"`);
  }
}

export interface CalculatorResult {
  expression: string;
  result: number;
  formatted: string;
}

export function evaluateExpression(expression: string): CalculatorResult {
  if (typeof expression !== 'string' || !expression.trim()) {
    throw new Error('Expression must be a non-empty string');
  }
  // Remove thousands-separator commas (e.g. 1,250,000) while preserving function argument commas
  let cleaned = expression.trim();
  while (/(\d),(\d{3})(?!\d)/.test(cleaned)) {
    cleaned = cleaned.replace(/(\d),(\d{3})(?!\d)/g, '$1$2');
  }
  if (cleaned.length > MAX_EXPRESSION_LENGTH) {
    throw new Error(`Expression exceeds maximum length of ${MAX_EXPRESSION_LENGTH} characters`);
  }

  const tokens = tokenize(cleaned);
  const parser = new Parser(tokens);
  const result = parser.parse();

  if (!Number.isFinite(result)) {
    throw new Error('Expression evaluated to a non-finite number (Infinity or NaN)');
  }

  // Round minor floating point drift like 0.1 + 0.2 = 0.30000000000000004
  const normalized = Math.abs(result) < 1e15 ? Number(result.toPrecision(12)) : result;
  const formatted = Number.isInteger(normalized)
    ? normalized.toLocaleString('en-US')
    : normalized.toLocaleString('en-US', { maximumFractionDigits: 8 });

  return {
    expression: expression.trim(),
    result: normalized,
    formatted,
  };
}
