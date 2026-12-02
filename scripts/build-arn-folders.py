"""
Builds lib/data/arn-folders.json from the Helios BDM sheet (ARN -> RM / city / pincode).

Usage:  python3 scripts/build-arn-folders.py path/to/BDM_sheet.xlsx
Needs:  pip install openpyxl

Output: { "ARN-024216": [dealerName, rmName, city, pincode], ... }
Keys are the same ids the login produces (ARN- + digits, zero-padded to 6). If an ARN appears twice
the first row wins. RM/city spellings are tidied (trimmed, case-merged) so one RM = one folder.
"""
import collections, json, re, sys
import openpyxl

src = sys.argv[1]
rows = list(openpyxl.load_workbook(src, read_only=True).active.iter_rows(min_row=2, values_only=True))
clean = lambda v: ' '.join(str(v or '').split())

def canon(values, titlecase=False):
    """Most common spelling per case-insensitive value (city optionally Title Cased)."""
    groups = collections.defaultdict(collections.Counter)
    for v in values:
        groups[clean(v).lower()][clean(v)] += 1
    out = {}
    for k, c in groups.items():
        best = c.most_common(1)[0][0]
        out[k] = best.title() if titlecase else best
    return out

rm_c = canon(r[8] for r in rows)
city_c = canon((r[3] for r in rows), titlecase=True)

out, dupes = {}, 0
for r in rows:
    arn = clean(r[1]).upper()
    m = re.fullmatch(r'ARN-?(\d+)', arn)
    if not m:
        continue
    key = f'ARN-{m.group(1).zfill(6)}' if m.group(1).isdigit() else arn
    if key in out:
        dupes += 1
        continue
    out[key] = [clean(r[2]), rm_c[clean(r[8]).lower()], city_c[clean(r[3]).lower()], str(r[9] or '').strip()]

with open('lib/data/arn-folders.json', 'w') as f:
    json.dump(out, f, separators=(',', ':'), ensure_ascii=False)
print(f'{len(out)} ARNs, {len(set(v[1] for v in out.values()))} RMs, {dupes} duplicate rows skipped')
