# template-remote.sh — sourced by sync.sh and bootstrap.sh.
# Tells whether a git remote points at the template repository named in
# .template-remote, so a center cloned straight from the template never
# pushes its project docs back to the template.

# Prints owner/repo in lowercase for a GitHub remote URL, or the URL as is.
normalize_remote() {
  printf '%s\n' "$1" | tr '[:upper:]' '[:lower:]' | sed -E \
    -e 's#^(ssh://)?git@github\.com[:/]##' \
    -e 's#^https?://([^@/]+@)?github\.com/##' \
    -e 's#/+$##' -e 's#\.git$##'
}

# Prints the template's owner/repo from .template-remote, or nothing.
template_repo() {
  local file="$1/.template-remote"
  [ -f "$file" ] || return 0
  grep -v '^[[:space:]]*#' "$file" | grep -v '^[[:space:]]*$' | head -1 \
    | tr '[:upper:]' '[:lower:]' | tr -d '[:space:]'
}

# Exits 0 when the named remote (default origin) points at the template.
remote_is_template() {
  local root="$1" remote="${2:-origin}" url tpl
  tpl="$(template_repo "$root")"
  [ -n "$tpl" ] || return 1
  url="$(git -C "$root" remote get-url "$remote" 2>/dev/null)" || return 1
  [ "$(normalize_remote "$url")" = "$tpl" ]
}
