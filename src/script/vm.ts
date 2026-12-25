import type { Expr, FunctionDecl, ScriptFile, Stmt, VarDecl } from "./ast";
import { parseScript } from "./parser";

/**
 * A tree-walking interpreter for Storm script. Attributes are strings on a tree, as in the engine.
 * A call to something not yet ported returns an empty value and is recorded in `missing`, so a dialog
 * keeps running when a quest side effect has no engine behind it.
 */

export class Obj {
  value = "";
  /** The attribute's name under its parent, with the case it was first written in. */
  name = "";
  readonly children = new Map<string, Obj>();
  readonly names = new Map<string, string>();

  child(name: string): Obj {
    const key = name.toLowerCase();
    let c = this.children.get(key);
    if (!c) {
      c = new Obj();
      c.name = name;
      this.children.set(key, c);
      this.names.set(key, name);
    }
    return c;
  }

  path(path: string, create = true): Obj | null {
    let node: Obj = this;
    for (const part of path.split(".")) {
      if (!part) continue;
      if (create) node = node.child(part);
      else {
        const next = node.children.get(part.toLowerCase());
        if (!next) return null;
        node = next;
      }
    }
    return node;
  }

  set(path: string, value: string | number): this {
    this.path(path)!.value = String(value);
    return this;
  }

  get(path: string): string {
    return this.path(path, false)?.value ?? "";
  }

  has(path: string): boolean {
    return this.path(path, false) !== null;
  }

  clear(): void {
    this.children.clear();
    this.names.clear();
    this.value = "";
  }

  /** CopyAttributes: what was there goes first, which is how SetQuestHeader puts the newest quest on top. */
  copyFrom(other: Obj): void {
    if (other === this) return;
    const source = [...other.children];
    const names = other.names;
    this.value = other.value;
    this.children.clear();
    this.names.clear();
    for (const [key, c] of source) this.child(names.get(key) ?? key).copyFrom(c);
  }
}

export type Value = number | string | Obj | Value[];
export type Native = (vm: Vm, args: Value[]) => Value | void;

const BREAK = 1;
const CONTINUE = 2;
const RETURN = 3;
const GOTO = 4;
const MAX_STEPS = 2_000_000;
const MAX_DEPTH = 64;

export class ScriptError extends Error {}

export const toNumber = (v: Value): number => {
  if (typeof v === "number") return v;
  if (v instanceof Obj) return toNumber(v.value);
  if (typeof v === "string") {
    const n = parseFloat(v);
    return Number.isNaN(n) ? 0 : n;
  }
  return 0;
};

export const toText = (v: Value): string => {
  if (v instanceof Obj) return v.value;
  if (typeof v === "number") return Number.isInteger(v) ? String(v) : v.toFixed(6);
  if (typeof v === "string") return v;
  return "";
};

const truthy = (v: Value): boolean => {
  if (typeof v === "number") return v !== 0;
  if (Array.isArray(v)) return v.length > 0;
  const s = toText(v);
  return s !== "" && s !== "0";
};

function declaredDefault(d: VarDecl, vm: Vm): Value {
  if (d.size) {
    const n = Math.max(0, toNumber(vm.evaluate(d.size)));
    return Array.from({ length: n }, () => scalarDefault(d.type));
  }
  return scalarDefault(d.type);
}

function scalarDefault(type: string): Value {
  switch (type) {
    case "object":
    case "ref":
    case "aref":
      return new Obj();
    case "string":
      return "";
    default:
      return 0;
  }
}

export class Vm {
  readonly functions = new Map<string, FunctionDecl>();
  readonly natives = new Map<string, Native>();
  readonly globals = new Map<string, Value>();
  readonly defines = new Map<string, Value>();
  /** Script functions and engine calls that were reached but do not exist here yet. */
  readonly missing = new Map<string, number>();
  private frames: Map<string, Value>[] = [];
  private returned: Value = 0;
  private gotoLabel = "";
  /** Which arguments of the call being made were written &name. */
  private refArgs: (string | null)[] | null = null;
  /** The call's plain-name arguments: a ref variable handed on to another ref parameter. */
  private plainArgs: (string | null)[] | null = null;
  private steps = 0;
  private depth = 0;

  native(name: string, fn: Native): void {
    this.natives.set(name.toLowerCase(), fn);
  }

  /** Adds a parsed script. Later functions replace earlier ones, as LoadSegment does. */
  add(script: ScriptFile): void {
    for (const d of script.defines) this.defines.set(d.name.toLowerCase(), this.evaluate(d.value));
    for (const f of script.functions) {
      if (f.body) this.functions.set(f.name.toLowerCase(), f);
    }
    for (const g of script.globals) this.declare(g, this.globals);
    for (const h of script.eventHandlers) {
      if (!this.eventHandlers.some((o) => o.event === h.event && o.handler === h.handler)) this.eventHandlers.push(h);
    }
  }

