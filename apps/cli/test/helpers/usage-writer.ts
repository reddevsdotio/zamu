// Runs zamu COUNT times against a server that records usage but never takes a report, so every report
// stays in usage.json. The usage report test starts two of these at once to check that two processes
// lose none.
// Usage: node --import tsx usage-writer.ts <count> <label>; HOME and XDG_STATE_HOME pick the file.
import { problem } from '@zamu/contracts';
import type { CliIo } from '../../src/io';
import { main } from '../../src/main';

const [count = '1', label = 'writer'] = process.argv.slice(2);

const io: CliIo = {
  stdout: () => {},
  stderr: () => {},
  readStdin: async () => '',
  env: {
    ZAMU_URL: 'http://zamu.test',
    ZAMU_KEY: 'zamu_live_test',
    ZAMU_MACHINE: label,
    XDG_STATE_HOME: process.env.XDG_STATE_HOME,
  },
  homeDir: process.env.HOME ?? '/',
  cwd: process.env.HOME ?? '/',
  isTTY: false,
  fetch: async (request) => {
    if (request.url.endsWith('/usage/cli')) throw new TypeError('fetch failed');
    return Response.json(problem('NOT_FOUND', 'No such task'), {
      status: 404,
      headers: { 'x-zamu-usage': 'on', 'content-type': 'application/problem+json' },
    });
  },
};

for (let i = 1; i <= Number(count); i++) {
  const code = await main(['tasks', 'show', `PAY-${i}`], io);
  if (code !== 3) {
    process.stderr.write(`tasks show exited ${code}\n`);
    process.exit(1);
  }
}
