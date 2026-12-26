/** The Claude Desktop plugin's program: the worker and Node.js in one executable, for machines with
 * no Node.js 22 or newer (devtools' docs/plugin-programs.md). The launcher names the entry point first. */
import { runProgramRole } from '@dev-mainsequence/devtools';
import { main } from './claudeRunner';

if (!runProgramRole()) {
  const entry = process.argv.splice(2, 1)[0];
  if (entry === 'claudeRunner') void main();
  else { process.stderr.write(`MainSequence has no entry point named ${entry}.\n`); process.exitCode = 2; }
}
