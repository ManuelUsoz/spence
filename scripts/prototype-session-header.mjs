// Throwaway preview server for the Session Panel header design decision.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';

const file = new URL(
  '../src/app/features/session/session-header-prototype/index.html',
  import.meta.url,
);
createServer(async (_request, response) => {
  response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  response.end(await readFile(file));
}).listen(4320, '127.0.0.1', () =>
  process.stdout.write('Session header prototype: http://127.0.0.1:4320/?variant=A\n'),
);
