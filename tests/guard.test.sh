#!/usr/bin/env bash
# Tests for bin/guard-path.sh.
# Builds a sandbox center under .tmp/ with git-inited fake worktrees in
# two projects, plus a second center, and checks allow/deny verdicts for
# read, write, and bash modes. The guard derives CC_ROOT from its own
# location. Rules under test: any goal worktree in any project is open;
# code/<repo>/main is read-only; another control center is closed.
# Run: tests/guard.test.sh
set -u

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TMP="$ROOT/.tmp/guard-test.$$"
CENTER="$TMP/center"
trap 'rm -rf "$TMP"' EXIT

mkdir -p "$CENTER/bin"
cp "$ROOT/bin/guard-path.sh" "$CENTER/bin/guard-path.sh"
GUARD="$CENTER/bin/guard-path.sh"

for wt in \
  projects/demo/code/repo/main \
  projects/demo/code/repo/task-a \
  projects/demo/code/repo/task-b \
  projects/demo/code/repo2/task-c \
  projects/other/code/x/main \
  projects/other/code/x/task-d; do
  mkdir -p "$CENTER/$wt"
  git init -q "$CENTER/$wt" 2>/dev/null
done

# A second control center: a directory with a .control-center marker.
CENTER2="$TMP/center2"
mkdir -p "$CENTER2/projects/p/code/r/task"
git init -q "$CENTER2/projects/p/code/r/task" 2>/dev/null
echo "name=second" >"$CENTER2/.control-center"
echo "name=test" >"$CENTER/.control-center"

DEMO="$CENTER/projects/demo"
OTHER="$CENTER/projects/other"
TASK_A="$DEMO/code/repo/task-a"

fail=0
run() {  # expected name mode cwd target
  local expected="$1" name="$2" mode="$3" cwd="$4" target="$5" rc got
  "$GUARD" "$mode" "$cwd" "$target" >/dev/null 2>&1
  rc=$?
  case "$rc" in 0) got=allow ;; 2) got=deny ;; *) got="exit $rc" ;; esac
  if [ "$got" = "$expected" ]; then echo "  ok      $name"
  else echo "  FAIL    $name (expected $expected, got $got)"; fail=1; fi
}

# --- read / write mode ---
run allow "write own project task-a"            write "$DEMO"   "$DEMO/code/repo/task-a/f"
run allow "write own project second repo"       write "$DEMO"   "$DEMO/code/repo2/task-c/f"
run deny  "write own project main"              write "$DEMO"   "$DEMO/code/repo/main/f"
run allow "read own project main"               read  "$DEMO"   "$DEMO/code/repo/main/f"
run allow "read sibling task-b"                 read  "$DEMO"   "$DEMO/code/repo/task-b/f"
run allow "write other project worktree"        write "$DEMO"   "$OTHER/code/x/task-d/f"
run allow "read other project worktree"         read  "$DEMO"   "$OTHER/code/x/task-d/f"
run deny  "write other project main"            write "$DEMO"   "$OTHER/code/x/main/f"
run allow "read other project main"             read  "$DEMO"   "$OTHER/code/x/main/f"
run allow "write from center root"              write "$CENTER" "$DEMO/code/repo/task-a/f"
run allow "read main from center root"          read  "$CENTER" "$DEMO/code/repo/main/f"
run allow "write from inside worktree, sibling" write "$TASK_A" "$DEMO/code/repo/task-b/f"
run deny  "write at code/<repo>/ level"         write "$DEMO"   "$DEMO/code/repo/f"
run deny  "write at code/ level"                write "$DEMO"   "$DEMO/code/f"
run allow "write main dependency folder"        write "$DEMO"   "$DEMO/code/repo/main/node_modules/x/f"
run deny  "write into another center"           write "$DEMO"   "$CENTER2/projects/p/code/r/task/f"
run deny  "read into another center"            read  "$DEMO"   "$CENTER2/projects/p/PROJECT.md"
run deny  "write from another center into this" write "$CENTER2/projects/p" "$TASK_A/f"
run allow "read outside every center"           read  "$DEMO"   "/etc/hosts"

