#!/usr/bin/env bash
# guard-path.sh: blocks file operations that edit a reference checkout or
# cross into another control center.
#
# Usage: guard-path.sh <mode> <cwd> <target>
#   mode:   read | write | bash
#   cwd:    the session's working directory
#   target: a file path (read/write) or a full command string (bash)
#
# Exit 0 = allow. Exit 2 = deny, with the reason on stderr (agent-visible).
# Set CC_GUARD_DISABLE=1 to bypass.
#
# Rules, for paths in this center:
#   - Any goal worktree in any project is readable and writable.
#   - code/<repo>/main is read-only, except dependency and cache folders.
#   - Writes at the code/ or code/<repo>/ level are denied.
#   - `git clean -x` near the center is refused.
# Every registered center's guard runs on every tool call on the machine,
# so each guard also keeps sessions of other centers out of its own tree,
# and keeps its own sessions out of other centers.
set -u

[ "${CC_GUARD_DISABLE:-0}" = "1" ] && exit 0

MODE="${1:-}"; CWD="${2:-}"; TARGET="${3:-}"
[ -z "$MODE" ] || [ -z "$CWD" ] || [ -z "$TARGET" ] && exit 0

# Physical paths: targets are resolved with realpath, so the root must be
# symlink-free too, or every path in the center would look foreign.
CC_ROOT="$(cd "$(dirname "$0")/.." && pwd -P)"
CODE_RE="^$CC_ROOT/projects/[^/]+/code(/|$)"
DEP_RE='(^|/)(node_modules|\.venv|venv|__pycache__|\.pytest_cache|\.mypy_cache|\.ruff_cache|\.tox)(/|$)'

deny() {
  echo "BLOCKED by control-center guard: $1" >&2
  exit 2
}

