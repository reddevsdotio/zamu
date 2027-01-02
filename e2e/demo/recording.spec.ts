// The demo recording at the top of the README and on zamu.dev: an agent takes a task with the `zamu` CLI, writes
// its plan and a note, checks the criteria and hands the task over, while the task page in the web app fills in.
// The commands are real. The spec runs the built CLI with claude-dev's key against the server of server.ts and
// prints what it answered, and the page above the terminal is the web app, loaded again after each command.
//
// It is drawn frame by frame, not filmed: the spec sets a state on the stage (stage.ts), takes a picture of it in
// a light and a dark browser, and says how long the frame stays. So a run takes the time the pictures take, and
// the recording is as long as the frames add up to. It writes demo-<theme>.gif and the last frame as
// demo-<theme>.png to docs/images (or DEMO_OUT_DIR), and fails when a recording passes 60 seconds or 10 MB.
//
// Run it with `pnpm demo:recording`. Under any other config there is no server, and the test is skipped.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, type FrameLocator, type Locator, type Page, test } from '@playwright/test';
import { createCli } from '../cli';
import { api, signInAs } from '../session';
import { repoRoot } from '../stack';
import { storeAdmin, storeWorkspace } from '../store/server';
import { stageHtml } from './stage';

const SIZE = { width: 1040, height: 800 };
const THEMES = ['light', 'dark'] as const;
const LIMIT = { seconds: 60, bytes: 10 * 1024 * 1024 };
const baseURL = process.env.DEMO_BASE_URL;
const agentKey = process.env.STORE_AGENT_KEY ?? '';
const outDir = resolve(repoRoot, process.env.DEMO_OUT_DIR ?? 'docs/images');

/** Where the agent works: the machine and the branch every change of the recording names. */
const AGENT = 'claude-dev';
const MACHINE = 'claude-dev-laptop';
const BRANCH = 'feat/receipts';

const TASK = {
  project: 'PAY',
  title: 'Email a receipt when a payout lands',
  description:
    'Merchants learn that a payout arrived from their bank statement. Send them a receipt when it lands.',
  priority: 'high',
  labels: ['payouts', 'email'],
  criteria: [
    'The merchant gets one email per payout, with the amount and the bank reference',
    'A payout that is retried sends no second email',
    "The email is in the merchant's language",
  ],
  doneItems: ['Tests and lint pass', 'Changelog has a line'],
};

const PLAN = [
  '1. Send the email from the job that marks a payout as paid.',
  '2. Store the send on the payout row, so a retry skips it.',
  "3. Pick the template by the merchant's language.",
].join('\n');
const NOTE = 'Templates added in English, Dutch and French. Replayed 40 payouts: 40 emails, none sent twice.';
const SUMMARY =
  'A merchant now gets a receipt by email when a payout lands, in their language, with the amount and the ' +
  'bank reference. A retried payout sends no second one.\n\n' +
  'Checked with the test suite and a replay of 40 payouts in the sandbox.';

/** One command of the recording. */
interface Step {
  args: (key: string) => string[];
  /** The file the command reads from stdin, as the terminal names it, and its text. */
  stdin?: { file: string; text: string };
  /** What the task page shows once the server has the change. */
  changed: (app: FrameLocator) => Locator;
  /** What the page scrolls to after the change, and how far under the top edge it lands. Without it: the top. */
  scrollTo?: { target: (app: FrameLocator) => Locator; gap: number };
  /** How long the result stays, in milliseconds. */
  hold: number;
}

const details = (app: FrameLocator, text: string | RegExp) => app.getByText(text).first();

