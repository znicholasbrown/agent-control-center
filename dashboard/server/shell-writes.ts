// The paths a shell command writes. The write forms follow the classifier in
// bin/guard-path.sh. Pure: no file system access, so symlinks are not resolved.
import os from "node:os";
import path from "node:path";

// subs holds the tokens of each `$(...)` in a word.
type Token = { op: boolean; text: string; subs?: Token[][] };

const OPERATORS = ["&>>", "<<<", "<<-", "&&", "||", ">>", "&>", ">&", ">|", "|&", "<<", "<&", ";", "&", "|", "<", ">", "(", ")", "\n"];
const ALL_OPERANDS = new Set(["rm", "tee", "touch", "mkdir", "rmdir", "chmod"]);
const LAST_OPERAND = new Set(["mv", "cp", "ln", "install", "rsync"]);
const GIT_WRITES = new Set([
  "commit", "add", "rm", "mv", "checkout", "switch", "restore", "reset", "merge", "rebase",
  "cherry-pick", "revert", "stash", "apply", "am", "pull",
]);
// Options whose value is the next word, so the value is not an operand.
const VALUE_FLAGS: Record<string, string[]> = {
  mkdir: ["-m"],
  install: ["-m", "-o", "-g"],
  touch: ["-r", "-d", "-t"],
  rsync: ["-e"],
};
const PREFIXES = new Set(["sudo", "env", "command", "nohup", "time", "xargs", "then", "do", "else", "{"]);

