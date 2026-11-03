import type { Expr, FunctionDecl, Param, ScriptFile, Stmt, TypeName, VarDecl } from "./ast";
import { ScriptSyntaxError, tokenize, type Token } from "./lexer";

const TYPES = new Set(["void", "int", "float", "string", "bool", "object", "ref", "aref"]);

/** Precedence climbing table, loosest first. */
const BINARY: string[][] = [
  ["||"],
  ["&&"],
  ["==", "!="],
  ["<", ">", "<=", ">="],
  ["+", "-"],
  ["*", "/", "%"],
  ["^"],
];

const ASSIGN = new Set(["=", "+=", "-=", "*=", "/="]);

export function parseScript(src: string, file: string): ScriptFile {
  return new Parser(tokenize(src, file), file).parseFile();
}

class Parser {
  private p = 0;
  private readonly out: ScriptFile;

  constructor(private readonly tokens: Token[], private readonly file: string) {
    this.out = { file, includes: [], defines: [], eventHandlers: [], globals: [], functions: [], warnings: [] };
  }

  private get tok(): Token {
    return this.tokens[this.p];
  }

  private peek(offset = 1): Token {
    return this.tokens[Math.min(this.p + offset, this.tokens.length - 1)];
  }

  private fail(message: string): never {
    throw new ScriptSyntaxError(`${message}, found '${this.tok.text}'`, this.file, this.tok.line);
  }

  private isPunct(text: string): boolean {
    return this.tok.kind === "punct" && this.tok.text === text;
  }

  private accept(text: string): boolean {
    if (this.isPunct(text)) {
      this.p++;
      return true;
    }
    return false;
  }

  private expect(text: string): void {
    if (!this.accept(text)) this.fail(`expected '${text}'`);
  }

  private isKeyword(text: string): boolean {
    return this.tok.kind === "ident" && this.tok.text === text;
  }

  private ident(): string {
    if (this.tok.kind !== "ident") this.fail("expected a name");
    return this.tokens[this.p++].text;
  }

  private isType(): boolean {
    return this.tok.kind === "ident" && TYPES.has(this.tok.text);
  }

  parseFile(): ScriptFile {
    while (this.tok.kind !== "eof") {
      if (this.tok.kind === "directive") this.directive();
      else if (this.accept(";")) continue;
      else this.topLevel();
    }
    return this.out;
  }

  private directive(): void {
    const name = this.tokens[this.p++].text;
    switch (name) {
      case "include":
      case "libriary":
      case "library":
        if (this.tok.kind !== "string") this.fail("expected a file name");
        if (name === "include") this.out.includes.push(this.tok.text);
        this.p++;
        break;
      case "define": {
        const defined = this.ident();
        // A bare #define is an include guard. Values always sit on the same line as the name.
        const sameLine = this.tok.line === this.tokens[this.p - 1].line && this.tok.kind !== "eof";
        this.out.defines.push({ name: defined, value: sameLine ? this.unary() : { t: "int", value: 1 } });
        break;
      }
      case "event_handler": {
        this.expect("(");
        const event = this.tokens[this.p++].text;
        this.expect(",");
        const handler = this.tokens[this.p++].text;
        this.expect(")");
        this.accept(";");
        this.out.eventHandlers.push({ event, handler });
        break;
      }
      case "ifndef":
        this.p++; // include guards only; every file is included once by name
        break;
      case "endif":
        break;
      default:
        this.fail(`unknown directive #${name}`);
    }
  }

  private topLevel(): void {
    if (this.isKeyword("extern") || this.isKeyword("native")) this.p++;
    if (!this.isType()) this.fail("expected a declaration");
    const line = this.tok.line;
    const type = this.tokens[this.p++].text as TypeName;
    const isFunction = this.peek().kind === "punct" && this.peek().text === "(";
    if (isFunction) {
      const name = this.ident();
      this.out.functions.push(this.functionRest(type, name, line));
    } else {
      this.out.globals.push(...this.declarators(type));
      this.expect(";");
    }
  }