const STEPS: Step[] = [
  {
    args: (key) => ['tasks', 'update', key, '--status', 'in_progress', '--plan', '-'],
    stdin: { file: 'plan.md', text: PLAN },
    changed: (app) => details(app, 'Pick the template by'),
    scrollTo: { target: (app) => app.getByText('Definition of done', { exact: true }), gap: 20 },
    hold: 2_400,
  },
  {
    args: (key) => ['notes', 'add', key, NOTE],
    changed: (app) => details(app, 'Templates added in English'),
    scrollTo: { target: (app) => app.getByText('Activity', { exact: true }), gap: 180 },
    hold: 2_400,
  },
  {
    args: (key) => [
      ...['tasks', 'update', key, '--check-ac', '1', '--check-ac', '2', '--check-ac', '3'],
      ...['--check-dod', '1', '--check-dod', '2'],
    ],
    changed: (app) => details(app, '3 of 3'),
    scrollTo: { target: (app) => app.getByText('Acceptance criteria', { exact: true }), gap: 20 },
    hold: 2_400,
  },
  {
    args: (key) => ['tasks', 'update', key, '--status', 'in_review', '--final-summary', '-'],
    stdin: { file: 'summary.md', text: SUMMARY },
    changed: (app) => details(app, 'A merchant now gets a receipt'),
    hold: 3_500,
  },
];