  /** Every `#event_handler` loaded. They last as long as the scripts do. */
  readonly eventHandlers: { event: string; handler: string }[] = [];

  load(source: string, name: string): ScriptFile {
    const script = parseScript(source, name);
    this.add(script);
    return script;
  }

  private declare(d: VarDecl, scope: Map<string, Value>): void {
    const key = d.name.toLowerCase();
    if (d.init) {
      const v = this.evaluate(d.init);
      if (d.size && Array.isArray(v)) {
        const n = Math.max(v.length, toNumber(this.evaluate(d.size)));
        while (v.length < n) v.push(scalarDefault(d.type));
      }
      scope.set(key, v instanceof Obj && d.type !== "object" && d.type !== "ref" && d.type !== "aref" ? v.value : v);
    } else {
      scope.set(key, declaredDefault(d, this));
    }
  }

  call(name: string, args: Value[] = []): Value {
    const key = name.toLowerCase();
    const native = this.natives.get(key);
    if (native) return native(this, args) ?? 0;
    const fn = this.functions.get(key);
    if (!fn?.body) {
      // `call func(a)`: the scripts call by a name held in a string, as LAi does for every character type.
      const slot = this.lookup(key);
      const held = slot?.scope.get(slot.key);
      if (typeof held === "string" && held) return this.call(held, args);
      this.missing.set(name, (this.missing.get(name) ?? 0) + 1);
      return "";
    }
    return this.invoke(fn, args);
  }

  private invoke(fn: FunctionDecl, args: Value[]): Value {
    if (this.depth >= MAX_DEPTH) throw new ScriptError(`script recursion too deep in ${fn.name}`);
    const refs = this.refArgs;
    const plain = this.plainArgs;
    this.refArgs = null;
    this.plainArgs = null;
    const frame = new Map<string, Value>();
    fn.params.forEach((p, i) => {
      const v = args[i] ?? scalarDefault(p.type);
      const keepsObject = p.type === "ref" || p.type === "aref" || p.type === "object";
      frame.set(p.name.toLowerCase(), v instanceof Obj && !keepsObject ? (p.type === "string" ? v.value : toNumber(v)) : v);
    });
    this.frames.push(frame);
    this.depth++;
    this.returned = 0;
    try {
      this.run(fn.body!);
      return this.returned;
    } finally {
      this.frames.pop();
      this.depth--;
      // A ref parameter pointed somewhere else rebinds the caller's variable: f(&x) where f does r = y.
      fn.params.forEach((p, i) => {
        if (p.type !== "ref" && p.type !== "aref") return;
        const name = refs?.[i] ?? plain?.[i];
        if (!name) return;
        const v = frame.get(p.name.toLowerCase());
        if (v === undefined || v === args[i]) return;
        const slot = this.lookup(name);
        if (!slot) return;
        // A string or number behind the reference is written back. Only f(&x) rebinds an object.
        if (!(v instanceof Obj) && !(slot.scope.get(slot.key) instanceof Obj)) slot.scope.set(slot.key, v);
        else if (refs?.[i] && v instanceof Obj && slot.scope.get(slot.key) === args[i]) slot.scope.set(slot.key, v);
      });
    }
  }

  /** For a native: writes through its argument i, passed as &name, as SendMessage's "e" arguments do. */
  writeRef(i: number, value: Value): void {
    const name = this.refArgs?.[i];
    const slot = name ? this.lookup(name) : null;
    if (slot) slot.scope.set(slot.key, value);
  }

  /** Runs a named function from the top, resetting the runaway-loop guard. */
  entry(name: string, args: Value[] = []): Value {
    this.steps = 0;
    return this.call(name, args);
  }

  private run(body: Stmt[]): number {
    for (let i = 0; i < body.length; i++) {
      const signal = this.exec(body[i]);
      if (signal === GOTO) {
        const at = body.findIndex((s) => s.t === "label" && s.name === this.gotoLabel);
        if (at < 0) return GOTO;
        i = at;
        continue;
      }
      if (signal) return signal;
    }
    return 0;
  }

