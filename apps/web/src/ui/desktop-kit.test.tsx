import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { Dialog, Modal } from './Dialog';
import { AppFrame } from './layout/AppFrame';
import { PageHeader } from './layout/PageHeader';
import { Sidebar, type SidebarProps } from './layout/Sidebar';
import { ViewHeader } from './layout/ViewHeader';
import { UpdateCard } from './UpdateCard';

// Kit pieces of M9 R2 (Zamu for desktop): the update card at the sidebar foot (frames 094, 096) and the
// hooks the window chrome needs: the drag strip over the content, the drag top of the sidebar, the view
// headers and the modal overlay. In a browser the drag elements stay hidden and take no room.

const noop = () => {};

function sidebar(props: Partial<SidebarProps> = {}) {
  return render(
    <Sidebar
      workspace={<span>Northwind Labs</span>}
      onSearch={noop}
      home={{ href: '#home' }}
      projects={[]}
      settings={{ href: '#settings' }}
      person={<span>Ana Ruiz</span>}
      {...props}
    />,
  );
}

describe('UpdateCard', () => {
  it('names the version and offers Restart now and On next launch', async () => {
    const onRestart = vi.fn();
    const onLater = vi.fn();
    render(<UpdateCard version="0.15.0" onRestart={onRestart} onLater={onLater} />);
    const card = screen.getByRole('region', { name: 'Zamu 0.15.0 is ready' });
    expect(card).toHaveTextContent('Restart to update. Your place in the app is kept.');
    const user = userEvent.setup();
    await user.click(within(card).getByRole('button', { name: 'Restart now' }));
    expect(onRestart).toHaveBeenCalledOnce();
    await user.click(within(card).getByRole('button', { name: 'On next launch' }));
    expect(onLater).toHaveBeenCalledOnce();
  });
});

describe('Sidebar foot', () => {
  const card = <UpdateCard version="0.15.0" onRestart={noop} onLater={noop} />;

  it('draws the update card above Workspace settings', () => {
    sidebar({ update: card });
    const region = screen.getByRole('region', { name: 'Zamu 0.15.0 is ready' });
    const settings = screen.getByRole('link', { name: 'Workspace settings' });
    expect(region.compareDocumentPosition(settings) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('leaves it out while collapsed and when there is none', () => {
    const { unmount } = sidebar({ update: card, collapsed: true });
    expect(screen.queryByRole('region')).not.toBeInTheDocument();
    unmount();
    sidebar();
    expect(screen.queryByRole('region')).not.toBeInTheDocument();
  });
});

describe('window chrome hooks', () => {
  it('the sidebar starts with a hidden, empty drag top', () => {
    sidebar();
    const nav = screen.getByRole('navigation', { name: 'Main' });
    const top = nav.firstElementChild;
    expect(top).toHaveAttribute('data-window-drag', 'sidebar');
    expect(top).toHaveAttribute('aria-hidden', 'true');
    expect(top).toHaveClass('hidden');
    expect(top).toBeEmptyDOMElement();
  });

  it('the content area starts with a hidden drag strip that takes no room and no clicks', () => {
    render(
      <AppFrame rail={<nav aria-label="Main" />}>
        <p>page</p>
      </AppFrame>,
    );
    const main = screen.getByRole('main');
    const strip = main.querySelector('[data-window-drag="view"]');
    expect(strip).not.toBeNull();
    expect(strip).toHaveClass('hidden', 'pointer-events-none', 'h-13');
    expect(strip?.parentElement).toHaveClass('h-0');
    expect(strip?.parentElement).toBe(main.firstElementChild);
    expect(screen.getByText('page')).toBeInTheDocument();
  });

  it('view headers and page headers carry data-view-header', () => {
    render(
      <>
        <ViewHeader project={{ key: 'PAY', name: 'Payments' }} />
        <PageHeader title="Members" />
      </>,
    );
    const headers = screen.getAllByRole('banner');
    expect(headers).toHaveLength(2);
    for (const header of headers) expect(header).toHaveAttribute('data-view-header');
  });

  it('the modal overlay is marked, so the window does not drag under a dialog', () => {
    render(
      <Modal isOpen>
        <Dialog aria-label="New project">
          <p>body</p>
        </Dialog>
      </Modal>,
    );
    const dialog = screen.getByRole('dialog', { name: 'New project' });
    expect(dialog.closest('[data-modal-overlay]')).not.toBeNull();
  });
});
