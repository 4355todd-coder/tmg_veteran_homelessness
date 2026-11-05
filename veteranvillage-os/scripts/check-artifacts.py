"""Record actual syntax, schema regeneration and baseline integrity checks."""
from pathlib import Path
import subprocess, hashlib, json
root = Path(__file__).resolve().parents[1]
checks = []
modules = sorted(root.glob('src/*.mjs')) + sorted(root.glob('scripts/*.mjs')) + sorted(root.glob('test/*.mjs'))
for module in modules:
    subprocess.run(['node', '--check', str(module)], check=True, cwd=root, capture_output=True)
checks.append({'check': 'JavaScript syntax', 'status': 'PASS', 'modules': len(modules)})
subprocess.run(['python', 'scripts/generate-schema.py', '--check'], check=True, cwd=root)
checks.append({'check': 'Schema regeneration byte-for-byte', 'status': 'PASS'})
baseline = (root/'baseline/VeteranVillage-OS-v1.2.0-corrected-build-sheet.json').read_bytes()
assert len(baseline) == 48551 and hashlib.sha256(baseline).hexdigest() == 'a9bb873b5213592e3023c968b37952c5f40cc75048cc611096165e7f5b0c5723'
checks.append({'check': 'Authoritative baseline hash and size', 'status': 'PASS'})
original = root.parent.parent/'VeteranVillage-OS-v1.2.0-corrected-build-sheet.json'
if original.exists():
    assert baseline == original.read_bytes()
    checks.append({'check': 'Original and development baseline byte equality', 'status': 'PASS'})
(root/'evidence/supplemental-checks.json').write_bytes((json.dumps(checks, indent=2)+'\n').encode('utf-8'))
print(json.dumps(checks, indent=2))
