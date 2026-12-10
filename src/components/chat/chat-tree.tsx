import { useRef, useState } from 'react';
import { defaultSpace } from './history';
import type { ChatSpace, Conversation } from './history';

const date = new Intl.DateTimeFormat('es-MX', { year: 'numeric', month: 'short', day: 'numeric' });

type Props = {
  folders: ChatSpace[];
  history: Conversation[];
  expanded: string[];
  selected?: string;
  checked: string[];
  selecting: boolean;
  busy: boolean;
  toggleSpace: (id: string) => void;
  newChat: (id: string) => void;
  rename: (space: ChatSpace) => void;
  openChat: (id: string) => void;
  checkChat: (id: string, enabled: boolean) => void;
  removeChat: (chat: Conversation) => void;
  moveChat: (id: string, destination: string) => void;
};

export function ChatTree({ folders, history, expanded, selected, checked, selecting, busy,
  toggleSpace, newChat, rename, openChat, checkChat, removeChat, moveChat }: Props) {
  const dragging = useRef<{ id: string; from: string } | null>(null);
  const [draggedId, setDraggedId] = useState('');
  const [dropTarget, setDropTarget] = useState('');
  const canDrag = folders.length > 1 && !busy && !selecting;

  function startDrag(id: string, from: string) {
    dragging.current = { id, from };
    setDraggedId(id);
  }

  function finishDrag(destination?: string) {
    const chat = dragging.current;
    dragging.current = null;
    setDraggedId('');
    setDropTarget('');
    if (chat && destination && destination !== chat.from && canDrag) moveChat(chat.id, destination);
  }

  function targetAt(x: number, y: number) {
    return document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-drop-space]')?.dataset.dropSpace;
  }

  const grouped = new Map<string, Conversation[]>();
  for (const chat of history) {
    const id = chat.spaceId ?? defaultSpace.id;
    const group = grouped.get(id) ?? [];
    group.push(chat);
    grouped.set(id, group);
  }
  return <nav className="chat-tree" aria-label="Espacios y conversaciones">
    {folders.map(folder => {
      const chats = grouped.get(folder.id) ?? [];
      const open = expanded.includes(folder.id);
      return <div className={dropTarget === folder.id ? 'chat-folder is-drop-target' : 'chat-folder'} key={folder.id}
        data-drop-space={folder.id}
        onDragOver={event => {
          if (!canDrag || !dragging.current || dragging.current.from === folder.id) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = 'move';
          setDropTarget(folder.id);
        }}
        onDragLeave={event => {
          if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) {
            setDropTarget(current => current === folder.id ? '' : current);
          }
        }}
        onDrop={event => {
          if (!dragging.current) return;
          event.preventDefault();
          finishDrag(folder.id);
        }}>
        <div className="folder-header">
          <button type="button" className="folder-toggle" aria-expanded={open}
            aria-controls={`folder-${folder.id}`} onClick={() => toggleSpace(folder.id)}>
            <span className="folder-chevron" aria-hidden="true">›</span>
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
              <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
            </svg>
            <span className="folder-name" title={folder.name}>{folder.name}</span>
          </button>
          <button type="button" className="folder-action" disabled={busy} title={`Nuevo chat en ${folder.name}`}
            aria-label={`Nuevo chat en ${folder.name}`} onClick={() => newChat(folder.id)}>＋</button>
          {folder.id !== defaultSpace.id && <button type="button" className="folder-action" disabled={busy}
            title={`Renombrar ${folder.name}`} aria-label={`Renombrar ${folder.name}`} onClick={() => rename(folder)}>✎</button>}
        </div>
        <div className="folder-children" id={`folder-${folder.id}`} hidden={!open}>
          {!chats.length && <p className="no-history">Sin conversaciones</p>}
          {chats.map(chat => <div className={[
            'history-row', selecting && 'selecting', canDrag && 'can-drag', draggedId === chat.id && 'is-dragging',
          ].filter(Boolean).join(' ')} key={chat.id} draggable={canDrag}
            onDragStart={event => {
              if (!canDrag) { event.preventDefault(); return; }
              event.dataTransfer.effectAllowed = 'move';
              event.dataTransfer.setData('application/x-ada-chat', chat.id);
              startDrag(chat.id, folder.id);
            }}
            onDragEnd={() => finishDrag()}>
            {canDrag && <span className="chat-grip" aria-hidden="true" title="Arrastrar a otra carpeta"
              onPointerDown={event => {
                if (event.pointerType === 'mouse' || !event.isPrimary) return;
                event.currentTarget.setPointerCapture(event.pointerId);
                startDrag(chat.id, folder.id);
              }}
              onPointerMove={event => {
                if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
                const target = targetAt(event.clientX, event.clientY);
                setDropTarget(target && target !== folder.id ? target : '');
              }}
              onPointerUp={event => {
                if (event.currentTarget.hasPointerCapture(event.pointerId)) finishDrag(targetAt(event.clientX, event.clientY));
              }}
              onPointerCancel={() => finishDrag()}>⠿</span>}
            {selecting && <input type="checkbox" aria-label={`Seleccionar ${chat.title}`} checked={checked.includes(chat.id)}
              disabled={busy} onChange={event => checkChat(chat.id, event.target.checked)} />}
            <button className="history-item" aria-current={selected === chat.id} disabled={busy} onClick={() => openChat(chat.id)}>
              <span>{chat.title}</span><time dateTime={new Date(chat.updatedAt).toISOString()}>{date.format(chat.updatedAt)}</time>
            </button>
            {!selecting && <button className="delete-chat" type="button" aria-label={`Borrar ${chat.title}`}
              title="Borrar conversación" disabled={busy} onClick={() => removeChat(chat)}>
              <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor"
                strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 10v6m4-6v6" />
              </svg>
            </button>}
          </div>)}
        </div>
      </div>;
    })}
  </nav>;
}
