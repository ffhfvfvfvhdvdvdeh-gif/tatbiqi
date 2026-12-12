import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32, toCsv, toXlsx } from '../src/worker/analytics/xlsx.ts';

test('CSV: BOM, quoting, formula injection neutralised', () => {
  const csv = toCsv([
    ['الاسم', 'المجموع'],
    ['فاطمة، "الزهراء"', 120],
    ['=HYPERLINK("x")', -5],
    ['+212612345678', '@mention'],
  ]);
  assert.ok(csv.startsWith('\uFEFF'));
  assert.ok(csv.includes('"فاطمة، ""الزهراء"""') || csv.includes('فاطمة، ""الزهراء""'));
  assert.ok(csv.includes(`"'=HYPERLINK(""x"")"`));
  assert.ok(csv.includes(',-5'));
  assert.ok(csv.includes("\r\n+212612345678,'@mention"));
});

test('crc32 matches the standard value', () => {
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
});

test('XLSX is a valid zip with an RTL sheet that Python can read back', () => {
  const bytes = toXlsx('الطلبات', [
    ['رقم', 'الزبون', 'المجموع'],
    [1, 'فاطمة <&>', 120],
    [2, 'يوسف', 95.5],
  ]);
  assert.equal(bytes[0], 0x50); // "PK"
  assert.equal(bytes[1], 0x4b);
  const dir = mkdtempSync(join(tmpdir(), 'xlsx-'));
  const file = join(dir, 'test.xlsx');
  writeFileSync(file, bytes);
  const py = `
import zipfile, sys, re
z = zipfile.ZipFile(sys.argv[1])
assert z.testzip() is None
names = set(z.namelist())
assert {'[Content_Types].xml','xl/workbook.xml','xl/worksheets/sheet1.xml'} <= names, names
sheet = z.read('xl/worksheets/sheet1.xml').decode()
assert 'rightToLeft="1"' in sheet
assert 'فاطمة &lt;&amp;&gt;' in sheet
assert '<v>95.5</v>' in sheet
print('ok')
`;
  const out = execFileSync('python3', ['-c', py, file], { encoding: 'utf8' });
  assert.equal(out.trim(), 'ok');
});