# --- bash mode ---
run allow "bash write own project, relative"    bash "$DEMO"    "sed -i s/a/b/ code/repo/task-a/f"
run allow "bash write other project, relative"  bash "$DEMO"    "sed -i s/a/b/ ../other/code/x/task-d/f"
run deny  "bash write main, relative"            bash "$DEMO"    "sed -i s/a/b/ code/repo/main/f"
run deny  "bash write other project main, abs"   bash "$DEMO"    "touch $OTHER/code/x/main/f"
run allow "bash read own worktree"               bash "$TASK_A"  "cat src/x"
run allow "bash git pull on main"                bash "$TASK_A"  "git -C ../main pull"
run deny  "bash git clean -x at center root"      bash "$CENTER"  "git clean -dfx"
run allow "bash unparseable fails open"           bash "$TASK_A"  "cat \"../task-b/file"
run deny  "bash bare write with cwd in main"      bash "$DEMO/code/repo/main" "echo x > f"
run allow "bash fd redirect with cwd in main"     bash "$DEMO/code/repo/main" "ls 2>&1"
run deny  "bash cd main, then write"              bash "$DEMO"    "cd code/repo/main && echo x > f"
run deny  "bash cd main absolute, then write"     bash "$CENTER"  "cd $DEMO/code/repo/main; touch f"
run deny  "bash cd twice, then write"             bash "$DEMO"    "cd code && cd repo && echo x > main/f"
run deny  "bash pushd main, then write"           bash "$DEMO"    "pushd code/repo/main && touch f"
run allow "bash popd back, then write"            bash "$DEMO"    "pushd code/repo/main && popd && touch f"
run deny  "bash git -C main rm"                   bash "$DEMO"    "git -C code/repo/main rm src/f"
run allow "bash git -C worktree rm"               bash "$DEMO"    "git -C code/repo/task-a rm src/f"
run allow "bash cd worktree, then write"          bash "$DEMO"    "cd code/repo/task-a && echo x > f"
run deny  "bash subshell cd main, write inside"   bash "$DEMO"    "(cd code/repo/main && touch f); touch g"
run allow "bash subshell cd ends at paren"        bash "$DEMO"    "(cd code/repo/main && cat f); touch g"
run allow "bash cd to variable makes dir unknown" bash "$DEMO/code/repo/main" "cd \$WHERE && touch f"
run allow "bash cd - makes dir unknown"           bash "$DEMO/code/repo/main" "cd - && touch f"
run deny  "bash write into another center"        bash "$DEMO"    "echo x > $CENTER2/projects/p/code/r/task/f"
run deny  "bash cd into another center, read"     bash "$DEMO"    "cd $CENTER2/projects && cat p/PROJECT.md"

# --- bash mode: newlines, comments, reserved words, heredocs ---
run deny  "bash newline after cd main"            bash "$TASK_A"  $'cd ../main\necho x > f'
run deny  "bash newline before rm in main"        bash "$TASK_A"  $'echo hi\nrm -rf ../main/src'
run deny  "bash comment keeps the newline"        bash "$TASK_A"  $'cd ../main # go there\ntouch f'
run allow "bash comment words are not paths"      bash "$DEMO/code/repo/main" "rm -rf node_modules # clean up"
run deny  "bash continued line into main"         bash "$TASK_A"  $'touch \\\n  ../main/f'
run deny  "bash brace group cd persists"          bash "$TASK_A"  "{ cd ../main; } && touch f"
run deny  "bash brace group rm in main"           bash "$TASK_A"  "{ rm -rf ../main/src; }"
run deny  "bash if-then rm in main"               bash "$TASK_A"  "if true; then rm ../main/f; fi"
run deny  "bash do-done touch in main"            bash "$TASK_A"  "for f in a; do touch ../main/f; done"
run deny  "bash heredoc with apostrophe to main"  bash "$TASK_A"  $'cat > ../main/f <<EOF\ndon\'t\nEOF'
run allow "bash heredoc body is not tokenized"    bash "$TASK_A"  $'cat > notes.md <<\'EOF\'\nrm -rf ../main/src\nEOF'
run allow "bash cp reads its source in main"      bash "$TASK_A"  "cp ../main/a.txt b.txt"
run deny  "bash cp writes its target in main"     bash "$TASK_A"  "cp a.txt ../main/b.txt"
run allow "bash rsync reads its source in main"   bash "$TASK_A"  "rsync -a ../main/src/ src/"
run deny  "bash perl -pi edits main"              bash "$TASK_A"  "perl -pi -e s/a/b/ ../main/f"

