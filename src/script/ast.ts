export type TypeName = "void" | "int" | "float" | "string" | "bool" | "object" | "ref" | "aref";

export type Expr =
  | { t: "int"; value: number }
  | { t: "float"; value: number }
  | { t: "string"; value: string }
  | { t: "name"; name: string; line: number }
  | { t: "index"; target: Expr; index: Expr }
  | { t: "attr"; target: Expr; name: string }
  | { t: "attrDyn"; target: Expr; name: Expr }
  | { t: "call"; name: string; args: Expr[]; line: number }
  | { t: "unary"; op: string; expr: Expr }
  | { t: "binary"; op: string; left: Expr; right: Expr }
  | { t: "assign"; op: string; target: Expr; value: Expr }
  | { t: "update"; op: string; target: Expr };

export interface VarDecl {
  type: TypeName;
  name: string;
  size: Expr | null;
  init: Expr | null;
  line: number;
}

export type Stmt =
  | { t: "block"; body: Stmt[] }
  | { t: "expr"; expr: Expr }
  | { t: "var"; decls: VarDecl[] }
  | { t: "if"; test: Expr; then: Stmt; otherwise: Stmt | null }
  | { t: "while"; test: Expr; body: Stmt }
  | { t: "for"; initVars: VarDecl[]; init: Expr[]; test: Expr | null; step: Expr[]; body: Stmt }
  | { t: "switch"; subject: Expr; cases: { value: Expr | null; body: Stmt[] }[] }
  | { t: "break" }
  | { t: "continue" }
  | { t: "return"; value: Expr | null }
  | { t: "goto"; label: string }
  | { t: "label"; name: string };

export interface Param {
  type: TypeName;
  name: string;
  byRef: boolean;
}

export interface FunctionDecl {
  returnType: TypeName;
  name: string;
  params: Param[];
  /** Null for a forward or native declaration. */
  body: Stmt[] | null;
  file: string;
  line: number;
}

export interface ScriptFile {
  file: string;
  includes: string[];
  defines: { name: string; value: Expr }[];
  eventHandlers: { event: string; handler: string }[];
  globals: VarDecl[];
  functions: FunctionDecl[];
  warnings: string[];
}
