/** Every sentence the Owner's app passes to `t(...)`, read from the code itself. */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";

const ROOT = path.join(__dirname, "../..");

function sources(dir: string): string[] {
  return readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((e) => {
    const at = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === "api" ? [] : sources(at);
    return e.name.endsWith(".tsx") ? [at] : [];
  });
}

export interface Found {
  /** Sentence → the file it is first used in. */
  sentences: Map<string, string>;
  /** `t(something)` where the sentence is not written there; it must be listed by the test. */
  computed: Array<{ file: string; code: string }>;
}

export function appSentences(): Found {
  const sentences = new Map<string, string>();
  const computed: Found["computed"] = [];
  // The sign-in client says a few things itself, through `say(...)`.
  for (const file of [...sources("app"), ...sources("components"), "lib/auth/client.ts"]) {
    const text = readFileSync(path.join(ROOT, file), "utf8");
    if (!/i18n\/app(\/useT)?"/.test(text)) continue;
    const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const collect = (e: ts.Expression): void => {
      if (ts.isStringLiteralLike(e)) {
        if (e.text && !sentences.has(e.text)) sentences.set(e.text, file);
      } else if (ts.isConditionalExpression(e)) {
        collect(e.whenTrue);
        collect(e.whenFalse);
      } else if (ts.isParenthesizedExpression(e)) collect(e.expression);
      else computed.push({ file, code: e.getText(sf) });
    };
    const visit = (n: ts.Node): void => {
      if (ts.isCallExpression(n) && /^(t(\.rich)?|say)$/.test(n.expression.getText(sf)) && n.arguments[0]) collect(n.arguments[0]);
      ts.forEachChild(n, visit);
    };
    visit(sf);
  }
  return { sentences, computed };
}
