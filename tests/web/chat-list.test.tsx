// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ChatList } from '@/components/ChatList';
import type { ChatListItem } from '../../src/shared/api-contract';

afterEach(cleanup);

const now = new Date().toISOString();
const chats: ChatListItem[] = [
  { id: 'c_1', title: 'First', updatedAt: now, preview: 'a' },
  { id: 'c_2', title: 'Second', updatedAt: now, preview: 'b' },
  { id: 'c_3', title: 'Third', updatedAt: now, preview: 'c' },
];

function setup(list = chats) {
  const onRename = vi.fn(async () => {});
  const onDelete = vi.fn(async () => {});
  const utils = render(<ChatList chats={list} activeId={null} onSelect={() => {}} onRename={onRename} onDelete={onDelete} emptyText="None" />);
  return { ...utils, onRename, onDelete };
}

describe('ChatList preview', () => {
  it('renders the preview snippet as inline markdown without interactive links or raw HTML', () => {
    const list = [{ ...chats[0]!, preview: '**Bold** and [a site](https://example.com) <script>alert(1)</script>' }];
    render(<ChatList chats={list} activeId={null} onSelect={() => {}} emptyText="None" />);
    const row = screen.getByRole('button', { name: /First/ });
    expect(row.querySelector('strong')?.textContent).toBe('Bold');
    expect(row.querySelector('a')).toBeNull();
    expect(row.querySelector('script')).toBeNull();
  });
});

describe('ChatList row actions', () => {
  it('Rename puts focus in the field; Escape cancels without saving and returns focus to the row', async () => {
    const { onRename } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Rename Second' }));
    const field = screen.getByRole('textbox', { name: 'Chat name' });
    expect(document.activeElement).toBe(field);
    fireEvent.change(field, { target: { value: 'Not this' } });
    fireEvent.keyDown(field, { key: 'Escape' });
    // The input unmounting may blur it; that must not save the cancelled text.
    fireEvent.blur(field);
    expect(onRename).not.toHaveBeenCalled();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: /^Second/ })));
  });

  it('Enter saves once, even when the field blurs as it goes', async () => {
    const { onRename } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Rename First' }));
    const field = screen.getByRole('textbox', { name: 'Chat name' });
    fireEvent.change(field, { target: { value: 'Renamed' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    fireEvent.blur(field);
    await waitFor(() => expect(onRename).toHaveBeenCalledTimes(1));
    expect(onRename).toHaveBeenCalledWith('c_1', 'Renamed');
  });

  it('a blur alone saves once', async () => {
    const { onRename } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Rename Third' }));
    const field = screen.getByRole('textbox', { name: 'Chat name' });
    fireEvent.change(field, { target: { value: 'By blur' } });
    fireEvent.blur(field);
    fireEvent.blur(field);
    await waitFor(() => expect(onRename).toHaveBeenCalledTimes(1));
  });

  it('Delete moves focus to the confirm; Cancel returns it to the row', async () => {
    setup();
    fireEvent.click(screen.getByRole('button', { name: 'Delete Second' }));
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Delete' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: /^Second/ })));
  });

  it('after a delete, focus goes to the row that takes its place', async () => {
    const { onDelete, rerender } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Delete Second' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(onDelete).toHaveBeenCalledWith('c_2'));
    // The provider drops the chat from the list.
    rerender(<ChatList chats={chats.filter((c) => c.id !== 'c_2')} activeId={null} onSelect={() => {}} onRename={async () => {}} onDelete={onDelete} emptyText="None" />);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: /^Third/ })));
  });
});

describe('ChatList selection motion', () => {
  it('keeps one selection pill and moves it to the chosen chat', async () => {
    const onSelect = vi.fn();
    const renderList = (activeId: string | null) => (
      <ChatList chats={chats} activeId={activeId} selectionLayoutId="chat-side-selection" onSelect={onSelect} emptyText="None" />
    );
    const { rerender } = render(renderList('c_1'));
    const pillRow = () => document.querySelector('[data-chat-selection]')?.closest('button');
    expect(document.querySelectorAll('[data-chat-selection]')).toHaveLength(1);
    expect(pillRow()?.textContent).toContain('First');

    rerender(renderList('c_2'));
    expect(document.querySelectorAll('[data-chat-selection]')).toHaveLength(1);
    expect(pillRow()?.textContent).toContain('Second');

    fireEvent.click(screen.getByRole('button', { name: /^Third/ }));
    await waitFor(() => expect(onSelect).toHaveBeenCalledWith('c_3'));
  });
});
