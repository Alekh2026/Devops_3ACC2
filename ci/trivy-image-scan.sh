#!/bin/sh
# ---------------------------------------------------------------------------
# Container image security scan (Trivy), shared by both Jenkins pipelines.
#
#   ci/trivy-image-scan.sh <image:tag> <report-name>
#
# Scans OS packages, application libraries and leaked secrets inside the image,
# writes JSON + HTML reports and a one-line summary to security-reports/.
#
# Gate behaviour (environment):
#   SECURITY_GATE=report   (default) never fails the build, reports only
#   SECURITY_GATE=enforce  fails when findings of GATE_SEVERITY are present
#   GATE_SEVERITY=CRITICAL (default) or e.g. HIGH,CRITICAL
# Accepted risks can be listed, with a justification, in .trivyignore
# ---------------------------------------------------------------------------
set -eu

IMAGE="${1:?usage: trivy-image-scan.sh <image:tag> <report-name>}"
NAME="${2:?usage: trivy-image-scan.sh <image:tag> <report-name>}"
GATE="${SECURITY_GATE:-report}"
GATE_SEVERITY="${GATE_SEVERITY:-CRITICAL}"
OUT="security-reports"
IGNOREFILE=".trivyignore"

mkdir -p "$OUT"
export TRIVY_NO_PROGRESS=true
export TRIVY_TIMEOUT="${TRIVY_TIMEOUT:-15m}"   # first scans on a busy lab VM exceed the 5 min default

IGNORE_ARGS=""
[ -f "$IGNOREFILE" ] && IGNORE_ARGS="--ignorefile $IGNOREFILE"

echo "==> Trivy scan of $IMAGE (gate: $GATE, severity: $GATE_SEVERITY)"

# 1. Full scan, all severities, kept as the audit record
trivy image --quiet --scanners vuln,secret $IGNORE_ARGS \
      --format json --output "$OUT/$NAME-image.json" "$IMAGE"

# 2. Human-readable report, styled with an external stylesheet so Jenkins can display it
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
cp "$SCRIPT_DIR/trivy-report.css" "$OUT/trivy-report.css"
python3 "$SCRIPT_DIR/trivy-report.py" "$OUT/$NAME-image.json" "$OUT/$NAME-image.html" \
        "$OUT/$NAME-summary.txt" "$NAME" >/dev/null

# 3. Console summary: counts per severity, then the HIGH/CRITICAL table
python3 - "$OUT/$NAME-image.json" <<'PY'
import json, sys, collections
data = json.load(open(sys.argv[1]))
count = collections.Counter()
secrets = 0
for result in data.get("Results", []):
    for v in result.get("Vulnerabilities") or []:
        count[v["Severity"]] += 1
    secrets += len(result.get("Secrets") or [])
order = ["CRITICAL", "HIGH", "MEDIUM", "LOW", "UNKNOWN"]
print("Vulnerabilities: " + ", ".join(f"{s}={count.get(s, 0)}" for s in order) + f" | Secrets={secrets}")
PY
trivy convert --format table --severity HIGH,CRITICAL "$OUT/$NAME-image.json" || true

# 4. Gate
if [ "$GATE" = "enforce" ]; then
    if ! trivy image --quiet --skip-db-update --scanners vuln,secret $IGNORE_ARGS \
            --severity "$GATE_SEVERITY" --exit-code 1 --format table "$IMAGE" >/dev/null; then
        echo "SECURITY GATE FAILED: $GATE_SEVERITY findings in $IMAGE (see $OUT/$NAME-image.html)"
        exit 1
    fi
    echo "Security gate passed: no $GATE_SEVERITY findings."
else
    echo "Security gate in report mode: findings are recorded, the build continues."
fi
