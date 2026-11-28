#!/usr/bin/env python3
"""
Turns a Trivy JSON report into a self-contained HTML page that Jenkins can display.

Jenkins serves archived artifacts with a strict Content-Security-Policy (no inline
styles, no scripts), so the page uses an external stylesheet (trivy-report.css,
copied next to it) and plain HTML only.

usage: trivy-report.py <report.json> <output.html> <summary.txt> <title>
"""
import html
import json
import sys
from collections import Counter
from datetime import datetime, timezone

SEVERITIES = ["CRITICAL", "HIGH", "MEDIUM", "LOW", "UNKNOWN"]


def esc(value):
    return html.escape(str(value if value is not None else ""))


def main(src, dst, summary_path, title):
    data = json.load(open(src))
    image = data.get("ArtifactName", "?")
    created = data.get("CreatedAt", "")[:19].replace("T", " ")
    os_info = data.get("Metadata", {}).get("OS", {})
    os_name = f'{os_info.get("Family", "")} {os_info.get("Name", "")}'.strip() or "n/a"

    vulns, secrets = [], []
    for result in data.get("Results", []):
        target = result.get("Target", "")
        kind = result.get("Type", result.get("Class", ""))
        for v in result.get("Vulnerabilities") or []:
            vulns.append((target, kind, v))
        for s in result.get("Secrets") or []:
            secrets.append((target, s))

    counts = Counter(v["Severity"] for _, _, v in vulns)
    fixable = sum(1 for _, _, v in vulns if v.get("FixedVersion"))
    order = {s: i for i, s in enumerate(SEVERITIES)}
    vulns.sort(key=lambda x: (order.get(x[2]["Severity"], 9), x[2].get("PkgName", "")))

    # one-line summary for the Jenkins build description
    summary = "Trivy: " + " · ".join(f"{s} {counts.get(s, 0)}" for s in SEVERITIES[:4]) + f" · secrets {len(secrets)}"
    open(summary_path, "w").write(summary + "\n")

    cards = "".join(
        f'<div class="card sev-{s.lower()}"><span class="num">{counts.get(s, 0)}</span><span class="lbl">{s}</span></div>'
        for s in SEVERITIES
    )
    cards += f'<div class="card sev-secret"><span class="num">{len(secrets)}</span><span class="lbl">SECRETS</span></div>'

    rows = []
    for target, kind, v in vulns:
        sev = v["Severity"]
        vid = esc(v["VulnerabilityID"])
        url = v.get("PrimaryURL") or f"https://avd.aquasec.com/nvd/{v['VulnerabilityID'].lower()}"
        fixed = v.get("FixedVersion")
        fixed_html = f'<code class="fix">{esc(fixed)}</code>' if fixed else '<span class="muted">no fix yet</span>'
        title_text = v.get("Title") or v.get("Description", "")[:140]
        rows.append(
            "<tr>"
            f'<td><span class="badge sev-{sev.lower()}">{sev}</span></td>'
            f'<td><a href="{esc(url)}" target="_blank" rel="noopener">{vid}</a></td>'
            f'<td><strong>{esc(v.get("PkgName"))}</strong><div class="muted">{esc(kind)}</div></td>'
            f'<td><code>{esc(v.get("InstalledVersion"))}</code></td>'
            f"<td>{fixed_html}</td>"
            f"<td>{esc(title_text)}</td>"
            f'<td class="muted small">{esc(target)}</td>'
            "</tr>"
        )
    vuln_table = (
        "<table><thead><tr><th>Severity</th><th>CVE</th><th>Package</th><th>Installed</th>"
        "<th>Fixed in</th><th>Title</th><th>Found in</th></tr></thead><tbody>"
        + "".join(rows)
        + "</tbody></table>"
        if rows
        else '<p class="ok">No vulnerabilities found.</p>'
    )

    secret_rows = "".join(
        f'<tr><td><span class="badge sev-{s.get("Severity", "unknown").lower()}">{esc(s.get("Severity"))}</span></td>'
        f'<td>{esc(s.get("RuleID"))}</td><td>{esc(s.get("Title"))}</td><td class="small">{esc(t)}</td>'
        f'<td>{esc(s.get("StartLine"))}</td></tr>'
        for t, s in secrets
    )
    secret_table = (
        "<table><thead><tr><th>Severity</th><th>Rule</th><th>Title</th><th>File</th><th>Line</th></tr></thead><tbody>"
        + secret_rows
        + "</tbody></table>"
        if secret_rows
        else '<p class="ok">No secrets found in the image layers.</p>'
    )

    page = f"""<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<title>{esc(title)} - Trivy report</title>
<link rel="stylesheet" href="trivy-report.css">
</head><body>
<header>
  <h1>{esc(title)} <span class="muted">image security report</span></h1>
  <dl>
    <dt>Image</dt><dd><code>{esc(image)}</code></dd>
    <dt>Base OS</dt><dd>{esc(os_name)}</dd>
    <dt>Scanned</dt><dd>{esc(created)} UTC</dd>
    <dt>Fixable</dt><dd>{fixable} of {len(vulns)} vulnerabilities have a fixed version</dd>
  </dl>
</header>
<section class="cards">{cards}</section>
<section><h2>Vulnerabilities ({len(vulns)})</h2>{vuln_table}</section>
<section><h2>Secrets ({len(secrets)})</h2>{secret_table}</section>
<footer>Generated {datetime.now(timezone.utc):%Y-%m-%d %H:%M} UTC by ci/trivy-report.py · full data in the JSON report next to this page</footer>
</body></html>
"""
    open(dst, "w").write(page)
    print(summary)


if __name__ == "__main__":
    if len(sys.argv) != 5:
        sys.exit(__doc__)
    main(*sys.argv[1:])
