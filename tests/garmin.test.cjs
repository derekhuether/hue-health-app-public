const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const script = fs.readFileSync(path.join(__dirname,'../app/src/main/assets/garmin.js'),'utf8');
const parse = vm.runInNewContext(script + '\nparseGarmin');

test('native date groups and combined CSV resolve to the same reading IDs', () => {
    const native = '\uFEFFTime,Weight,Change\r\n"Feb 3, 2024"\r\n12:05 AM,82.4 kg,--\r\n2:10 PM,82.3 kg,--';
    const flat = 'Date,Time,Weight (kg)\n2024-02-03,00:05,82.4\n2024-02-03,14:10,82.3';
    assert.deepEqual(parse(native), parse(flat));
});
test('retains identical readings and produces repeatable IDs', () => {
    const row = '2024-02-03,2:10 PM,180 lbs';
    const file = ['Date,Time,Weight',row,row,'2024-02-03,2:10 PM,181 lbs'].join('\n');
    const records = parse(file);
    assert.equal(records.length,3);
    assert.equal(new Set(records.map(r => r.id)).size,3);
    assert.deepEqual(records,parse(file));
});
test('rejects malformed rows without returning a partial import', () => {
    const header = 'Date,Time,Weight\n2024-02-29,12:00 PM,150 lbs\n';
    for (const bad of ['2024-02-31,12:00 PM,150 lbs','2024-02-29,25:00,150 lbs','2024-02-29,12:00 PM,150','"unterminated']) {
        assert.throws(() => parse(header + bad));
    }
});