  private exec(s: Stmt): number {
    if (++this.steps > MAX_STEPS) throw new ScriptError("script ran too long");
    switch (s.t) {
      case "block":
        return this.run(s.body);
      case "expr":
        this.evaluate(s.expr);
        return 0;
      case "var":
        for (const d of s.decls) this.declare(d, this.frame());
        return 0;
      case "if":
        if (truthy(this.evaluate(s.test))) return this.exec(s.then);
        return s.otherwise ? this.exec(s.otherwise) : 0;
      case "while":
        while (truthy(this.evaluate(s.test))) {
          const signal = this.exec(s.body);
          if (signal === BREAK) break;
          if (signal === RETURN || signal === GOTO) return signal;
        }
        return 0;
      case "for":
        for (const d of s.initVars) this.declare(d, this.frame());
        for (const e of s.init) this.evaluate(e);
        while (!s.test || truthy(this.evaluate(s.test))) {
          const signal = this.exec(s.body);
          if (signal === BREAK) break;
          if (signal === RETURN || signal === GOTO) return signal;
          for (const e of s.step) this.evaluate(e);
        }
        return 0;
      case "switch": {
        const subject = this.evaluate(s.subject);
        let start = s.cases.findIndex((c) => c.value && this.same(subject, this.evaluate(c.value)));
        if (start < 0) start = s.cases.findIndex((c) => !c.value);
        if (start < 0) return 0;
        for (let i = start; i < s.cases.length; i++) {
          const signal = this.run(s.cases[i].body);
          if (signal === BREAK) return 0;
          if (signal) return signal;
        }
        return 0;
      }
      case "break":
        return BREAK;
      case "continue":
        return CONTINUE;
      case "return":
        this.returned = s.value ? this.detach(this.evaluate(s.value)) : 0;
        return RETURN;
      case "goto":
        this.gotoLabel = s.label;
        return GOTO;
      case "label":
        return 0;
    }
  }

  /** A returned attribute keeps its object, since scripts return refs. */
  private detach(v: Value): Value {
    return v;
  }

  private frame(): Map<string, Value> {
    return this.frames[this.frames.length - 1] ?? this.globals;
  }

  private lookup(name: string): { scope: Map<string, Value>; key: string } | null {
    const key = name.toLowerCase();
    const frame = this.frames[this.frames.length - 1];
    if (frame?.has(key)) return { scope: frame, key };
    if (this.globals.has(key)) return { scope: this.globals, key };
    return null;
  }

  private same(a: Value, b: Value): boolean {
    if (typeof a === "number" || typeof b === "number") return toNumber(a) === toNumber(b);
    // DATA::CompareAndSetResult compares strings with storm::iEquals: the scripts rely on it, as in a
    // link to "exit" meeting a case "Exit".
    return toText(a).toLowerCase() === toText(b).toLowerCase();
  }

  /** The object a chained expression lands on, creating attributes as it goes. */
  private object(e: Expr): Value {
    return this.evaluate(e);
  }

  private attrName(e: Expr & { t: "attrDyn" }): string {
    return toText(this.evaluate(e.name));
  }

  private assign(target: Expr, value: Value): void {
    switch (target.t) {
      case "name": {
        const slot = this.lookup(target.name);
        const v = value;
        if (slot) {
          const old = slot.scope.get(slot.key);
          // Writing a plain value into an attribute reference writes the attribute.
          if (old instanceof Obj && !(v instanceof Obj) && !Array.isArray(v)) old.value = toText(v);
          else if (typeof old === "string") slot.scope.set(slot.key, toText(v));
          else if (typeof old === "number") slot.scope.set(slot.key, toNumber(v));
          else slot.scope.set(slot.key, v);
        } else {
          this.frame().set(target.name.toLowerCase(), v);
        }
        return;
      }
      case "attr":
      case "attrDyn": {
        const base = this.object(target.target);
        if (!(base instanceof Obj)) return;
        if (target.t === "attr") base.child(target.name).value = toText(value);
        // A computed name can be a path: GameInterface.("itemslist.ImagesGroup").
        else base.path(this.attrName(target))!.value = toText(value);
        return;
      }
      case "index": {
        const base = this.evaluate(target.target);
        if (Array.isArray(base)) base[toNumber(this.evaluate(target.index))] = value;
        return;
      }
      default:
        return;
    }
  }