# Resolve a path (which may not exist yet) to an absolute, symlink-free form.
resolve() {
  local p="$1"
  case "$p" in
    /*) : ;;
    ~*) p="${p/#\~/$HOME}" ;;
    *) p="$CWD/$p" ;;
  esac
  if command -v python3 >/dev/null 2>&1; then
    python3 -c 'import os,sys; print(os.path.realpath(sys.argv[1]))' "$p"
  else
    echo "$p"
  fi
}

in_this_center() {
  case "$1" in "$CC_ROOT" | "$CC_ROOT"/*) return 0 ;; esac
  return 1
}

# Print the nearest directory at or above $1 that holds a .control-center
# marker. It walks up from the path only, with no subprocess per level,
# because the guard runs on every tool call.
marker_root() {
  local d="$1"
  while [ -n "$d" ] && [ "$d" != "/" ]; do
    [ -f "$d/.control-center" ] && { echo "$d"; return 0; }
    d="${d%/*}"
  done
  return 1
}

# The center the session runs in: this one, another one, or none (empty).
CWD_REAL="$(cd "$CWD" 2>/dev/null && pwd -P || echo "$CWD")"
if in_this_center "$CWD_REAL"; then
  SESSION_CENTER="$CC_ROOT"
else
  SESSION_CENTER="$(marker_root "$CWD_REAL" || true)"
fi

# Check one absolute path under the given mode.
check_path() {
  local mode="$1" abs="$2" other
  if ! in_this_center "$abs"; then
    # Only this center's own sessions are kept out of other centers here;
    # the other center's guard covers its own sessions.
    if [ "$SESSION_CENTER" = "$CC_ROOT" ] && other="$(marker_root "$abs")"; then
      deny "$abs is inside another control center ($other). A session works only in its own center ($CC_ROOT)."
    fi
    return 0
  fi
  if [ -n "$SESSION_CENTER" ] && [ "$SESSION_CENTER" != "$CC_ROOT" ]; then
    deny "$abs is inside the control center at $CC_ROOT, but your session runs in the control center at $SESSION_CENTER. A session works only in its own center."
  fi

  [[ "$abs" =~ $CODE_RE ]] || return 0

  local rel proj repo wt sub
  rel="${abs#"$CC_ROOT"/projects/}"
  proj="${rel%%/*}"
  rel="${rel#"$proj"/code}"
  rel="${rel#/}"
  repo="${rel%%/*}"
  rel="${rel#"$repo"}"
  rel="${rel#/}"
  wt="${rel%%/*}"
  sub="${rel#"$wt"}"
  sub="${sub#/}"

  # A path at the code/ or code/<repo>/ level. bin/wt-new and bin/wt-prune
  # manage that level. A worktree's own directory (an existing directory
  # at code/<repo>/<name>) counts as a path in that worktree, so
  # `git restore .` at a worktree root works; any other name at that
  # level is a file next to the worktrees.
  if [ -z "$repo" ] || [ -z "$wt" ] || { [ -z "$sub" ] && [ ! -d "$abs" ]; }; then
    [ "$mode" = "write" ] && deny "cannot write at $abs. Writes must target files inside a goal worktree; use bin/wt-new and bin/wt-prune to add or remove worktrees."
    return 0
  fi

  # main is a read-only reference checkout, in any project. Dependency and
  # cache folders are disposable (gitignored, regenerable), so installing
  # or cleaning them is allowed, main included.
  if [ "$wt" = "main" ] && [ "$mode" = "write" ]; then
    [[ "$sub" =~ $DEP_RE ]] && return 0
    deny "code/$repo/main is a read-only reference. Run bin/wt-new $repo <goal> to make changes in a goal worktree."
  fi

  # A goal worktree, in any project: readable and writable. Agents
  # coordinate merges between worktrees themselves.
  return 0
}

case "$MODE" in
  read|write)
    check_path "$MODE" "$(resolve "$TARGET")"
    ;;
  bash)
    # Refuse `git clean` with -x style flags anywhere near the control center:
    # it would delete every ignored code/ checkout.
    clean_re='git[^|;&]*clean[^|;&]*-[a-zA-Z]*[xX]'
    if [[ "$TARGET" =~ $clean_re ]]; then
      case "$CWD_REAL" in "$CC_ROOT"*) deny "'git clean -x' under the control center deletes every project's code/ checkouts. Never run it here." ;; esac
      case "$TARGET" in *"$CC_ROOT"*) deny "'git clean -x' targeting the control center deletes every project's code/ checkouts. Never run it." ;; esac
    fi
    # Tokenize the command and classify each path as read or write from
    # the command shape. Relative paths resolve against the directory the
    # shell is in at that point: `cd`, `pushd`, and `popd` change it for
    # later segments, `git -C` changes it for that git command's own
    # arguments, and a change inside `( ... )` ends at the closing
    # parenthesis. After `cd` with no argument, `cd -`, or a target with
    # `$` or a backquote, the directory is unknown and later relative paths
    # are skipped (treated as reads). In a write position, bare names count
    # too, so `cd .../main && echo x > f` is caught. An unparseable command
    # fails open to the absolute-substring scan below.
    # The tokenizer costs a python3 start, so it runs only when a path in
    # the command can reach a guarded place: a slash, `..`, `~`, a
    # redirect, or a directory change. Without those, every name resolves
    # to the session directory, so it matters only when that directory is
    # under code/ and the command writes. The checks here are bash
    # builtins, with no subprocess.
    tokenize=0
    case "$TARGET" in */*|*..*|*'>'*|*cd*|*pushd*|*popd*|*'~'*) tokenize=1 ;; esac
    write_re='(^|[^A-Za-z0-9_.-])(rm|mv|cp|tee|touch|mkdir|rmdir|chmod|chown|ln|truncate|rsync|install|sed|perl|apply|checkout|restore|commit|reset|stash|switch|merge|clean|cherry-pick|revert|am|rebase|add)([^A-Za-z0-9_.-]|$)'
    [[ "$CWD_REAL" =~ $CODE_RE ]] && [[ "$TARGET" =~ $write_re ]] && tokenize=1
    if [ "$tokenize" = 1 ] && command -v python3 >/dev/null 2>&1; then
      scan="$(printf '%s' "$TARGET" | python3 -c '