// Stands in a word for a `$` that the shell expands, so the word's path is unknown.
const EXPANDS = "\0";
const startsExpansion = (command: string, i: number) => command[i] === "$" && /[A-Za-z0-9_{(@*#?!$-]/.test(command[i + 1] ?? "");

// Returns null for input with an unterminated quote or `$(`. Heredoc bodies are
// data, so they are dropped. A nested call reads one `$(...)` from `start`, and
// `end` is the index after its closing parenthesis.
function tokenize(command: string, start = 0, nested = false): { tokens: Token[]; end: number } | null {
  const tokens: Token[] = [];
  const heredocs: string[] = [];
  let word: string | null = null;
  let quoted = false;
  let heredocNext = false;
  let subs: Token[][] = [];
  let depth = 0;
  let i = start;
  const substitute = (): boolean => {
    const inner = tokenize(command, i + 2, true);
    if (!inner) return false;
    subs.push(inner.tokens);
    word = (word ?? "") + EXPANDS + command.slice(i + 1, inner.end);
    i = inner.end;
    return true;
  };
  const flush = () => {
    if (word === null) return;
    tokens.push({ op: false, text: word, subs });
    subs = [];
    if (heredocNext) heredocs.push(word);
    heredocNext = false;
    word = null;
    quoted = false;
  };
  while (i < command.length) {
    const c = command[i];
    if (c === "'") {
      const end = command.indexOf("'", i + 1);
      if (end < 0) return null;
      word = (word ?? "") + command.slice(i + 1, end);
      quoted = true;
      i = end + 1;
    } else if (c === '"') {
      word ??= "";
      quoted = true;
      for (i++; command[i] !== '"'; i++) {
        if (i >= command.length) return null;
        if (command.startsWith("$(", i)) {
          if (!substitute()) return null;
          i--;
          continue;
        }
        if (command[i] === "\\" && '"\\$`\n'.includes(command[i + 1] ?? " ")) {
          if (command[++i] === "\n") continue;
          word += command[i];
          continue;
        }
        word += startsExpansion(command, i) ? EXPANDS : command[i];
      }
      i++;
    } else if (c === "\\") {
      const next = command[i + 1] ?? "";
      if (next !== "\n") {
        word = (word ?? "") + next;
        quoted = true;
      }
      i += 2;
    } else if (c === " " || c === "\t") {
      flush();
      i++;
    } else if (command.startsWith("$(", i)) {
      if (!substitute()) return null;
    } else if (c === "#" && word === null) {
      while (i < command.length && command[i] !== "\n") i++;
    } else {
      const op = OPERATORS.find((o) => command.startsWith(o, i));
      if (!op) {
        word = (word ?? "") + (startsExpansion(command, i) ? EXPANDS : c);
        i++;
        continue;
      }
      // The 2 in `2>file` names a file descriptor, not an operand.
      if (/^[<>]/.test(op) && word !== null && !quoted && /^\d+$/.test(word)) word = null;
      flush();
      if (nested && op === ")" && depth === 0) return { tokens, end: i + 1 };
      if (op === "(") depth++;
      else if (op === ")") depth--;
      tokens.push({ op: true, text: op });
      i += op.length;
      if (op === "<<" || op === "<<-") heredocNext = true;
      if (op === "\n") {
        for (const delimiter of heredocs.splice(0)) {
          while (i < command.length) {
            const nl = command.indexOf("\n", i);
            const end = nl < 0 ? command.length : nl;
            const line = command.slice(i, end);
            i = end + 1;
            if (line.replace(/^\t+/, "") === delimiter) break;
          }
        }
      }
    }
  }
  if (nested) return null;
  flush();
  return { tokens, end: i };
}

function resolveIn(dir: string, target: string): string {
  const expanded = target === "~" || target.startsWith("~/") ? os.homedir() + target.slice(1) : target;
  const resolved = path.resolve(dir, expanded);
  return target.endsWith("/") && !resolved.endsWith("/") ? resolved + "/" : resolved;
}

function operands(args: string[], valueFlags: string[] = []): string[] {
  const out: string[] = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--") return out.concat(args.slice(i + 1));
    if (valueFlags.includes(args[i])) i++;
    else if (!args[i].startsWith("-")) out.push(args[i]);
  }
  return out;
}

// The files that `sed -i` or `perl -i` rewrites.
function inPlaceFiles(name: string, args: string[]): string[] {
  const inPlace = name === "sed" ? /^(-[Enrsuz]*i|--in-place)/ : /^-[0aclnpsw]*i/;
  const script = name === "sed" ? /^(-[Enrsuz]*[ef]|--expression|--file)$/ : /^-[0aclnpsw]*[eE]$/;
  const files: string[] = [];
  let writes = false;
  let scriptGiven = false;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (inPlace.test(arg)) writes = true;
    else if (script.test(arg)) {
      scriptGiven = true;
      i++;
    } else if (/^--(expression|file)=/.test(arg)) scriptGiven = true;
    // An empty word is the backup suffix of BSD `sed -i ''`.
    else if (arg !== "" && !arg.startsWith("-")) files.push(arg);
  }
  if (!writes) return [];
  return scriptGiven ? files : files.slice(1);
}

function gitTarget(args: string[], dir: string): string | null {
  let repo = dir;
  let i = 0;
  for (; i < args.length && args[i].startsWith("-"); i++) {
    if (args[i] === "-C") repo = resolveIn(repo, args[++i] ?? ".");
    else if (["-c", "--git-dir", "--work-tree", "--namespace"].includes(args[i])) i++;
  }
  if (args[i] === "stash" && ["list", "show"].includes(args[i + 1])) return null;
  return GIT_WRITES.has(args[i]) ? repo : null;
}

function collect(tokens: Token[], cwd: string, targets: Set<string>): void {
  const outer: string[] = [];
  let dir = cwd;
  let words: string[] = [];

  const endCommand = () => {
    let start = 0;
    while (start < words.length && (PREFIXES.has(words[start]) || /^[A-Za-z_]\w*=/.test(words[start]))) start++;
    const name = path.basename(words[start] ?? "");
    const args = words.slice(start + 1);
    words = [];
    const add = (files: string[]) => files.forEach((f) => targets.add(resolveIn(dir, f)));
    if (name === "cd") {
      const to = operands(args)[0];
      if (to !== undefined) dir = resolveIn(dir, to);
      else if (args.length === 0) dir = os.homedir();
    } else if (name === "git") {
      const repo = gitTarget(args, dir);
      if (repo) targets.add(repo);
    } else if (name === "sed" || name === "perl") {
      add(inPlaceFiles(name, args));
    } else if (ALL_OPERANDS.has(name)) {
      const found = operands(args, VALUE_FLAGS[name]);
      // chmod's first operand is the mode, unless the mode looks like a flag (-x).
      add(name === "chmod" && !args.some((a) => /^-[rwxXst]+$/.test(a)) ? found.slice(1) : found);
    } else if (LAST_OPERAND.has(name)) {
      add(operands(args, VALUE_FLAGS[name]).slice(-1));
    }
  };

  for (let i = 0; i < tokens.length; i++) {
    const { op, text, subs } = tokens[i];
    for (const sub of subs ?? []) collect(sub, dir, targets);
    if (!op) {
      words.push(text);
    } else if (text.includes(">") || text.includes("<")) {
      const next = tokens[i + 1];
      if (!next || next.op) continue;
      i++;
      for (const sub of next.subs ?? []) collect(sub, dir, targets);
      const duplicatesFd = text === ">&" && /^(\d+|-)$/.test(next.text);
      if (text.includes(">") && !duplicatesFd && next.text !== "/dev/null") targets.add(resolveIn(dir, next.text));
    } else {
      endCommand();
      if (text === "(") outer.push(dir);
      else if (text === ")") dir = outer.pop() ?? dir;
    }
  }
  endCommand();
}

export function shellWriteTargets(command: string, cwd: string): string[] {
  const parsed = tokenize(command);
  if (!parsed) return [];
  const targets = new Set<string>();
  collect(parsed.tokens, cwd, targets);
  return [...targets].filter((t) => !t.includes(EXPANDS));
}
