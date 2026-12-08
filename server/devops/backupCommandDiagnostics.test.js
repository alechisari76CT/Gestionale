import assert from 'node:assert/strict';
import test from 'node:test';
import { runCommand } from './backupService.js';

test('command diagnostics retain stdout, stderr, exit code and signal details', async () => {
  await assert.rejects(
    runCommand(process.execPath, [
      '-e',
      "process.stdout.write('validation stdout'); process.stderr.write('validation stderr'); process.exit(17);",
    ]),
    (error) => {
      assert.equal(error.exitCode, 17);
      assert.equal(error.signal, null);
      assert.equal(error.stdout, 'validation stdout');
      assert.equal(error.stderr, 'validation stderr');
      assert.equal(error.command, process.execPath);
      return true;
    },
  );
});