import os, re, shlex, sys
Q = "\x27"
heredoc = re.compile(r"<<(-?)[ \t]*([\"\x27]?)([A-Za-z_][A-Za-z0-9_]*)\2")
def prep(text):
    # One quote-aware pass over the text. It drops comments (a "#" at the
    # start of a word, outside quotes), drops heredoc bodies (data, which
    # may hold an apostrophe), and joins continued lines. shlex cannot do
    # this: its comments swallow the newline, and it reads quotes inside
    # comments.
    out, i, n, q, pending = [], 0, len(text), None, []
    while i < n:
        c = text[i]
        if q == Q:
            out.append(c)
            q = None if c == Q else q
            i += 1
            continue
        if q in ("\"", "$" + Q):
            out.append(c)
            if c == "\\" and i + 1 < n:
                out.append(text[i + 1])
                i += 2
                continue
            if (q == "\"" and c == "\"") or (q != "\"" and c == Q):
                q = None
            i += 1
            continue
        if c == "\\" and i + 1 < n:
            if text[i + 1] != "\n":
                out.append(text[i:i + 2])
            i += 2
            continue
        if c == "$" and text.startswith("$" + Q, i):
            q = "$" + Q
            out.append(text[i:i + 2])
            i += 2
            continue
        if c in (Q, "\""):
            q = c
        elif c == "#" and (i == 0 or text[i - 1] in " \t\n;&|()<>"):
            while i < n and text[i] != "\n":
                i += 1
            continue
        elif c == "<" and text.startswith("<<", i) and not text.startswith("<<<", i):
            m = heredoc.match(text, i)
            if m:
                pending.append(m.group(3))
                out.append(text[i:m.end()])
                i = m.end()
                continue
        elif c == "\n" and pending:
            out.append(c)
            i += 1
            for end in pending:
                while i < n:
                    j = text.find("\n", i)
                    line = text[i:] if j < 0 else text[i:j]
                    i = n if j < 0 else j + 1
                    if line.strip() == end:
                        break
            pending = []
            continue
        out.append(c)
        i += 1
    return "".join(out)
def lex(text):
    # A newline ends a command, like ";".
    lx = shlex.shlex(text, posix=True, punctuation_chars="();<>|&\n")
    lx.whitespace = " \t\r"
    lx.commenters = ""
    lx.whitespace_split = True
    return list(lx)
punct = set("();<>|&\n")
def op(t):
    return bool(t) and all(c in punct for c in t)
# Words that come before the command name: wrappers, and shell reserved
# words and braces (a brace group runs in the same shell, so a cd inside
# it persists, unlike a subshell).
wrap = {"sudo", "env", "command", "nohup", "time", "xargs", "builtin",
        "{", "}", "!", "if", "then", "else", "elif", "fi", "do", "done",
        "while", "until", "for", "case", "esac", "in", "select",
        "function", "coproc"}
mut = {"rm", "mv", "cp", "tee", "touch", "mkdir", "rmdir", "chmod",
       "chown", "ln", "truncate", "rsync", "install"}
copy = {"cp", "rsync", "ln", "install"}  # only the target is written
inplace = re.compile(r"^-(?![IM])[A-Za-z0-9]*i")
# git subcommands that change a checkout. pull and fetch stay reads, so
# main can be updated; "stash list" and "stash show" are reads too.
git_write = {"rm", "mv", "apply", "checkout", "restore", "commit", "reset",
             "stash", "switch", "merge", "clean", "cherry-pick", "revert",
             "am", "rebase", "add"}
rsync_value = {"--exclude", "--include", "--filter", "--files-from",
               "--exclude-from", "--include-from", "--rsh", "-e", "-f",
               "--max-size", "--min-size", "--bwlimit", "--max-delete",
               "--modify-window", "--timeout", "--contimeout", "--chmod",
               "--chown", "--usermap", "--groupmap", "--compare-dest",
               "--copy-dest", "--link-dest", "--backup-dir", "--suffix",
               "--log-file", "--partial-dir", "--temp-dir", "--password-file",
               "--port", "--sockopts", "--out-format", "--info", "--debug",
               "--iconv", "--protocol", "--checksum-choice",
               "--compress-choice", "-T", "-B", "-M"}
