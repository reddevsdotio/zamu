// Settings › Servers (M9 frames 055–059, 061–065): the saved servers in shortcut order, each with its
// address, the Active pill, the version its /api/healthz reports and its ⌘ number. A row's menu renames it
// in place (↵ saves, Esc cancels), copies its address or removes it after a confirm (⌘↵ removes, Esc
// cancels). The last row adds a server: the address is checked before it is saved, and the new server
// joins the list without taking over the window.

import type { DesktopServer } from '@zamu/contracts/desktop';
import { type FormEvent, type KeyboardEvent, useEffect, useRef, useState } from 'react';
import { TextField as AriaTextField, Form, Input, MenuTrigger } from 'react-aria-components';
import { Button } from '~/ui/Button';
import { copyText } from '~/ui/CodeBlock';
import { cn } from '~/ui/cn';
import { ConfirmBody, Dialog, DialogFooter, Modal } from '~/ui/Dialog';
import { inputBase } from '~/ui/Field';
import { PlusGlyph } from '~/ui/Glyphs';
import { ProjectTile } from '~/ui/layout/ProjectTile';
import { Menu, MenuItem, MenuSeparator } from '~/ui/Menu';
import { Pill } from '~/ui/Pill';
import { useModEnter } from '~/ui/useHotkeys';
import { useApp } from '../app-context';
import { checkFailureText, displayAddress, modKey, typedHost } from '../format';
import { PageText, SectionTitle, StatusLine } from '../parts';

export interface ServersSectionProps {
  servers: DesktopServer[] | undefined;
  failed: boolean;
  reload: () => Promise<void>;
}

export function ServersSection({ servers, failed, reload }: ServersSectionProps) {
  const { api } = useApp();
  const versions = useServerVersions(servers);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [removing, setRemoving] = useState<DesktopServer | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const rename = async (server: DesktopServer, name: string) => {
    setRenaming(null);
    const trimmed = name.trim();
    if (trimmed === '' || trimmed === server.name) return;
    try {
      await api.renameServer(server.id, trimmed);
      setNotice(null);
    } catch {
      setNotice('The name couldn’t be saved. Try again.');
    }
    await reload();
  };

  const act = (server: DesktopServer, action: string) => {
    if (action === 'rename') setRenaming(server.id);
    else if (action === 'copy') void copyText(server.url);
    else if (action === 'remove') setRemoving(server);
  };

  return (
    <>
      <SectionTitle>Servers</SectionTitle>
      <PageText>
        The app shows one server at a time. Switch with {modKey(api.platform, '1')} to{' '}
        {modKey(api.platform, '9')}, or from your person menu.
      </PageText>
      {failed ? <StatusLine tone="warn">The servers couldn’t be loaded. Reopen this page.</StatusLine> : null}
      {notice ? <StatusLine tone="warn">{notice}</StatusLine> : null}
      <section aria-label="Saved servers" className="rounded-md border border-line-soft bg-surface">
        <ul className="m-0 list-none p-0">
          {(servers ?? []).map((server) => (
            <ServerRow
              key={server.id}
              server={server}
              version={versions[server.id]}
              isRenaming={renaming === server.id}
              onRename={(name) => void rename(server, name)}
              onCancelRename={() => setRenaming(null)}
              onAction={(action) => act(server, action)}
            />
          ))}
        </ul>
        <AddServerRow onAdded={reload} />
      </section>
      <p className="m-0 text-xs text-fg-3">
        Removing a server signs you out of it on this computer. Its data stays on the server.
      </p>
      <RemoveDialog
        server={removing}
        onClose={() => setRemoving(null)}
        onRemoved={async () => {
          setRemoving(null);
          await reload();
        }}
      />
    </>
  );
}

