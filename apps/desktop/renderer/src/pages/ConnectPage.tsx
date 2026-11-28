// First launch and Add a server (M9 frames 041–054): an address, an optional name, and a check of the
// server's /api/healthz before anything is saved. Each answer gets its own sentence: not a Zamu server,
// can't be reached, too old (with the server's version), or found, which saves the server and opens its
// sign-in page in the window. The add page is the same form, reached from the person menu; Esc and Cancel
// go back to the server on screen.

import { type FormEvent, useId, useState } from 'react';
import { Form } from 'react-aria-components';
import { Button } from '~/ui/Button';
import { TextField } from '~/ui/TextField';
import type { CheckServerResult } from '../../../src/shared/app-api';
import { useApp, useLoad } from '../app-context';
import { checkFailureText, hostOf, typedHost } from '../format';
import { Brand, CenteredPage, PageText, PageTitle, StatusLine, usePageKeys } from '../parts';

type Step =
  | { kind: 'idle' }
  | { kind: 'checking' }
  | { kind: 'failed'; text: string }
  | { kind: 'found'; host: string; version: string }
  | { kind: 'error'; text: string };

export function ConnectPage({ mode }: { mode: 'welcome' | 'add' }) {
  const { api } = useApp();
  const servers = useLoad(() => api.listServers());
  const active = servers.data?.find((server) => server.active) ?? null;
  const [address, setAddress] = useState('');
  const [name, setName] = useState('');
  const [step, setStep] = useState<Step>({ kind: 'idle' });
  const messageId = useId();

  const busy = step.kind === 'checking' || step.kind === 'found';
  const failed = step.kind === 'failed' || step.kind === 'error';

  const submit = async (event?: FormEvent) => {
    event?.preventDefault();
    if (busy) return;
    const typed = address.trim();
    if (typed === '') {
      setStep({ kind: 'failed', text: 'Enter the address you open Zamu at in a browser.' });
      return;
    }
    setStep({ kind: 'checking' });
    let result: CheckServerResult;
    try {
      result = await api.checkServer(typed);
    } catch {
      setStep({ kind: 'error', text: 'That didn’t work. Try again.' });
      return;
    }
    if (!result.ok) {
      setStep({ kind: 'failed', text: checkFailureText(result.reason, typedHost(typed), result.version) });
      return;
    }
    setStep({ kind: 'found', host: hostOf(result.url), version: result.version });
    try {
      const trimmed = name.trim();
      const server = await api.addServer(trimmed ? { url: result.url, name: trimmed } : { url: result.url });
      await api.activate(server.id);
    } catch {
      setStep({ kind: 'error', text: 'The server answered, but it couldn’t be saved. Try again.' });
    }
  };

  const back = mode === 'add' && active ? () => void api.activate(active.id) : null;
  usePageKeys({ onEscape: back, enabled: !busy });

  const edit = (setter: (value: string) => void) => (value: string) => {
    setter(value);
    if (failed) setStep({ kind: 'idle' });
  };

  return (
    <CenteredPage
      platform={api.platform}
      footer={`Zamu for desktop ${api.version} · Only add servers you trust: the app shows their pages.`}
    >
      {mode === 'welcome' ? <Brand /> : null}
      <PageTitle>{mode === 'welcome' ? 'Add your Zamu server' : 'Add a server'}</PageTitle>
      <PageText>
        {mode === 'welcome'
          ? 'Zamu for desktop opens your team’s server in its own window, with notifications and task links. You can add more servers later.'
          : 'The app shows one server at a time. Sign in to this one once it’s added; the others stay signed in.'}
      </PageText>
      <Form onSubmit={submit} className="flex flex-col gap-4.5" aria-label="Add a server">
        <TextField
          label="Server address"
          value={address}
          onChange={edit(setAddress)}
          placeholder="projects.example.com"
          autoFocus
          isReadOnly={busy}
          isInvalid={failed}
          aria-describedby={failed ? messageId : undefined}
          description={
            step.kind === 'found'
              ? undefined
              : 'The address you open Zamu at in a browser. https:// is added for you; http:// only for localhost.'
          }
          autoComplete="off"
        />
        {failed ? (
          <StatusLine tone="warn" id={messageId} className="-mt-1.5">
            {step.text}
          </StatusLine>
        ) : null}
        {step.kind === 'found' ? (
          <StatusLine tone="ok" className="-mt-1.5">
            Found <b className="font-semibold">{step.host}</b> · Zamu {step.version}. Opening its sign-in
            page…
          </StatusLine>
        ) : null}
        <TextField
          label={
            <>
              Name <span className="font-normal text-fg-3">optional</span>
            </>
          }
          value={name}
          onChange={edit(setName)}
          placeholder="Taken from the address"
          isReadOnly={busy}
          maxLength={80}
          autoComplete="off"
        />
        <div className="flex gap-2">
          <Button
            type="submit"
            size="lg"
            fullWidth
            isPending={step.kind === 'checking'}
            isDisabled={step.kind === 'found'}
          >
            {step.kind === 'checking' ? 'Checking…' : step.kind === 'found' ? 'Connected' : 'Add server'}
          </Button>
          {back ? (
            <Button variant="secondary" size="lg" kbd="Esc" onPress={back} isDisabled={busy}>
              Cancel
            </Button>
          ) : null}
        </div>
      </Form>
    </CenteredPage>
  );
}
