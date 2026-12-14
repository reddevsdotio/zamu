// Names agents guess for commands and flags. A few of them work as aliases (aliasFlags, and .alias()
// in main.ts). The rest get an answer from the map below when Commander finds no name close enough, or
// would find the wrong one: the flag or the command that does the job.
import { Command } from 'commander';

/**
 * Unknown commands, by their path without `zamu`, and what to run instead. Printed as
 * "(Did you mean <value>?)", before Commander's own guess. Add a line here for a new one.
 */
export const COMMAND_GUESSES: Record<string, string> = {
  'tasks comment': 'zamu comments add KEY "text"',
  'tasks comments': 'zamu comments list KEY',
  'tasks note': 'zamu notes add KEY "text"',
  'tasks notes': 'zamu tasks show KEY --section notes',
  'tasks add': 'zamu tasks create "Title"',
  'tasks new': 'zamu tasks create "Title"',
  'tasks edit': 'zamu tasks update KEY',
  'tasks set': 'zamu tasks update KEY',
  'tasks delete': 'zamu tasks archive KEY',
  'tasks remove': 'zamu tasks archive KEY',
  'tasks unarchive': 'zamu tasks restore KEY',
  'tasks search': 'zamu search "text"',
  'tasks find': 'zamu search "text"',
  'tasks import': 'zamu tasks create --from FILE',
  'projects add': 'zamu projects create KEY "Name"',
  'projects new': 'zamu projects create KEY "Name"',
  'projects link': 'zamu link --project KEY',
  'projects remove': 'zamu projects delete KEY --confirm KEY',
  'backlog check': 'zamu backlog export --check',
  'comments create': 'zamu comments add KEY "text"',
  'notes create': 'zamu notes add KEY "text"',
  'notes list': 'zamu tasks show KEY --section notes',
  'inbox list': 'zamu inbox',
  'queue list': 'zamu queue',
};

/** Unknown flags of both tasks create and tasks update. */
const TASK_FLAG_GUESSES: Record<string, string> = {
  '--comment': 'zamu comments add KEY "text"',
  '--note': '--append-notes',
  '--add-note': '--append-notes',
  '--add-notes': '--append-notes',
  '--implementation-notes': '--append-notes',
  '--criteria': '--ac',
  '--criterion': '--ac',
  '--acceptance-criteria': '--ac',
  '--add-ac': '--ac',
  '--done-item': '--dod',
  '--definition-of-done': '--dod',
  '--add-dod': '--dod',
  '--desc': '--description',
  '--name': '--title',
  '--owner': '--assignee',
  '--due-date': '--due',
  '--deadline': '--due',
  '--tag': '--label',
  '--tags': '--label',
  '--sprint': '--cycle',
  '--epic': '--milestone',
  '--dep': '--blocked-by',
  '--depends-on': '--blocked-by',
  '--blocks': 'zamu tasks update OTHER-KEY --blocked-by KEY',
  '--pr': 'zamu pr link KEY URL',
  // The short flags of the Backlog.md CLI.
  '-a': '--assignee',
  '-d': '--description',
  '-l': '--label',
  '-s': '--status',
  '-t': '--title',
};

/** Unknown flags by command path, then flag, as COMMAND_GUESSES. A value is a flag or a command. */
export const FLAG_GUESSES: Record<string, Record<string, string>> = {
  'projects create': {
    '--key': 'zamu projects create KEY "Name"',
    '--name': 'zamu projects create KEY "Name"',
    '--desc': '--description',
    '--repo': '--repository',
    '--url': '--repository',
    '--remote': 'zamu projects create KEY "Name" --link',
  },
  'tasks list': {
    '--query': '--search',
    '--text': '--search',
    '--grep': '--search',
  },
  'tasks create': {
    ...TASK_FLAG_GUESSES,
    '--file': '--from',
    '--batch': '--from',
    '--wave': 'zamu tasks update KEY --wave N, once the task exists',
    '--check-again': 'zamu tasks update KEY --check-again DAY --reason "text", once the task exists',
    '--summary': 'zamu tasks update KEY --final-summary "text", when the work is done',
    '--final-summary': 'zamu tasks update KEY --final-summary "text", when the work is done',
  },
  'tasks update': {
    ...TASK_FLAG_GUESSES,
    '--summary': '--final-summary',
    '--check': '--check-ac or --check-dod',
    '--uncheck': '--uncheck-ac or --uncheck-dod',
    '--waive': '--waive-ac or --waive-dod',
    '--remove-blocker': '--unblock',
    '--follow-up': '--check-again',
  },
};

/** Commander's own handlers. Its typings leave them out; m10.test.ts covers the overrides. */
const commander = Command.prototype as unknown as {
  unknownOption(this: Command, flag: string): never;
  unknownCommand(this: Command): never;
  _excessArguments(this: Command, received: string[]): void;
};

/** A Command that answers known wrong guesses. Subcommands made with .command() are of this class too. */
export class ZamuCommand extends Command {
  override createCommand(name?: string): Command {
    return new ZamuCommand(name);
  }

  /** "tasks update": this command and its parents, without the program. */
  #path(): string {
    const names: string[] = [];
    for (let command: Command | null = this; command?.parent; command = command.parent) {
      names.unshift(command.name());
    }
    return names.join(' ');
  }

  /** Called by Commander with the flag as typed, so `--titel=x` is looked up as `--titel`. */
  unknownOption(typed: string): never {
    const flag = typed.startsWith('--') ? (typed.split('=')[0] as string) : typed;
    const guess = FLAG_GUESSES[this.#path()]?.[flag];
    if (guess === undefined) return commander.unknownOption.call(this, flag);
    return this.error(`error: unknown option '${flag}'\n(Did you mean ${guess}?)`, {
      code: 'commander.unknownOption',
    });
  }

  /** Called by Commander; the unknown name is the first argument. */
  unknownCommand(): never {
    const name = this.args[0] ?? '';
    const guess = COMMAND_GUESSES[`${this.#path()} ${name}`.trim()];
    if (guess === undefined) return commander.unknownCommand.call(this);
    return this.error(`error: unknown command '${name}'\n(Did you mean ${guess}?)`, {
      code: 'commander.unknownCommand',
    });
  }

  /**
   * zamu inbox and zamu queue run by themselves and have subcommands, so Commander counts a mistyped
   * subcommand as an argument too many. Here it is an unknown command.
   */
  _excessArguments(received: string[]): void {
    if (this.commands.length && this.registeredArguments.length === 0) this.unknownCommand();
    commander._excessArguments.call(this, received);
  }
}

/**
 * Makes `aliases` work as other spellings of `flag`, which is declared already. They share its value, so
 * `--label a --add-label b` collects both, and they stay out of the help.
 */
export function aliasFlags<C extends Command>(command: C, flag: string, ...aliases: string[]): C {
  const target = command.options.find((option) => option.long === flag);
  if (!target) throw new Error(`aliasFlags: ${command.name()} has no ${flag}`);
  for (const alias of aliases) {
    const option = command.createOption(target.flags.replace(flag, alias), target.description).hideHelp();
    if (target.parseArg) option.argParser(target.parseArg);
    option.attributeName = () => target.attributeName();
    command.addOption(option);
  }
  return command;
}