  private functionRest(returnType: TypeName, name: string, line: number): FunctionDecl {
    this.expect("(");
    const params: Param[] = [];
    while (!this.isPunct(")")) {
      if (!this.isType()) this.fail("expected a parameter type");
      const type = this.tokens[this.p++].text as TypeName;
      const byRef = this.accept("&");
      const paramName = this.tok.kind === "ident" ? this.ident() : "";
      if (this.accept("[")) this.expect("]");
      params.push({ type, name: paramName, byRef });
      if (!this.accept(",")) break;
    }
    this.expect(")");
    if (this.accept(";")) return { returnType, name, params, body: null, file: this.file, line };
    this.expect("{");
    const body = this.statementsUntilBrace();
    return { returnType, name, params, body, file: this.file, line };
  }

  private statementsUntilBrace(): Stmt[] {
    const body: Stmt[] = [];
    while (!this.accept("}")) {
      if (this.tok.kind === "eof") this.fail("unexpected end of file, expected '}'");
      body.push(this.statement());
    }
    return body;
  }

  private declarators(type: TypeName): VarDecl[] {
    const decls: VarDecl[] = [];
    do {
      const line = this.tok.line;
      const name = this.ident();
      let size: Expr | null = null;
      let init: Expr | null = null;
      if (this.accept("[")) {
        size = this.isPunct("]") ? { t: "int", value: 0 } : this.expression();
        this.expect("]");
      }
      if (this.accept("=")) init = this.isPunct("{") ? this.initializerList() : this.assignment();
      decls.push({ type, name, size, init, line });
    } while (this.accept(","));
    return decls;
  }

  /** Array initialisers become a call node so the AST stays a single expression type. */
  private initializerList(): Expr {
    const line = this.tok.line;
    this.expect("{");
    const args: Expr[] = [];
    while (!this.accept("}")) {
      args.push(this.isPunct("{") ? this.initializerList() : this.assignment());
      if (!this.accept(",")) {
        this.expect("}");
        break;
      }
    }
    return { t: "call", name: "$array", args, line };
  }

  private statement(): Stmt {
    if (this.accept("{")) return { t: "block", body: this.statementsUntilBrace() };
    if (this.accept(";")) return { t: "block", body: [] };
    if (this.tok.kind === "directive") this.fail("directive inside a function");

    if (this.tok.kind === "ident") {
      switch (this.tok.text) {
        case "if": {
          this.p++;
          this.expect("(");
          const test = this.expression();
          this.expect(")");
          while (this.accept(")")) this.out.warnings.push(`line ${this.tok.line}: extra ')' after if`);
          const then = this.statement();
          let otherwise: Stmt | null = null;
          if (this.isKeyword("else")) {
            this.p++;
            otherwise = this.statement();
          }
          return { t: "if", test, then, otherwise };
        }
        case "while": {
          this.p++;
          this.expect("(");
          const test = this.expression();
          this.expect(")");
          return { t: "while", test, body: this.statement() };
        }
        case "for": {
          this.p++;
          this.expect("(");
          let initVars: VarDecl[] = [];
          let init: Expr[] = [];
          if (this.isType()) initVars = this.declarators(this.tokens[this.p++].text as TypeName);
          else init = this.expressionList(";");
          this.expect(";");
          const test = this.isPunct(";") ? null : this.expression();
          this.expect(";");
          const step = this.expressionList(")");
          this.expect(")");
          return { t: "for", initVars, init, test, step, body: this.statement() };
        }
        case "switch":
          return this.switchStatement();
        case "break":
          this.p++;
          this.endStatement();
          return { t: "break" };
        case "continue":
          this.p++;
          this.endStatement();
          return { t: "continue" };
        case "return": {
          this.p++;
          let value: Expr | null = null;
          if (!this.isPunct(";") && !this.isPunct("}")) value = this.expression();
          this.endStatement();
          return { t: "return", value };
        }
        case "goto": {
          this.p++;
          const label = this.ident();
          this.expect(";");
          return { t: "goto", label };
        }
      }
      if (this.isType()) {
        const type = this.tokens[this.p++].text as TypeName;
        const decls = this.declarators(type);
        this.endStatement();
        return { t: "var", decls };
      }
      if (this.peek().kind === "punct" && this.peek().text === ":") {
        const name = this.ident();
        this.expect(":");
        return { t: "label", name };
      }
    }
    const expr = this.expression();
    this.endStatement();
    return { t: "expr", expr };
  }

