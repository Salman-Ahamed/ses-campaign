import { parseCli, USAGE, VERSION } from './campaign.ts';
import { run } from './run.ts';

let cli: ReturnType<typeof parseCli> | undefined;
try {
  cli = parseCli(process.argv.slice(2));
} catch (err) {
  console.error(`${(err as Error).message}\n${USAGE}`);
  process.exitCode = 1;
}

if (cli?.help) {
  console.log(USAGE);
} else if (cli?.version) {
  console.log(VERSION);
} else if (cli) {
  try {
    process.exitCode = await run(cli);
  } catch (err) {
    console.error(`Stopped: ${(err as Error).message}`);
    process.exitCode = 1;
  }
}
