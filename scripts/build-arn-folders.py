"""
Builds lib/data/arn-folders.json from the Helios BDM sheet (ARN -> RM / city / pincode).

Usage:  python3 scripts/build-arn-folders.py path/to/BDM_sheet.xlsb
Needs:  pip install openpyxl pyxlsb

Output: { "ARN-24216": [dealerName, rmName, city, pincode, address], ... }
Keys are the same ids the login produces (ARN- + the digits as in the sheet, 4 to 6 digits, no padding). If an ARN appears twice
the first row wins. ARNs no longer in the sheet keep their old entry. RM/city spellings are tidied (trimmed, case-merged) so one RM = one folder.
"""
import collections, json, re, sys
import openpyxl

src = sys.argv[1]


def cell(v):
    return ' '.join(str(int(v) if isinstance(v, float) and v.is_integer() else (v if v is not None else '')).split())


def read(path):
    """Rows of the first sheet, header included. Takes .xlsx or .xlsb (pip install pyxlsb)."""
    if path.lower().endswith('.xlsb'):
        from pyxlsb import open_workbook
        with open_workbook(path) as wb, wb.get_sheet(1) as s:
            return [[c.v for c in r] for r in s.rows()]
    return list(openpyxl.load_workbook(path, read_only=True).active.iter_rows(values_only=True))


# Columns are found by their header, since the BDM sheet's layout changes between versions.
table = read(src)
head = {cell(h).upper(): i for i, h in enumerate(table[0])}
col = lambda *names: next(head[n] for n in names if n in head)
ARN, NAME, CITY, RM, PIN = col('ARN_CODE'), col('BROK_DLR_NAME'), col('CITY'), col('HELIOS RM NAME'), col('PINCODE')
A1, A2, A3 = col('ADDRESS1'), col('ADDRESS2'), col('ADDRESS3')
rows = table[1:]
clean = cell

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

rm_c = canon(r[RM] for r in rows)
city_c = canon((r[CITY] for r in rows), titlecase=True)

# ARNs that have dropped out of the sheet keep their last known place, so their folders don't become "Unmapped".
try:
    with open('lib/data/arn-folders.json') as f:
        previous = json.load(f)
except FileNotFoundError:
    previous = {}

out, dupes = {}, 0
for r in rows:
    m = re.fullmatch(r'ARN-?(\d+)', clean(r[ARN]).upper())
    if not m:
        continue
    key = f'ARN-{m.group(1)}'
    if key in out:
        dupes += 1
        continue
    address = ', '.join(p for p in (clean(r[A1]), clean(r[A2]), clean(r[A3])) if p)
    out[key] = [clean(r[NAME]), rm_c[clean(r[RM]).lower()], city_c[clean(r[CITY]).lower()], clean(r[PIN]), address]
kept = 0
for key, value in previous.items():
    if key not in out:
        out[key] = value
        kept += 1

with open('lib/data/arn-folders.json', 'w') as f:
    json.dump(out, f, separators=(',', ':'), ensure_ascii=False)
print(f'{kept} kept from before; {len(out)} ARNs, {len(set(v[1] for v in out.values()))} RMs, {dupes} duplicate rows skipped')
