// What was typed, as Commander understood it: the command, the flags it was given and its arguments.
// The usage report (M11) needs that for every run, also for one that ends in a usage error or in the
// help, where no action runs. Commander is asked while it parses instead of reading argv a second time,
// so a flag's value can't be mistaken for a flag or an argument.
import { TaskKeyInput } from '@zamu/contracts';
import { Command, type ParseOptionsResult } from 'commander';

export interface Invocation {
  /** The deepest command reached; null before parsing. */
  command: RecordedCommand | null;
  /** Long names of the flags recognised, as given (--add-label stays --add-label), without values. */
  flags: string[];
  /** The arguments of `command`, up to the first flag Commander doesn't know. */
  operands: string[];
  /** The command or flag (without its dashes) the run stopped on, exactly as typed. */
  unknown: string | null;
}

/** A Command is an EventEmitter; Commander's typings leave emit out. */
const events = Command.prototype as unknown as {
  emit(this: Command, event: string | symbol, ...args: unknown[]): boolean;
};

/** A Command that records the invocation on the program it belongs to. */
export class RecordedCommand extends Command {
  readonly #own: Invocation = { command: null, flags: [], operands: [], unknown: null };

  /** The record of the whole run, shared by every command of the program. */
  get invocation(): Invocation {
    return this.parent instanceof RecordedCommand ? this.parent.invocation : this.#own;
  }

  /** "tasks update": this command and its parents by their real names, without the program. */
  path(): string {
    const names: string[] = [];
    for (let command: Command | null = this; command?.parent; command = command.parent) {
      names.unshift(command.name());
    }
    return names.join(' ');
  }

  /** Called for the program, then for each subcommand on the way down. */
  override parseOptions(argv: string[]): ParseOptionsResult {
    const run = this.invocation;
    // The first argument of the parent named this command.
    run.operands = run.command ? run.operands.slice(1) : [];
    run.command = this;
    const parsed = super.parseOptions(argv);
    run.operands = [...run.operands, ...parsed.operands];
    return parsed;
  }

  /** Commander emits option:<long name> with the value for each flag it recognises. */
  emit(event: string | symbol, ...args: unknown[]): boolean {
    if (typeof event === 'string' && event.startsWith('option:')) {
      const flag = `--${event.slice('option:'.length)}`;
      const { flags } = this.invocation;
      if (!flags.includes(flag)) flags.push(flag);
    }
    return events.emit.call(this, event, ...args);
  }
}

/** "tasks update", "help" for zamu help, "zamu" for a run without a command. */
export function commandPath({ command, operands }: Invocation): string {
  if (!command) return 'zamu';
  const help = command.commands.length > 0 && operands[0] === 'help' ? ['help'] : [];
  return [command.path(), ...help].filter(Boolean).join(' ') || 'zamu';
}

/**
 * The task named where the command declares a <TASK-KEY> argument, the first of several. Text that only
 * looks like a key (zamu search PAY-12) is not one.
 */
export function taskArgument({ command, operands }: Invocation): string | null {
  const index = command?.registeredArguments.findIndex((argument) => argument.name() === 'TASK-KEY') ?? -1;
  return TaskKeyInput.safeParse(operands[index]?.split(',')[0]).data ?? null;
}