/** The command as a person would type it: arguments with a space in quotes, stdin as a redirect. */
function typed(args: string[], stdin?: { file: string }): string {
  const words = args.map((arg) => (/[\s"']/.test(arg) ? `"${arg.replace(/"/g, '\\"')}"` : arg));
  return ['zamu', ...words, ...(stdin ? ['<', stdin.file] : [])].join(' ');
}

interface Frames {
  /** One picture per frame and theme. */
  pictures: Record<(typeof THEMES)[number], Buffer[]>;
  /** How long each frame stays, in milliseconds. */
  delays: number[];
}

/** The frames as an animated GIF, with the sharp the site has for its own images. */
async function toGif(pictures: Buffer[], delays: number[]): Promise<Buffer> {
  const sharp = createRequire(join(repoRoot, 'apps', 'site', 'package.json'))('sharp') as (
    input: Buffer[],
    options: { join: { animated: boolean } },
  ) => {
    gif(options: Record<string, unknown>): { toBuffer(): Promise<Buffer> };
  };
  return sharp(pictures, { join: { animated: true } })
    .gif({ delay: delays, loop: 0, effort: 10, dither: 0, interFrameMaxError: 2 })
    .toBuffer();
}

test.skip(!baseURL, 'run with pnpm demo:recording');

test('the demo recording, light and dark', async ({ browser }) => {
  const pages = {} as Record<(typeof THEMES)[number], Page>;
  for (const colorScheme of THEMES) {
    const context = await browser.newContext({
      baseURL,
      viewport: SIZE,
      deviceScaleFactor: 1,
      colorScheme,
      locale: 'en-GB',
      timezoneId: 'UTC',
      reducedMotion: 'reduce',
    });
    pages[colorScheme] = await context.newPage();
    await pages[colorScheme].goto('/signin');
    await signInAs(pages[colorScheme], storeAdmin);
  }
  const each = <T>(run: (page: Page) => Promise<T>) => Promise.all(THEMES.map((theme) => run(pages[theme])));

  // Ana writes the task; the agent takes it from there.
  const ana = pages.light.context().request;
  const workspace = { workspace: storeWorkspace.slug };
  const members = await api<{ items: { id: string; name: string }[] }>(
    ana,
    'GET',
    '/members',
    undefined,
    workspace,
  );
  const agent = members.items.find((member) => member.name === AGENT);
  if (!agent) throw new Error(`the seed has no member ${AGENT}`);
  const { key } = await api<{ key: string }>(
    ana,
    'POST',
    '/tasks',
    { ...TASK, assignee: agent.id },
    workspace,
  );
  const path = `/w/${storeWorkspace.slug}/p/${TASK.project}/${key}`;

  // The agent's clone: zamu sends the branch checked out in the directory it runs in.
  const clone = mkdtempSync(join(tmpdir(), 'zamu-demo-'));
  execFileSync('git', ['init', '--quiet', '--initial-branch', BRANCH], { cwd: clone });
  const cli = createCli();

  const frames: Frames = { pictures: { light: [], dark: [] }, delays: [] };
  /** Takes the stage as it stands, as one frame that stays for `ms`. */
  const shoot = async (ms: number) => {
    const [light, dark] = await each((page) => page.screenshot({ animations: 'disabled', caret: 'hide' }));
    if (!light || !dark) throw new Error('a picture is missing');
    frames.pictures.light.push(light);
    frames.pictures.dark.push(dark);
    frames.delays.push(ms);
  };

  const rows: { command: boolean; text: string }[] = [{ command: true, text: '' }];
  const draw = () => each((page) => page.evaluate((lines) => window.drawTerminal(lines), rows));
  let top = 0;
  /** Waits for the app in the frame to be ready and puts its content column where it was. */
  const settle = (ready: (app: FrameLocator) => Locator) =>
    each(async (page) => {
      await expect(ready(page.frameLocator('iframe'))).toBeVisible();
      await page.waitForLoadState('networkidle');
      await page.frames()[1]?.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(300);
      await page.evaluate((at) => window.settleApp(at), top);
    });
  /** Scrolls the task page to `to` in a few frames, slowing down at the end. */
  const scroll = async (to: number) => {
    const from = top;
    if (to === from) return;
    const FRAMES = 9;
    for (let frame = 1; frame <= FRAMES; frame += 1) {
      top = Math.round(from + (to - from) * (1 - (1 - frame / FRAMES) ** 3));
      await each((page) => page.evaluate((at) => window.settleApp(at), top));
      await shoot(50);
    }
  };

  try {
    await each(async (page) => {
      await page.route('**/__demo', (route) =>
        route.fulfill({
          contentType: 'text/html',
          body: stageHtml(path, {
            browser: `zamu.northwind.dev${path}`,
            terminal: `${AGENT}@${MACHINE}: ~/payments (${BRANCH})`,
          }),
        }),
      );
      await page.goto('/__demo');
    });
    await settle((app) => app.getByRole('heading', { level: 1, name: TASK.title }));
    await draw();
    await shoot(1_500);

    for (const step of STEPS) {
      const args = step.args(key);
      const command = typed(args, step.stdin);
      const prompt = rows.at(-1);
      if (!prompt) throw new Error('the terminal has no prompt');
      for (let length = 3; length < command.length + 3; length += 3) {
        prompt.text = command.slice(0, length);
        await draw();
        await shoot(50);
      }
      await shoot(350);

      const result = cli.run(
        args,
        { ZAMU_URL: baseURL ?? '', ZAMU_KEY: agentKey, ZAMU_MACHINE: MACHINE },
        { cwd: clone, input: step.stdin?.text },
      );
      expect(result.code, result.stderr).toBe(0);
      const output = result.stdout.trimEnd().split('\n');
      rows.push(...output.map((text) => ({ command: false, text })), { command: true, text: '' });
      await draw();
      await shoot(700);

      await each((page) => page.evaluate(() => window.reloadApp()));
      await settle(step.changed);
      await shoot(900);
      const to = step.scrollTo
        ? await step.scrollTo
            .target(pages.light.frameLocator('iframe'))
            .evaluate((element, gap) => window.parent.scrollTopFor(element, gap), step.scrollTo.gap)
        : 0;
      await scroll(to);
      await shoot(step.hold);
    }
  } finally {
    cli.dispose();
    rmSync(clone, { recursive: true, force: true });
  }

  const seconds = frames.delays.reduce((sum, ms) => sum + ms, 0) / 1_000;
  expect(seconds, 'the length of the recording in seconds').toBeLessThan(LIMIT.seconds);
  mkdirSync(outDir, { recursive: true });
  for (const theme of THEMES) {
    const gif = await toGif(frames.pictures[theme], frames.delays);
    const file = join(outDir, `demo-${theme}.gif`);
    writeFileSync(file, gif);
    writeFileSync(join(outDir, `demo-${theme}.png`), frames.pictures[theme].at(-1) as Buffer);
    expect(statSync(file).size, `the size of ${file} in bytes`).toBeLessThan(LIMIT.bytes);
    console.log(
      `[demo] ${file}: ${frames.delays.length} frames, ${seconds.toFixed(1)} s, ` +
        `${(gif.length / 1024 / 1024).toFixed(1)} MB`,
    );
  }
});