git_opt_arg = {"-c", "--git-dir", "--work-tree", "--namespace"}
assign = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*=")
out = []
def emit(mode, base, s):
    s = os.path.expanduser(s)
    if not os.path.isabs(s):
        if base is None:
            return
        s = os.path.join(base, s)
    item = (mode, os.path.realpath(s))
    if item not in out:
        out.append(item)
def known(s):
    return "$" not in s and "`" not in s
def fixed(s):
    # A write target with an unexpanded "$" counts by its part before the
    # first "$": `touch ../main/$f` writes in main, `touch $HOME/x` is
    # outside what the guard can know.
    if "`" in s:
        return None
    if "$" in s:
        s = s.split("$", 1)[0]
        if not s:
            return None
        if s.endswith("/"):
            s += "_"
    return s
def chdir(base, s):
    if not known(s):
        return None
    s = os.path.expanduser(s)
    if os.path.isabs(s):
        return os.path.realpath(s)
    return None if base is None else os.path.realpath(os.path.join(base, s))
def cands(t):
    forms = [t]
    if "=" in t:
        forms.append(t.split("=", 1)[1])
    return [s for s in forms if "/" in s or s == ".."]
cur = sys.argv[1]
dstack = []
pstack = []
def finish(seg):
    global cur, dstack
    # Words, without redirects: the word after a redirect operator and a
    # file descriptor number before one belong to the redirect, not to the
    # command. So `2>/dev/null cp a b` still finds cp as the command.
    def isredir(k):
        return 0 <= k < len(seg) and op(seg[k]) and ("<" in seg[k] or ">" in seg[k])
    words = [t for k, t in enumerate(seg)
             if not op(t) and not isredir(k - 1) and not (t.isdigit() and isredir(k + 1))]
    i = 0
    while i < len(words) and (assign.match(words[i]) or os.path.basename(words[i]) in wrap):
        i += 1
    name = os.path.basename(words[i]) if i < len(words) else ""
    args = words[i + 1:]
    mode = "write" if name in mut else "read"
    if name in ("sed", "perl") and any(inplace.match(w) or w.split("=", 1)[0] == "--in-place" for w in args):
        mode = "write"
    argbase = cur
    skip = 0
    ignore = set()
    if name == "git":
        j = 0
        tree = None
        for x in words[:i]:
            if x.startswith("GIT_WORK_TREE="):
                tree = x.split("=", 1)[1]
        while j < len(args) and args[j].startswith("-"):
            if args[j] == "-C" and j + 1 < len(args):
                if known(args[j + 1]):
                    emit("read", argbase, args[j + 1])
                argbase = chdir(argbase, args[j + 1])
                j += 2
            elif args[j] in git_opt_arg:
                if args[j] == "--work-tree" and j + 1 < len(args):
                    tree = args[j + 1]
                j += 2
            else:
                if args[j].startswith("--work-tree="):
                    tree = args[j].split("=", 1)[1]
                j += 1
        skip = j
        if j < len(args) and args[j] in git_write:
            if not (args[j] == "stash" and j + 1 < len(args) and args[j + 1] in ("list", "show")):
                mode = "write"
        # A work tree is what a git write changes, in place of the
        # directory git runs in.
        if mode == "write" and tree:
            tree = fixed(tree)
            argbase = chdir(argbase, tree) if tree else None
            if argbase:
                emit("write", argbase, argbase)
        # A message is text, not a path: skip the word after -m, -am, --message.
        ignore = {k + 1 for k, x in enumerate(args) if x == "--message" or re.match(r"^-[a-zA-Z]*m$", x)}
    # For copy commands, only the target is written: the last plain
    # argument, the value of -t (alone, bundled as -rt, or attached as
    # -tDIR) or --target-directory, or every directory of install -d. For
    # rsync, -t means "keep times", and a word after an option that takes
    # a value is that value, not the target.
    targets = None
    if name in copy:
        plain = [k for k, x in enumerate(args) if not (x.startswith("-") or x.isdigit())]
        tflag = []
        if name == "rsync":
            plain = [k for k in plain if not (k > 0 and args[k - 1] in rsync_value)]
        else:
            for k, x in enumerate(args):
                m = re.match(r"^-([a-zA-Z]*?)t(.*)$", x) if not x.startswith("--") else None
                if x == "--target-directory" or (m and not m.group(2)):
                    if k + 1 < len(args):
                        tflag.append(k + 1)
                elif m:
                    emit("write", argbase, m.group(2))
                    tflag.append(-1)
        if tflag:
            targets = set(tflag)
        elif name == "install" and any(x in ("-d", "--directory") for x in args):
            targets = set(plain)
        else:
            targets = set(plain[-1:])
        for x in args:
            if x.startswith("--target-directory="):
                emit("write", argbase, x.split("=", 1)[1])
    w = 0
    redir = None
    for k, t in enumerate(seg):
        if op(t):
            redir = "write" if ">" in t else ("read" if "<" in t else None)
            continue
        if t.isdigit() and isredir(k + 1):
            continue
        if redir:
            f = t if redir == "read" else fixed(t)
            if not (t.isdigit() or t == "-") and f and known(f):
                emit(redir, cur, f)
            redir = None
            continue
        a = w - i - 1
        w += 1
        if 0 <= a < skip or a in ignore:
            continue
        if a >= 0 and mode == "write" and (targets is None or a in targets):
            if t.startswith("-") or t.isdigit():
                continue
            for s in [t] + ([t.split("=", 1)[1]] if "=" in t else []):
                s = fixed(s)
                if s:
                    emit("write", argbase, s)
        else:
            tmode = mode if a >= 0 and targets is None else "read"
            for s in cands(t):
                if known(s):
                    emit(tmode, argbase if a >= 0 else cur, s)
    target = next((x for x in args if not x.startswith("-") or x == "-"), None)
    if name == "cd":
        cur = None if target in (None, "-") else chdir(cur, target)
    elif name == "pushd":
        dstack.append(cur)
        cur = None if target is None or target[0] in "+-" else chdir(cur, target)
    elif name == "popd":
        cur = dstack.pop() if dstack else None