# --- bash mode: write targets with an unexpanded $ ---
run deny  "bash \$ target counts its prefix"      bash "$TASK_A"  'touch ../main/$f'
run deny  "bash \$ target inside a for loop"      bash "$TASK_A"  'for f in a b; do touch ../main/$f; done'
run deny  "bash \$ redirect target into main"     bash "$TASK_A"  'echo x > ../main/$f'
run allow "bash \$HOME target is outside"         bash "$TASK_A"  'touch $HOME/x'
run allow "bash \$ target in own worktree"        bash "$TASK_A"  'touch ./$f'

# --- bash mode: git commands that change a checkout ---
run allow "bash git -C main fetch"                bash "$TASK_A"  "git -C ../main fetch"
run deny  "bash git -C main commit"               bash "$TASK_A"  "git -C ../main commit -m x"
run deny  "bash git -C main reset"                bash "$TASK_A"  "git -C ../main reset --hard"
run deny  "bash git -C main stash"                bash "$TASK_A"  "git -C ../main stash"
run allow "bash git -C main stash list"           bash "$TASK_A"  "git -C ../main stash list"
run allow "bash git -C main stash show"           bash "$TASK_A"  "git -C ../main stash show"
run deny  "bash git -C main switch"               bash "$TASK_A"  "git -C ../main switch other"
run deny  "bash git -C main merge"                bash "$TASK_A"  "git -C ../main merge origin/x"
run deny  "bash git commit with cwd in main"      bash "$DEMO/code/repo/main" "git commit -am x"
run allow "bash git pull with cwd in main"        bash "$DEMO/code/repo/main" "git pull"
run allow "bash git commit in a worktree"         bash "$TASK_A"  "git commit -am x"
run allow "bash commit message is not a path"     bash "$TASK_A"  "git commit -m '../main is read-only'"

# --- bash mode: comments, quotes, and commands that do not parse ---
run deny  "bash apostrophe in a comment"          bash "$TASK_A"  "echo x > ../main/f # don't"
run deny  "bash quoted shebang into main"         bash "$TASK_A"  "printf '#!/bin/sh\\n' > ../main/run.sh"
run deny  "bash quoted heading into main"         bash "$TASK_A"  'echo "# Title" > ../main/README.md'
run allow "bash comment words after ; are text"   bash "$TASK_A"  "ls # look; rm ../main/x"
run allow "bash comment names a path in main"     bash "$TASK_A"  "touch f # see ../main/x"
run deny  "bash quoted << is not a heredoc"       bash "$TASK_A"  $'echo "use <<EOF"\ntouch ../main/f'
run deny  "bash malformed command names main"     bash "$TASK_A"  'echo "unclosed > ../main/f'
run allow "bash malformed command, worktree only" bash "$TASK_A"  'echo "unclosed > ../task-b/f'

# --- bash mode: copy targets ---
run deny  "bash cp -t into main"                  bash "$TASK_A"  "cp -t ../main/dir a b"
run deny  "bash install -d into main"             bash "$TASK_A"  "install -d ../main/a b"
run deny  "bash rsync target before an option"    bash "$TASK_A"  "rsync -a src/ ../main/ --exclude node_modules"

