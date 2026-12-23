# For each test that starts a server: call this on the sandbox center before the
# server starts. With no setting, the server uses the first CLI on the PATH, and
# the test would call a real model.
no_summarizer() { mkdir -p "$1/.state"; echo '{"summarizer":{"enabled":false}}' >"$1/.state/settings.json"; }
