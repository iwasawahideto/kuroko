#!/usr/bin/env bash
set -euo pipefail

GITLEAKS="${GITLEAKS:-gitleaks}"

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

failures=0

random_chars() {
  local charset="$1" length="$2" out="" i
  for ((i = 0; i < length; i++)); do
    out+="${charset:RANDOM % ${#charset}:1}"
  done
  printf '%s' "$out"
}

fake_aws_key() {
  printf 'AKIA%s' "$(random_chars ABCDEFGHIJKLMNOPQRSTUVWXYZ234567 16)"
}

fake_github_pat() {
  printf 'ghp_%s' "$(random_chars ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789 36)"
}

write_secrets() {
  cat >"$1" <<EOF
export const awsAccessKeyId = '$(fake_aws_key)'
export const githubToken = '$(fake_github_pat)'
EOF
}

git_in() {
  local repo="$1"
  shift
  git -C "$repo" \
    -c user.name=gitleaks-test -c user.email=gitleaks-test@example.invalid \
    -c commit.gpgsign=false -c core.hooksPath=/dev/null "$@"
}

expect() {
  local name="$1" want="$2" report="$3"
  shift 3
  local got=0
  "$@" >"$work/$name.log" 2>&1 || got=$?
  if [ "$got" -ne "$want" ]; then
    echo "FAIL: $name (exit $got, want $want)"
    cat "$work/$name.log"
    failures=$((failures + 1))
    return
  fi
  if [ -n "$report" ]; then
    local rule
    for rule in aws-access-token github-pat; do
      if ! grep -q "\"RuleID\": \"$rule\"" "$report"; then
        echo "FAIL: $name (rule $rule not reported)"
        failures=$((failures + 1))
        return
      fi
    done
  fi
  echo "ok: $name"
}

scan() {
  "$GITLEAKS" --no-banner --log-level error "$@" --redact --exit-code 1
}

mkdir -p "$work/clean"
printf 'export const greeting = "hello"\n' >"$work/clean/index.ts"
expect dir-clean 0 "" scan dir "$work/clean"

mkdir -p "$work/leaky"
write_secrets "$work/leaky/config.ts"
expect dir-leak 1 "$work/dir-leak.json" \
  scan dir "$work/leaky" --report-format json --report-path "$work/dir-leak.json"

history="$work/history"
git init -q "$history"
write_secrets "$history/config.ts"
git_in "$history" add config.ts
git_in "$history" commit -q -m "add config"
git_in "$history" rm -q config.ts
git_in "$history" commit -q -m "remove config"
expect git-history-leak 1 "$work/git-history-leak.json" \
  scan git "$history" --report-format json --report-path "$work/git-history-leak.json"

staged="$work/staged"
git init -q "$staged"
printf 'export const greeting = "hello"\n' >"$staged/index.ts"
git_in "$staged" add index.ts
git_in "$staged" commit -q -m "init"
expect pre-commit-clean 0 "" scan git "$staged" --pre-commit --staged
write_secrets "$staged/config.ts"
git_in "$staged" add config.ts
expect pre-commit-leak 1 "$work/pre-commit-leak.json" \
  scan git "$staged" --pre-commit --staged --report-format json --report-path "$work/pre-commit-leak.json"

if [ "$failures" -gt 0 ]; then
  echo "$failures check(s) failed"
  exit 1
fi
echo "all gitleaks checks passed"