  /**
   * The original compiler is forgiving and shipped dialogs rely on it: semicolons go missing, and
   * statements end in stray ")" or ",". Each case is kept as a warning rather than dropped silently.
   */
  private endStatement(): void {
    if (this.accept(";")) return;
    if (this.isPunct(")") || this.isPunct(",") || this.isPunct(":")) {
      this.out.warnings.push(`line ${this.tok.line}: stray '${this.tok.text}'`);
      while (this.isPunct(")") || this.isPunct(",") || this.isPunct(":")) this.p++;
      this.accept(";");
      return;
    }
    this.out.warnings.push(`line ${this.tok.line}: missing ';'`);
  }

  private switchStatement(): Stmt {
    this.p++;
    this.expect("(");
    const subject = this.expression();
    this.expect(")");
    this.expect("{");
    const cases: { value: Expr | null; body: Stmt[] }[] = [];
    while (!this.accept("}")) {
      let value: Expr | null;
      if (this.isKeyword("case")) {
        this.p++;
        value = this.expression();
      } else if (this.isKeyword("default")) {
        this.p++;
        value = null;
      } else {
        this.fail("expected case");
      }
      this.expect(":");
      const body: Stmt[] = [];
      while (!this.isKeyword("case") && !this.isKeyword("default") && !this.isPunct("}")) {
        if (this.tok.kind === "eof") this.fail("unexpected end of file in switch");
        body.push(this.statement());
      }
      cases.push({ value, body });
    }
    return { t: "switch", subject, cases };
  }

  private expressionList(end: string): Expr[] {
    const list: Expr[] = [];
    while (!this.isPunct(end)) {
      list.push(this.expression());
      if (!this.accept(",")) break;
    }
    return list;
  }

  private expression(): Expr {
    return this.assignment();
  }

  private assignment(): Expr {
    const left = this.binary(0);
    if (this.tok.kind === "punct" && ASSIGN.has(this.tok.text)) {
      const op = this.tokens[this.p++].text;
      return { t: "assign", op, target: left, value: this.assignment() };
    }
    return left;
  }

  private binary(level: number): Expr {
    if (level === BINARY.length) return this.unary();
    let left = this.binary(level + 1);
    while (this.tok.kind === "punct" && BINARY[level].includes(this.tok.text)) {
      const op = this.tokens[this.p++].text;
      left = { t: "binary", op, left, right: this.binary(level + 1) };
    }
    return left;
  }

  private unary(): Expr {
    if (this.tok.kind === "punct" && ["-", "+", "!", "&"].includes(this.tok.text)) {
      const op = this.tokens[this.p++].text;
      return { t: "unary", op, expr: this.unary() };
    }
    return this.postfix();
  }

  private postfix(): Expr {
    let e = this.primary();
    for (;;) {
      if (this.accept("[")) {
        const index = this.expression();
        if (!this.accept("]")) this.out.warnings.push(`line ${this.tok.line}: missing ']'`); // quests_reaction.c
        e = { t: "index", target: e, index };
      } else if (this.isPunct(".")) {
        this.p++;
        if (this.accept("(")) {
          const name = this.expression();
          this.expect(")");
          e = { t: "attrDyn", target: e, name };
        } else if (this.tok.kind === "ident" || this.tok.kind === "int" || this.tok.kind === "float") {
          e = { t: "attr", target: e, name: this.tokens[this.p++].text };
        } else {
          this.fail("expected an attribute name");
        }
      } else if (this.isPunct("++") || this.isPunct("--")) {
        e = { t: "update", op: this.tokens[this.p++].text, target: e };
      } else {
        return e;
      }
    }
  }

  private primary(): Expr {
    const tok = this.tok;
    switch (tok.kind) {
      case "int":
        this.p++;
        return { t: "int", value: Number(tok.text) };
      case "float":
        this.p++;
        return { t: "float", value: Number(tok.text) };
      case "string":
        this.p++;
        return { t: "string", value: tok.text };
      case "ident":
        this.p++;
        if (this.accept("(")) {
          const args: Expr[] = [];
          while (!this.isPunct(")")) {
            args.push(this.expression());
            if (!this.accept(",")) break;
          }
          this.expect(")");
          return { t: "call", name: tok.text, args, line: tok.line };
        }
        return { t: "name", name: tok.text, line: tok.line };
      case "punct":
        if (this.accept("(")) {
          const e = this.expression();
          this.expect(")");
          return e;
        }
    }
    return this.fail("expected an expression");
  }
}