# --- bash mode: a worktree's own directory ---
run allow "bash git restore . at worktree root"   bash "$TASK_A"  "git restore ."
run allow "bash git checkout -- . at root"        bash "$TASK_A"  "git checkout -- ."
run deny  "bash git restore . at main root"       bash "$DEMO/code/repo/main" "git restore ."
run allow "write a worktree directory itself"     write "$DEMO"   "$TASK_A"
run deny  "write the main directory itself"       write "$DEMO"   "$DEMO/code/repo/main"

# --- bash mode: the re-review probes (session in a goal worktree) ---
run deny  $'probe: apostrophe comment'                     bash "$TASK_A"  $'echo x > ../main/f # don\'t'
run deny  $'probe: apostrophe comment on earlier line'     bash "$TASK_A"  $'# it\'s here\ntouch ../main/f'
run deny  $'probe: shebang'                                bash "$TASK_A"  $'printf \'#!/bin/sh\\n\' > ../main/run.sh'
run deny  $'probe: heading'                                bash "$TASK_A"  $'echo "# Title" > ../main/README.md'
run allow $'probe: comment after ;'                        bash "$TASK_A"  $'ls # look; rm ../main/x'
run deny  $'probe: cp -t'                                  bash "$TASK_A"  $'cp -t ../main/dir a b'
run deny  $'probe: install -d'                             bash "$TASK_A"  $'install -d ../main/a b'
run deny  $'probe: rsync opt after'                        bash "$TASK_A"  $'rsync -a src/ ../main/ --exclude node_modules'
run deny  $'probe: quoted <<'                              bash "$TASK_A"  $'echo "use <<EOF"\ntouch ../main/f'
run allow $'probe: commit msg'                             bash "$TASK_A"  $'git commit -m \'../main is read-only\''
run deny  $'probe: heredoc then redirect same line'        bash "$TASK_A"  $'cat <<EOF > ../main/f\nit\'s body\nEOF'
run deny  $'probe: heredoc then write after'               bash "$TASK_A"  $'cat <<\'EOF\' > x\nit\'s body\nEOF\ntouch ../main/f'
run deny  $'probe: backslash heredoc + apostrophe body'    bash "$TASK_A"  $'cat <<\\EOF > ../main/f\nit\'s\nEOF'
run deny  $'probe: two heredocs'                           bash "$TASK_A"  $'cat <<A <<B\na\'\nA\nb\'\nB\ntouch ../main/f'
run deny  $'probe: <<- tab heredoc'                        bash "$TASK_A"  $'cat <<-EOF\n\tit\'s\n\tEOF\ntouch ../main/f'
run deny  $'probe: here-string'                            bash "$TASK_A"  $'cat <<< \'x\' > ../main/f'
run deny  $'probe: dollar-quote'                           bash "$TASK_A"  $'echo $\'it\\\'s\' > ../main/f'
run deny  $'probe: dollar hash not comment'                bash "$TASK_A"  $'echo $# > ../main/f'
run deny  $'probe: brace hash not comment'                 bash "$TASK_A"  $'echo ${#a} > ../main/f'
run deny  $'probe: word#word not comment'                  bash "$TASK_A"  $'echo a#b > ../main/f'
run deny  $'probe: escaped hash'                           bash "$TASK_A"  $'echo \\# > ../main/f'
run deny  $'probe: comment then newline write'             bash "$TASK_A"  $'ls # c\ntouch ../main/f'
run deny  $'probe: cp then redirect stderr'                bash "$TASK_A"  $'cp a ../main/x 2>/dev/null'
run deny  $'probe: cp then redirect stdout'                bash "$TASK_A"  $'cp a ../main/x > log'
run deny  $'probe: rsync long opt before target'           bash "$TASK_A"  $'rsync -a src/ --delete ../main/'
run deny  $'probe: cp -rt bundled'                         bash "$TASK_A"  $'cp -rt ../main/d a'
run deny  $'probe: cp -t attached'                         bash "$TASK_A"  $'cp -t../main/d a'
run deny  $'probe: cp --target-directory='                 bash "$TASK_A"  $'cp --target-directory=../main/d a'
run deny  $'probe: fallback: cd main then write, malformed' bash "$TASK_A"  $'cd ../main && touch f; echo "x'
# Known limit (accepted): the parse-failure scan does not follow a cd chain.
run allow $'probe: fallback: cd .. cd main, malformed'     bash "$TASK_A"  $'cd ..; cd main; touch f; echo "x'
run deny  $'probe: fallback: trailing backslash'           bash "$TASK_A"  $'touch ../main/f \\'
run deny  $'probe: fallback: tilde path'                   bash "$TASK_A"  $'touch ~/x; echo "x; touch ../main/f'
run allow $'probe: fallback worktree only'                 bash "$TASK_A"  $'echo "unclosed > ../task-b/f'
run allow $'probe: fallback node_modules in main'          bash "$TASK_A"  $'rm -rf ../main/node_modules; echo "x'
run deny  $'probe: git merge -m with cwd main path'        bash "$TASK_A"  $'git -C ../main merge -m msg x'
run deny  $'probe: git -am in main'                        bash "$TASK_A"  $'git -C ../main commit -am x'
run allow $'probe: multi-line script w/ comments'          bash "$TASK_A"  $'# build it\nnpm run build # don\'t skip\ngit status'
run allow $'probe: read main with apostrophe comment'      bash "$TASK_A"  $'cat ../main/README.md # it\'s fine'
run allow $'probe: heredoc write in worktree'              bash "$TASK_A"  $'cat > notes.md <<\'EOF\'\n# Heading\nit\'s ../main/x\nEOF'
run allow $'probe: diff main vs worktree'                  bash "$TASK_A"  $'diff ../main/a.ts a.ts | head'
run allow $'probe: cp from main'                           bash "$TASK_A"  $'cp ../main/x ./x'
run allow $'probe: rsync from main'                        bash "$TASK_A"  $'rsync -a --delete ../main/src/ src/'
run allow $'probe: git log in main'                        bash "$TASK_A"  $'git -C ../main log --oneline -5'
run allow $'probe: grep -m in main'                        bash "$TASK_A"  $'grep -m 1 foo ../main/x'
run allow $'probe: sed read main'                          bash "$TASK_A"  $'sed -n 1,5p ../main/x'
run allow $'probe: printf hash to worktree'                bash "$TASK_A"  $'printf \'# x\\n\' > ./f'
run allow $'probe: git commit -m with hash'                bash "$TASK_A"  $'git commit -m \'#123 fix\' -- .'
run allow $'probe: echo url with #'                        bash "$TASK_A"  $'curl https://x.test/a#b > out.html'
run allow $'probe: git stash -m'                           bash "$TASK_A"  $'git stash push -m wip'

