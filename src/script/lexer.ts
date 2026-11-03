export type TokenKind = "ident" | "int" | "float" | "string" | "punct" | "directive" | "eof";

export interface Token {
  kind: TokenKind;
  text: string;
  line: number;
}

const PUNCT3 = new Set([">>>", "<<<"]);
const PUNCT2 = new Set(["==", "!=", "<=", ">=", "&&", "||", "++", "--", "+=", "-=", "*=", "/="]);

export class ScriptSyntaxError extends Error {
  constructor(message: string, readonly file: string, readonly line: number) {
    super(`${file}:${line}: ${message}`);
  }
}

/**
 * Storm script text. Backslashes in strings are literal, because scripts hold Windows paths such as
 * "locations\town_Oxbay\port". A dot after a name or bracket is attribute access, not a decimal point.
 */
export function tokenize(src: string, file: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  let line = 1;
  const n = src.length;

  const isDigit = (c: string) => c >= "0" && c <= "9";
  const isIdentStart = (c: string) => (c >= "a" && c <= "z") || (c >= "A" && c <= "Z") || c === "_" || c > "\x7f";

  while (i < n) {
    const c = src[i];
    if (c === "\n") {
      line++;
      i++;
    } else if (c === " " || c === "\t" || c === "\r" || c === "\f" || c === "\x1a" || c === "\0") {
      i++;
    } else if (c === "/" && src[i + 1] === "/") {
      while (i < n && src[i] !== "\n") i++;
    } else if (c === "/" && src[i + 1] === "*") {
      i += 2;
      while (i < n && !(src[i] === "*" && src[i + 1] === "/")) {
        if (src[i] === "\n") line++;
        i++;
      }
      i += 2;
    } else if (c === "#") {
      const start = i++;
      while (i < n && isIdentStart(src[i])) i++;
      tokens.push({ kind: "directive", text: src.slice(start + 1, i).toLowerCase(), line });
    } else if (c === '"') {
      const start = ++i;
      const startLine = line;
      while (i < n && src[i] !== '"') {
        if (src[i] === "\n") line++;
        i++;
      }
      if (i >= n) throw new ScriptSyntaxError("unterminated string", file, startLine);
      tokens.push({ kind: "string", text: src.slice(start, i), line: startLine });
      i++;
    } else if (isDigit(c) || (c === "." && isDigit(src[i + 1] ?? "") && !afterValue(tokens))) {
      const start = i;
      if (c === "0" && (src[i + 1] === "x" || src[i + 1] === "X")) {
        i += 2;
        while (i < n && /[0-9a-fA-F]/.test(src[i])) i++;
        tokens.push({ kind: "int", text: String(parseInt(src.slice(start, i), 16)), line });
        continue;
      }
      let isFloat = false;
      while (i < n && isDigit(src[i])) i++;
      if (src[i] === "." && !attributeNumber(tokens)) {
        isFloat = true;
        i++;
        while (i < n && isDigit(src[i])) i++;
      }
      if ((src[i] === "e" || src[i] === "E") && /[-+0-9]/.test(src[i + 1] ?? "")) {
        isFloat = true;
        i += 2;
        while (i < n && isDigit(src[i])) i++;
      }
      const text = src.slice(start, i);
      if (isFloat && src[i] === "." && isDigit(src[i + 1] ?? "")) {
        i++; // quests_reaction.c passes the literal 3.0.0
        while (i < n && isDigit(src[i])) i++;
      }
      if (isFloat && src[i] === "." && !isIdentStart(src[i + 1] ?? " ")) i++; // and 20.0.
      if (src[i] === "f" || src[i] === "F") i++;
      tokens.push({ kind: isFloat ? "float" : "int", text, line });
    } else if (isIdentStart(c)) {
      const start = i;
      while (i < n && (isIdentStart(src[i]) || isDigit(src[i]))) i++;
      tokens.push({ kind: "ident", text: src.slice(start, i), line });
    } else {
      const three = src.slice(i, i + 3);
      const two = src.slice(i, i + 2);
      const text = PUNCT3.has(three) ? three : PUNCT2.has(two) ? two : c;
      if (!"+-*/%^=<>!&|(){}[];:,.~?'".includes(text[0])) {
        throw new ScriptSyntaxError(`unexpected character ${JSON.stringify(c)}`, file, line);
      }
      tokens.push({ kind: "punct", text, line });
      i += text.length;
    }
  }
  tokens.push({ kind: "eof", text: "", line });
  return tokens;
}

function afterValue(tokens: Token[]): boolean {
  const last = tokens[tokens.length - 1];
  return !!last && (last.kind === "ident" || (last.kind === "punct" && (last.text === "]" || last.text === ")")));
}

/** Inside a.1.b the number is an attribute name, so the next dot is not a decimal point. */
function attributeNumber(tokens: Token[]): boolean {
  const last = tokens[tokens.length - 1];
  return !!last && last.kind === "punct" && last.text === ".";
}