  evaluate(e: Expr): Value {
    switch (e.t) {
      case "int":
      case "float":
      case "string":
        return e.value;
      case "name": {
        const slot = this.lookup(e.name);
        if (slot) return slot.scope.get(slot.key)!;
        const define = this.defines.get(e.name.toLowerCase());
        if (define !== undefined) return define;
        if (e.name === "true") return 1;
        if (e.name === "false") return 0;
        return "";
      }
      case "index": {
        const base = this.evaluate(e.target);
        const i = toNumber(this.evaluate(e.index));
        if (Array.isArray(base)) return base[i] ?? "";
        return "";
      }
      case "attr":
      case "attrDyn": {
        const base = this.object(e.target);
        if (!(base instanceof Obj)) return "";
        return e.t === "attr" ? base.child(e.name) : base.path(this.attrName(e))!;
      }
      case "call": {
        if (e.name === "$array") return e.args.map((a) => this.evaluate(a));
        const lower = e.name.toLowerCase();
        if (lower === "makeref" || lower === "makearef") {
          const v = this.evaluate(e.args[1]);
          const target = e.args[0];
          if (target.t === "name") {
            const slot = this.lookup(target.name);
            (slot?.scope ?? this.frame()).set(slot?.key ?? target.name.toLowerCase(), v);
          }
          return v;
        }
        const args = e.args.map((a) => this.evaluate(a));
        this.refArgs = e.args.map((a) => (a.t === "unary" && a.op === "&" && a.expr.t === "name" ? a.expr.name : null));
        this.plainArgs = e.args.map((a) => (a.t === "name" ? a.name : null));
        const result = this.call(e.name, args);
        this.refArgs = null;
        this.plainArgs = null;
        return result;
      }
      case "unary": {
        const v = this.evaluate(e.expr);
        if (e.op === "-") return typeof v === "string" && !/^\s*[-+]?[.\d]/.test(v) ? v : -toNumber(v); // -name + " smash you!" is Bucho's line
        if (e.op === "!") return truthy(v) ? 0 : 1;
        return v; // unary + and &
      }
      case "binary":
        return this.binary(e);
      case "assign": {
        let value = this.evaluate(e.value);
        if (e.op !== "=") {
          const left = this.evaluate(e.target);
          const r = toNumber(value);
          const l = toNumber(left);
          value =
            e.op === "+="
              ? typeof left === "string" || (left instanceof Obj && Number.isNaN(Number(left.value)))
                ? toText(left) + toText(value)
                : l + r
              : e.op === "-="
                ? l - r
                : e.op === "*="
                  ? l * r
                  : l / r;
        }
        this.assign(e.target, value);
        return value;
      }
      case "update": {
        const v = toNumber(this.evaluate(e.target)) + (e.op === "++" ? 1 : -1);
        this.assign(e.target, v);
        return v;
      }
    }
  }

  private binary(e: Expr & { t: "binary" }): Value {
    if (e.op === "&&" || e.op === "||") {
      const left = truthy(this.evaluate(e.left));
      if (left === (e.op === "||")) return left ? 1 : 0;
      const right = this.evaluate(e.right);
      // ENGINE.exe (0x422444) makes only the left side a yes or no. Text on the right does not go with it, and the
      // answer is no: `Lucas == "ransom" || "sign"` in Joaquin Da Saldanha's dialog is no more than its first half.
      if (e.right.t === "string" || e.right.t === "attr" || e.right.t === "attrDyn") return 0;
      return truthy(right) ? 1 : 0;
    }
    const a = this.evaluate(e.left);
    const b = this.evaluate(e.right);
    switch (e.op) {
      case "+":
        if (typeof a === "string" || typeof b === "string" || a instanceof Obj || b instanceof Obj) {
          if (typeof a === "number" && b instanceof Obj && !Number.isNaN(Number(b.value)) && b.value !== "") return a + toNumber(b);
          if (typeof b === "number" && a instanceof Obj && !Number.isNaN(Number(a.value)) && a.value !== "") return toNumber(a) + b;
          return toText(a) + toText(b);
        }
        return toNumber(a) + toNumber(b);
      case "-":
        return toNumber(a) - toNumber(b);
      case "*":
        return toNumber(a) * toNumber(b);
      case "/": {
        const r = toNumber(b);
        if (r === 0) return 0;
        const q = toNumber(a) / r;
        const integers = e.left.t !== "float" && e.right.t !== "float" && Number.isInteger(toNumber(a)) && Number.isInteger(r);
        return integers ? Math.trunc(q) : q;
      }
      case "%":
        return toNumber(a) % (toNumber(b) || 1);
      case "^":
        return toNumber(a) ** toNumber(b);
      case "==":
        return this.same(a, b) ? 1 : 0;
      case "!=":
        return this.same(a, b) ? 0 : 1;
      case "<":
        return toNumber(a) < toNumber(b) ? 1 : 0;
      case ">":
        return toNumber(a) > toNumber(b) ? 1 : 0;
      case "<=":
        return toNumber(a) <= toNumber(b) ? 1 : 0;
      case ">=":
        return toNumber(a) >= toNumber(b) ? 1 : 0;
    }
    return 0;
  }
}