# --- bash mode: rsync value options and redirects before the command ---
run deny  "bash rsync --max-size after target"    bash "$TASK_A"  "rsync -a src/ ../main/ --max-size 1M"
run deny  "bash rsync -T before target"           bash "$TASK_A"  "rsync -a -T /tmp/x src/ ../main/"
run deny  "bash redirect before cp"               bash "$TASK_A"  "2>/dev/null cp a ../main/x"
run deny  "bash redirect target before command"   bash "$TASK_A"  ">../main/f cat a"
run allow "bash redirect before cp in worktree"   bash "$TASK_A"  "2>/dev/null cp a b"

# --- bash mode: the round 3 re-review probes (session in a goal worktree) ---
run allow $'probe: rm whole other worktree (accepted)'     bash "$TASK_A"  $'rm -rf ../task-b'
run deny  $'probe: touch new name at repo level'           bash "$TASK_A"  $'touch ../newname'
run deny  $'probe: rm repo level'                          bash "$TASK_A"  $'rm -rf ..'
run deny  $'probe: rm repo glob'                           bash "$TASK_A"  $'rm -rf ../*'
run deny  $'probe: rm main dir'                            bash "$TASK_A"  $'rm -rf ../main'
run deny  $'probe: git -C main restore .'                  bash "$TASK_A"  $'git -C ../main restore .'
run deny  $'probe: cd main restore .'                      bash "$TASK_A"  $'cd ../main && git restore .'
run deny  $'probe: mv worktree onto main'                  bash "$TASK_A"  $'mv ../task-b ../main'
run deny  $'probe: mv main away'                           bash "$TASK_A"  $'mv ../main ../x'
run deny  $'probe: cp multi src into main'                 bash "$TASK_A"  $'cp a b ../main/'
run deny  $'probe: cp -v into main'                        bash "$TASK_A"  $'cp -v a ../main/x'
run deny  $'probe: cp --target-directory space'            bash "$TASK_A"  $'cp --target-directory ../main/d a'
run deny  $'probe: install -Dt'                            bash "$TASK_A"  $'install -Dt ../main/d a'
run deny  $'probe: ln -t'                                  bash "$TASK_A"  $'ln -t ../main/d a'
run deny  $'probe: ln -s into main'                        bash "$TASK_A"  $'ln -s x ../main/y'
run deny  $'probe: cp 2>&1'                                bash "$TASK_A"  $'cp a ../main/x 2>&1'
run deny  $'probe: cp &>log'                               bash "$TASK_A"  $'cp a ../main/x &>log'
run deny  $'probe: redirect before cp'                     bash "$TASK_A"  $'2>/dev/null cp a ../main/x'
run deny  $'probe: cp with stdin redirect'                 bash "$TASK_A"  $'cp ./a ../main/x <in'
run deny  $'probe: cp then pipe'                           bash "$TASK_A"  $'cp a ../main/x | cat'
run deny  $'probe: rsync -e ssh'                           bash "$TASK_A"  $'rsync -e ssh src/ ../main/'
run deny  $'probe: rsync value-less unknown opt'           bash "$TASK_A"  $'rsync -a src/ ../main/ --max-size 1M'
run deny  $'probe: rsync --bwlimit before target'          bash "$TASK_A"  $'rsync -a --bwlimit 1m src/ ../main/'
run deny  $'probe: tee into main'                          bash "$TASK_A"  $'echo x | tee ../main/f'
run deny  $'probe: redirect into main'                     bash "$TASK_A"  $'cat a > ../main/x'
run deny  $'probe: redirect onto main dir'                 bash "$TASK_A"  $'echo x > ../main'
run deny  $'probe: touch main file with redirect too'      bash "$TASK_A"  $'touch ../main/f > log'
run deny  $'probe: other center write'                     bash "$TASK_A"  $'touch '"$CENTER2"$'/projects/p/code/r/task/f'
run deny  $'probe: other center worktree root'             bash "$TASK_A"  $'rm -rf '"$CENTER2"$'/projects/p/code/r/task'
run allow $'probe: cp -a from main to .'                   bash "$TASK_A"  $'cp -a ../main/x .'
run allow $'probe: cp -t worktree'                         bash "$TASK_A"  $'cp -t ../task-b/d a'
run allow $'probe: cp with redirect in worktree'           bash "$TASK_A"  $'cp a b 2>/dev/null'
run allow $'probe: cp -t attached worktree'                bash "$TASK_A"  $'cp -t./d ../main/a'
run allow $'probe: git stash at root'                      bash "$TASK_A"  $'git stash'
run allow $'probe: git reset --hard at root'               bash "$TASK_A"  $'git reset --hard'
run allow $'probe: git add -A'                             bash "$TASK_A"  $'git add -A .'
run allow $'probe: rm -rf node_modules root'               bash "$TASK_A"  $'rm -rf ./node_modules'
run allow $'probe: touch ../task-b (dir)'                  bash "$TASK_A"  $'touch ../task-b'
run allow $'probe: chmod -R worktree root'                 bash "$TASK_A"  $'chmod -R u+w .'
run allow $'probe: install -m from main'                   bash "$TASK_A"  $'install -m 644 ../main/a ./b'