/** Each saved server's version, read from its /api/healthz once per address. */
function useServerVersions(servers: DesktopServer[] | undefined): Record<string, string | null> {
  const { api } = useApp();
  const [versions, setVersions] = useState<Record<string, string | null>>({});
  const key = (servers ?? []).map((server) => `${server.id}=${server.url}`).join(' ');
  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` stands for the ids and addresses
  useEffect(() => {
    let live = true;
    for (const server of servers ?? []) {
      api.checkServer(server.url).then(
        (result) => {
          if (live) setVersions((all) => ({ ...all, [server.id]: result.version ?? null }));
        },
        () => {
          if (live) setVersions((all) => ({ ...all, [server.id]: null }));
        },
      );
    }
    return () => {
      live = false;
    };
  }, [key, api]);
  return versions;
}

const ROW =
  'relative grid min-h-13.5 grid-cols-[22px_minmax(0,1fr)_auto_auto] items-center gap-3 border-b border-line-soft py-2 pr-2.5 pl-3.5';

function ServerRow({
  server,
  version,
  isRenaming,
  onRename,
  onCancelRename,
  onAction,
}: {
  server: DesktopServer;
  version: string | null | undefined;
  isRenaming: boolean;
  onRename: (name: string) => void;
  onCancelRename: () => void;
  onAction: (action: string) => void;
}) {
  const { api } = useApp();
  const meta = [version, server.shortcut ? modKey(api.platform, String(server.shortcut)) : null]
    .filter(Boolean)
    .join(' · ');
  return (
    <li className={cn(ROW, isRenaming && 'bg-bg-grp')} aria-label={server.name}>
      <ProjectTile projectKey={server.name} name={server.name} className="size-5.5" />
      {isRenaming ? (
        <RenameField name={server.name} onSave={onRename} onCancel={onCancelRename} />
      ) : (
        <span className="flex min-w-0 flex-col gap-0.5">
          <b className="truncate font-semibold">{server.name}</b>
          <span className="truncate font-mono text-xs text-fg-3">{displayAddress(server.url)}</span>
        </span>
      )}
      <span className="flex items-center gap-2 text-xs whitespace-nowrap text-fg-3 tabular-nums">
        {server.active ? <Pill tone="ok">Active</Pill> : null}
        {meta}
      </span>
      <MenuTrigger>
        <Button variant="quiet" size="sm" iconOnly aria-label={`Actions for ${server.name}`}>
          <span aria-hidden>⋯</span>
        </Button>
        <Menu onAction={(key) => onAction(String(key))} placement="bottom end" className="w-50">
          <MenuItem id="rename">Rename</MenuItem>
          <MenuItem id="copy">Copy address</MenuItem>
          <MenuSeparator />
          <MenuItem id="remove" tone="danger">
            Remove
          </MenuItem>
        </Menu>
      </MenuTrigger>
    </li>
  );
}

function RenameField({
  name,
  onSave,
  onCancel,
}: {
  name: string;
  onSave: (name: string) => void;
  onCancel: () => void;
}) {
  const [value, setValue] = useState(name);
  // A ref, not state: Esc unmounts the field and its blur arrives before a re-render.
  const done = useRef(false);
  const finish = (save: boolean) => {
    if (done.current) return;
    done.current = true;
    if (save) onSave(value);
    else onCancel();
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      finish(true);
    } else if (event.key === 'Escape') {
      // Esc cancels the rename here; it must not also leave the settings page.
      event.preventDefault();
      event.stopPropagation();
      finish(false);
    }
  };
  return (
    <AriaTextField aria-label="Server name" value={value} onChange={setValue} maxLength={80} autoFocus>
      <Input
        className={cn(inputBase, 'h-7.5')}
        onKeyDown={onKeyDown}
        onBlur={() => finish(true)}
        onFocus={(event) => event.currentTarget.select()}
      />
    </AriaTextField>
  );
}

function AddServerRow({ onAdded }: { onAdded: () => Promise<void> }) {
  const { api } = useApp();
  const [open, setOpen] = useState(false);
  const [address, setAddress] = useState('');
  const [checking, setChecking] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const close = () => {
    setOpen(false);
    setAddress('');
    setMessage(null);
    setChecking(false);
  };

  const submit = async (event?: FormEvent) => {
    event?.preventDefault();
    if (checking) return;
    const typed = address.trim();
    if (typed === '') return;
    setChecking(true);
    setMessage(null);
    try {
      const result = await api.checkServer(typed);
      if (!result.ok) {
        setMessage(checkFailureText(result.reason, typedHost(typed), result.version));
        setChecking(false);
        return;
      }
      await api.addServer({ url: result.url });
      close();
      await onAdded();
    } catch {
      setMessage('That didn’t work. Try again.');
      setChecking(false);
    }
  };

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex h-10.5 w-full cursor-pointer items-center gap-2 border-0 bg-transparent px-3.5 text-left font-sans text-sm text-fg-3 outline-none hover:text-fg focus-visible:focus-ring-inset"
      >
        <PlusGlyph />
        Add a server
      </button>
    );
  }

  return (
    <Form onSubmit={submit} aria-label="Add a server" className="flex flex-col">
      <div className="grid min-h-13.5 grid-cols-[22px_minmax(0,1fr)_auto] items-center gap-3 py-2 pr-2.5 pl-3.5">
        <span aria-hidden className="grid size-5.5 place-items-center rounded-sm bg-bg-lane text-fg-3">
          <PlusGlyph />
        </span>
        <AriaTextField
          aria-label="Server address"
          value={address}
          onChange={(value) => {
            setAddress(value);
            setMessage(null);
          }}
          isReadOnly={checking}
          isInvalid={message !== null}
          autoFocus
        >
          <Input
            placeholder="projects.example.com"
            autoComplete="off"
            className={cn(inputBase, 'h-7.5')}
            onKeyDown={(event) => {
              if (event.key !== 'Escape') return;
              event.preventDefault();
              event.stopPropagation();
              close();
            }}
          />
        </AriaTextField>
        <span className="flex gap-1.5">
          <Button type="submit" size="sm" isPending={checking}>
            {checking ? 'Checking…' : 'Add'}
          </Button>
          <Button variant="secondary" size="sm" onPress={close}>
            Cancel
          </Button>
        </span>
      </div>
      {message ? (
        <StatusLine tone="warn" className="mx-3.5 mb-3">
          {message}
        </StatusLine>
      ) : null}
    </Form>
  );
}

function RemoveDialog({
  server,
  onClose,
  onRemoved,
}: {
  server: DesktopServer | null;
  onClose: () => void;
  onRemoved: () => Promise<void>;
}) {
  const { api } = useApp();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const remove = async () => {
    if (!server || pending) return;
    setPending(true);
    setError(null);
    try {
      await api.removeServer(server.id);
      setPending(false);
      await onRemoved();
    } catch {
      setPending(false);
      setError('The server couldn’t be removed. Try again.');
    }
  };
  useModEnter(server !== null, () => void remove());

  return (
    <Modal
      width={440}
      top={200}
      isOpen={server !== null}
      onOpenChange={(open) => {
        if (!open) {
          setError(null);
          onClose();
        }
      }}
    >
      {server ? (
        <Dialog role="alertdialog">
          <ConfirmBody title={`Remove ${server.name}?`} error={error}>
            You’ll be signed out of {displayAddress(server.url)} on this computer. Nothing on the server
            changes, and you can add it again later.
          </ConfirmBody>
          <DialogFooter>
            <Button variant="secondary" kbd="Esc" onPress={onClose} autoFocus>
              Cancel
            </Button>
            <Button variant="danger" kbd={modKey(api.platform, '↵')} isPending={pending} onPress={remove}>
              Remove
            </Button>
          </DialogFooter>
        </Dialog>
      ) : null}
    </Modal>
  );
}
