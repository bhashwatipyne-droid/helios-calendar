"""
Builds lib/data/arn-folders.json from the Helios BDM sheet (ARN -> RM / city / pincode).

Usage:  python3 scripts/build-arn-folders.py path/to/BDM_sheet.xlsx [path/to/address_sheet.xlsx]
        The optional second sheet (ARN_CODE, ADDRESS1-3 in columns 0, 2, 3, 4) only adds each ARN's address;
        RM / city / pincode always come from the first sheet so existing folders never move.
Needs:  pip install openpyxl

Output: { "ARN-24216": [dealerName, rmName, city, pincode, address], ... }
Keys are the same ids the login produces (ARN- + the digits as in the sheet, 4 to 6 digits, no padding). If an ARN appears twice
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

addr = {}
if len(sys.argv) > 2:
    for r in openpyxl.load_workbook(sys.argv[2], read_only=True).active.iter_rows(min_row=2, values_only=True):
        m = re.fullmatch(r'ARN-?(\d+)', clean(r[0]).upper())
        if m and f'ARN-{m.group(1)}' not in addr:
            addr[f'ARN-{m.group(1)}'] = ', '.join(p for p in (clean(r[2]), clean(r[3]), clean(r[4])) if p)

out, dupes = {}, 0
for r in rows:
    arn = clean(r[1]).upper()
    m = re.fullmatch(r'ARN-?(\d+)', arn)
    if not m:
        continue
    key = f'ARN-{m.group(1)}'
    if key in out:
        dupes += 1
        continue
    out[key] = [clean(r[2]), rm_c[clean(r[8]).lower()], city_c[clean(r[3]).lower()], str(r[9] or '').strip(), addr.get(key, '')]

with open('lib/data/arn-folders.json', 'w') as f:
    json.dump(out, f, separators=(',', ':'), ensure_ascii=False)
print(f'{len(out)} ARNs, {len(set(v[1] for v in out.values()))} RMs, {dupes} duplicate rows skipped')