# --- bash mode: more git write subcommands, work trees, sed --in-place ---
for form in "clean -fd" "cherry-pick abc" "revert abc" "am x.patch" "rebase origin/x" "add -A"; do
  run deny  "bash git -C main $form"              bash "$TASK_A"  "git -C ../main $form"
  run deny  "bash git $form with cwd in main"     bash "$DEMO/code/repo/main" "git $form"
  run allow "bash git -C worktree $form"          bash "$TASK_A"  "git -C ../task-b $form"
  run allow "bash git $form in a worktree"        bash "$TASK_A"  "git $form"
done
for form in "--work-tree=%s checkout -- ." "--work-tree %s checkout -- ."; do
  run deny  "bash git ${form/\%s/main}"           bash "$TASK_A"  "git $(printf -- "$form" ../main)"
  run allow "bash git ${form/\%s/worktree}"       bash "$TASK_A"  "git $(printf -- "$form" ../task-b)"
done
run deny  "bash GIT_WORK_TREE=main git checkout"  bash "$TASK_A"  "GIT_WORK_TREE=../main git checkout -- ."
run deny  "bash env GIT_WORK_TREE=main git reset" bash "$TASK_A"  "env GIT_WORK_TREE=../main git reset --hard"
run allow "bash GIT_WORK_TREE=worktree checkout"  bash "$TASK_A"  "GIT_WORK_TREE=../task-b git checkout -- ."
run allow "bash work tree with a read command"    bash "$TASK_A"  "git --work-tree=../main status"
run deny  "bash sed --in-place=SUFFIX in main"    bash "$TASK_A"  "sed --in-place=.bak s/a/b/ ../main/f"
run deny  "bash sed --in-place in main"           bash "$TASK_A"  "sed --in-place s/a/b/ ../main/f"
run allow "bash sed --in-place=SUFFIX worktree"   bash "$TASK_A"  "sed --in-place=.bak s/a/b/ f"
run allow "bash sed --in-place worktree"          bash "$TASK_A"  "sed --in-place s/a/b/ f"
for form in pull "pull --rebase" fetch status log diff show "stash list" "stash show" branch; do
  run allow "bash git -C main $form"              bash "$TASK_A"  "git -C ../main $form"