def walk(toks):
    global cur, dstack
    seg = []
    for t in toks:
        if not op(t):
            seg.append(t)
            continue
        redir = ">" in t or "<" in t
        if any(c in "();|\n" for c in t) or ("&" in t and not redir):
            if seg:
                finish(seg)
            seg = []
            for c in t:
                if c == "(":
                    pstack.append((cur, list(dstack)))
                elif c == ")" and pstack:
                    cur, dstack = pstack.pop()
        if redir:
            seg.append(t)
    if seg:
        finish(seg)
raw = sys.stdin.read()
try:
    walk(lex(prep(raw)))
except Exception:
    # The command did not parse. Fail closed for main only: every
    # path-like word that resolves into a code/<repo>/main checkout counts
    # as a write. Directory changes cannot be followed here, so relative
    # words resolve against the session directory. Other paths stay
    # allowed, as before.
    out = []
    main_re = re.compile("^" + re.escape(sys.argv[2]) + r"/projects/[^/]+/code/[^/]+/main(/|$)")
    for word in re.split(r"[\s\x27\"`;&|()<>]+", raw):
        for s in [word] + ([word.split("=", 1)[1]] if "=" in word else []):
            if "/" in s or s == "..":
                p = os.path.realpath(os.path.join(sys.argv[1], os.path.expanduser(s)))
                if main_re.match(p) and ("write", p) not in out:
                    out.append(("write", p))
for mode, p in out:
    sys.stdout.write(mode + "\t" + p + "\n")
' "$CWD_REAL" "$CC_ROOT" 2>/dev/null || true)"
      while IFS=$'\t' read -r tmode tpath; do
        [ -n "$tpath" ] && check_path "$tmode" "$tpath"
      done <<<"$scan"
    fi
    # Scan the command for absolute paths into any code/ tree; vet each as a read.
    case "$TARGET" in *"$CC_ROOT/projects/"*) ;; *) exit 0 ;; esac
    for p in $(echo "$TARGET" | grep -oE "$CC_ROOT/projects/[^/]+/code/[^ '\"\`;|&)]*" | sort -u); do
      check_path read "$(resolve "$p")"
    done
    ;;
  *)
    exit 0
    ;;
esac

exit 0