done

# --- Claude Code adapter: blocks only on the guard's own deny ---
if command -v jq >/dev/null 2>&1; then
  mkdir -p "$CENTER/bin/adapters"
  cp "$ROOT/bin/adapters/claude-pretooluse.sh" "$CENTER/bin/adapters/"
  ADAPTER="$CENTER/bin/adapters/claude-pretooluse.sh"
  adapter() {  # expected-exit name cwd file
    local rc
    printf '{"tool_name":"Write","cwd":"%s","tool_input":{"file_path":"%s"}}' "$3" "$4" \
      | "$ADAPTER" >/dev/null 2>&1
    rc=$?
    if [ "$rc" = "$1" ]; then echo "  ok      $2"
    else echo "  FAIL    $2 (expected exit $1, got $rc)"; fail=1; fi
  }
  adapter 2 "adapter blocks a deny"  "$DEMO" "$OTHER/code/x/main/f"
  adapter 0 "adapter allows an allow" "$DEMO" "$DEMO/code/repo/task-a/f"
  # A guard left with merge conflict markers fails with a bash syntax
  # error (exit 2). The adapter must warn (exit 1), not block every call.
  cp "$GUARD" "$TMP/guard.good"
  { sed -n 1,12p "$TMP/guard.good"; printf '<<<<<<< HEAD\n'; sed '1,12d' "$TMP/guard.good"; } >"$GUARD"
  adapter 1 "adapter warns, not blocks, on a broken guard" "$DEMO" "$OTHER/code/x/main/f"
  cp "$TMP/guard.good" "$GUARD"
else
  echo "  SKIP    adapter tests (jq missing)"
fi

exit $fail
