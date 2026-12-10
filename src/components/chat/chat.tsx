import type { ChangeEvent, CSSProperties, FormEvent } from "react";
import { useEffect, useRef, useState } from "react";
import { Link } from "expo-router";
import { Answer } from "./answer";
import { ChatTree } from "./chat-tree";
import "./chat.css";
import {
  exportBackup,
  importConversation,
  isSourcePreview,
  printConversation,
} from "./conversation-file";
import type {
  ChatSpace,
  Conversation,
  Message,
  SourcePreview,
  TokenUsage,
} from "./history";
import {
  defaultSpace,
  deleteConversations,
  loadHistory,
  loadSpaces,
  moveConversations,
  saveConversation,
  saveSpace,
} from "./history";
import personality from "./personality.json";
import type { Language, Preferences } from "./settings";
import {
  AppearancePanel,
  defaultPreferences,
  formatTokens,
  getUsage,
  PersonalityPanel,
  preferencesKey,
  tableTextColor,
  UsagePanel,
} from "./settings";
import { SourcePreviews } from "./source-previews";

const api =
  process.env.EXPO_PUBLIC_ADA_API_URL ??
  (__DEV__ ? "http://localhost:8787" : "");
const emptyMessages: Message[] = [];
const date = new Intl.DateTimeFormat("es-MX", {
  year: "numeric",
  month: "short",
  day: "numeric",
});
const prompts = [
  ["Explicar un tema", "Explícame cómo funciona la búsqueda semántica."],
  [
    "Crear un diagrama",
    "Dibuja en Mermaid el flujo de una solicitud a una API.",
  ],
  [
    "Comparar opciones",
    "Compara en una tabla la búsqueda por palabras clave y la búsqueda vectorial.",
  ],
];

function readImage(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

async function streamReply(
  messages: Message[],
  { prompt, language }: Preferences,
  signal: AbortSignal,
  update: (text: string) => void,
  recordUsage: (usage: TokenUsage) => void,
  recordSources: (sources: SourcePreview[]) => void,
) {
  const response = await fetch(api + "/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      messages: messages.map(({ role, text, images }) => ({
        role,
        text,
        images,
      })),
      prompt,
      language,
    }),
    signal,
  }).catch((error) => {
    if (signal.aborted) throw error;
    throw new Error(
      "No se pudo conectar con el servidor de ADA. Comprueba que esté iniciado.",
    );
  });
  if (!response.headers.get("content-type")?.includes("application/x-ndjson")) {
    throw new Error(
      `El servidor devolvió una respuesta inesperada (HTTP ${response.status}).`,
    );
  }
  const reader = response.body
    ?.pipeThrough(new TextDecoderStream())
    .getReader();
  if (!reader) throw new Error("El servidor no envió una respuesta.");
  let buffer = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) throw new Error("La respuesta se interrumpió.");
      buffer += value;
      const lines = buffer.split("\n");
      buffer = lines.pop()!;
      for (const line of lines) {
        if (!line) continue;
        const event = JSON.parse(line);
        if (event.error) throw new Error(event.error);
        if (event.done) return;
        if (typeof event.text === "string") update(event.text);
        if (event.usage) recordUsage(event.usage);
        if (Array.isArray(event.sources))
          recordSources(event.sources.slice(0, 25).filter(isSourcePreview));
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

const settingsSections = {
  personality: "Personalidad",
  appearance: "Apariencia",
};

export default function Chat() {
  const [history, setHistory] = useState<Conversation[]>([]);
  const [selected, setSelected] = useState<string>();
  const [draft, setDraft] = useState("");
  const [images, setImages] = useState<string[]>([]);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [storageError, setStorageError] = useState("");
  const [ready, setReady] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [provider, setProvider] = useState("");
  const [section, setSection] = useState<"chat" | "usage">("chat");
  const [settingsSection, setSettingsSection] =
    useState<keyof typeof settingsSections>("personality");
  const [settings, setSettings] = useState(defaultPreferences);
  const [fileBusy, setFileBusy] = useState(false);
  const [spaces, setSpaces] = useState<ChatSpace[]>([]);
  const [draftSpace, setDraftSpace] = useState(defaultSpace.id);
  const [expandedSpaces, setExpandedSpaces] = useState([defaultSpace.id]);
  const [welcomeRevision, setWelcomeRevision] = useState(0);
  const [selecting, setSelecting] = useState(false);
  const [checked, setChecked] = useState<string[]>([]);
  const [moveTarget, setMoveTarget] = useState("");
  const [deleteTargets, setDeleteTargets] = useState<Conversation[]>([]);
  const [spaceName, setSpaceName] = useState("");
  const [editingSpace, setEditingSpace] = useState<ChatSpace>();
  const [dialogError, setDialogError] = useState("");
  const stream = useRef<AbortController>(null);
  const picker = useRef<HTMLInputElement>(null);
  const backupPicker = useRef<HTMLInputElement>(null);
  const exportMenu = useRef<HTMLDetailsElement>(null);
  const settingsDialog = useRef<HTMLDialogElement>(null);
  const deleteDialog = useRef<HTMLDialogElement>(null);
  const spaceDialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const active = history.find((chat) => chat.id === selected);
  const messages = active?.messages ?? emptyMessages;
  const tokens = getUsage(messages);
  const estimatedTokens = draft.trim()
    ? Math.ceil([...draft.trim()].length / 4)
    : 0;
  const { appearance } = settings;
  const folders = [defaultSpace, ...spaces];
  const selectedChats = history.filter(chat => checked.includes(chat.id));
  const moveOptions = folders.filter(folder => selectedChats.some(chat => (chat.spaceId ?? defaultSpace.id) !== folder.id));
  const busy = pending || fileBusy;

  useEffect(() => {
    let mounted = true;
    void Promise.resolve().then(() => {
      if (!mounted) return;
      try {
        const saved = JSON.parse(
          localStorage.getItem(preferencesKey) || "null",
        ) as Partial<Preferences> | null;
        if (saved)
          setSettings({
            prompt:
              typeof saved.prompt === "string"
                ? saved.prompt
                : defaultPreferences.prompt,
            language:
              saved.language &&
              Object.hasOwn(personality.languages, saved.language)
                ? saved.language
                : "auto",
            appearance: {
              ...defaultPreferences.appearance,
              ...saved.appearance,
            },
          });
      } catch {
        setStorageError("No se pudieron cargar las preferencias de ADA.");
      }
    });
    void Promise.all([loadHistory(), loadSpaces()])
      .then(([items, folders]) => {
        if (mounted) {
          setHistory(items);
          setSpaces(
            folders.sort((a, b) => a.name.localeCompare(b.name, "es-MX")),
          );
        }
      })
      .catch(() => {
        if (mounted) setStorageError("El historial local no está disponible.");
      })
      .finally(() => {
        if (mounted) setReady(true);
      });
    void fetch(api + "/api/status")
      .then((response) => response.json())
      .then(({ mode }) => {
        if (mounted)
          setProvider(
            { demo: "Modo demo", azure: "Azure OpenAI", openai: "OpenAI" }[
              mode as string
            ] || "",
          );
      })
      .catch(() => {});
    return () => {
      mounted = false;
      stream.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (follow.current && viewport.current)
      viewport.current.scrollTop = viewport.current.scrollHeight;
  }, [messages, section]);

  function changeSettings(next: Preferences) {
    setSettings(next);
    try {
      localStorage.setItem(preferencesKey, JSON.stringify(next));
    } catch {
      setStorageError(
        "No se pudieron guardar las preferencias en este navegador.",
      );
    }
  }

  function updateChat(chat: Conversation) {
    setHistory((previous) =>
      [chat, ...previous.filter((item) => item.id !== chat.id)].sort(
        (a, b) => b.updatedAt - a.updatedAt,
      ),
    );
  }

  function persist(chat: Conversation) {
    void saveConversation(chat).catch(() =>
      setStorageError("No se pudo guardar el historial en este navegador."),
    );
  }

  function open(id?: string) {
    follow.current = !id;
    if (viewport.current) viewport.current.scrollTop = 0;
    setSelected(id);
    setSection("chat");
    setDrawer(false);
    setDraft("");
    setImages([]);
    setError("");
  }

  function revealSpace(id: string) {
    setExpandedSpaces(previous => previous.includes(id) ? previous : [...previous, id]);
  }

  function newChat(id = defaultSpace.id) {
    setDraftSpace(id);
    revealSpace(id);
    setSelecting(false);
    setChecked([]);
    setMoveTarget("");
    setWelcomeRevision(previous => previous + 1);
    open();
  }

  function beginDelete(chats: Conversation[]) {
    if (busy || !chats.length) return;
    setDeleteTargets(chats);
    setDialogError("");
    deleteDialog.current?.showModal();
  }

  async function confirmDelete(event: FormEvent) {
    event.preventDefault();
    if (busy || !deleteTargets.length) return;
    const ids = deleteTargets.map((chat) => chat.id);
    setFileBusy(true);
    try {
      await deleteConversations(ids);
      setHistory((previous) =>
        previous.filter((item) => !ids.includes(item.id)),
      );
      setChecked((previous) => previous.filter((id) => !ids.includes(id)));
      if (selected && ids.includes(selected)) newChat();
      deleteDialog.current?.close();
    } catch {
      setDialogError("No se pudieron borrar los chats. Vuelve a intentar.");
    } finally {
      setFileBusy(false);
    }
  }

  function editSpace(space?: ChatSpace) {
    setEditingSpace(space);
    setSpaceName(space?.name ?? "");
    setDialogError("");
    spaceDialog.current?.showModal();
  }

  async function submitSpace(event: FormEvent) {
    event.preventDefault();
    const name = spaceName.trim();
    if (!name || busy) return;
    if (
      folders.some(
        (folder) =>
          folder.id !== editingSpace?.id &&
          folder.name.localeCompare(name, "es-MX", { sensitivity: "base" }) ===
            0,
      )
    ) {
      setDialogError("Ya existe un espacio con ese nombre.");
      return;
    }
    setFileBusy(true);
    try {
      const space = { id: editingSpace?.id ?? crypto.randomUUID(), name };
      await saveSpace(space);
      setSpaces((previous) =>
        [...previous.filter((folder) => folder.id !== space.id), space].sort(
          (a, b) => a.name.localeCompare(b.name, "es-MX"),
        ),
      );
      if (!editingSpace) {
        if (checked.length) setMoveTarget(space.id);
        revealSpace(space.id);
      }
      spaceDialog.current?.close();
    } catch {
      setDialogError("No se pudo guardar el espacio.");
    } finally {
      setFileBusy(false);
    }
  }

  async function moveSelection() {
    if (
      busy ||
      !checked.length ||
      !moveOptions.some((folder) => folder.id === moveTarget)
    )
      return;
    if (await moveChats(checked, moveTarget)) {
      setChecked([]);
      setMoveTarget("");
      setSelecting(false);
    }
  }

  async function moveChats(ids: string[], destination: string) {
    if (busy || !folders.some(folder => folder.id === destination)) return false;
    setFileBusy(true);
    try {
      await moveConversations(ids, destination);
      setHistory((previous) =>
        previous.map((chat) =>
          ids.includes(chat.id) ? { ...chat, spaceId: destination } : chat,
        ),
      );
      revealSpace(destination);
      return true;
    } catch {
      setStorageError("No se pudo mover la conversación al espacio de destino.");
      return false;
    } finally {
      setFileBusy(false);
    }
  }

  async function restore(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file || fileBusy || stream.current) return;
    setFileBusy(true);
    setSection("chat");
    setDrawer(false);
    setError("");
    try {
      const chat = await importConversation(file);
      await saveConversation(chat);
      updateChat(chat);
      revealSpace(defaultSpace.id);
      open(chat.id);
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "No se pudo importar la conversación.",
      );
    } finally {
      setFileBusy(false);
    }
  }

  async function exportChat(format: "pdf" | "word" | "json") {
    const transcript =
      viewport.current?.querySelector<HTMLElement>(".transcript");
    if (!active || fileBusy || stream.current || !transcript) return;
    if (exportMenu.current) exportMenu.current.open = false;
    setError("");
    setFileBusy(true);
    try {
      if (format === "pdf") {
        await Promise.allSettled(
          Array.from(
            transcript.querySelectorAll<HTMLImageElement>(".chat-chart img"),
            (image) => image.decode(),
          ),
        );
        printConversation(active.title);
      } else if (format === "word") {
        const { exportWord } = await import("./word-export");
        await exportWord(active, transcript);
      } else {
        exportBackup(active);
      }
    } catch (cause) {
      setError(
        cause instanceof Error && format === "json"
          ? cause.message
          : "No se pudo exportar la conversación.",
      );
    } finally {
      setFileBusy(false);
    }
  }

  async function attach(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = "";
    if (
      files.length + images.length > 3 ||
      files.some(
        (file) =>
          file.size > 2 * 1024 * 1024 ||
          !/^image\/(png|jpeg|webp|gif)$/.test(file.type),
      )
    ) {
      setError(
        "Adjunta hasta tres imágenes PNG, JPG, WebP o GIF de hasta 2 MB cada una.",
      );
      return;
    }
    try {
      const attachments = await Promise.all(files.map(readImage));
      setImages((previous) => [...previous, ...attachments].slice(0, 3));
      setError("");
    } catch {
      setError("No se pudieron leer las imágenes.");
    }
  }

  async function send(event: FormEvent) {
    event.preventDefault();
    const text = draft.trim();
    if (!ready || stream.current || fileBusy || (!text && !images.length))
      return;
    const outgoing: Message = {
      id: crypto.randomUUID(),
      role: "user",
      text,
      images,
    };
    // A stopped request can leave a user message without a corresponding reply.
    const conversationMessages = [...messages, outgoing];
    const requestMessages = conversationMessages.filter(
      (message) => message.text || message.images?.length,
    );
    const reply: Message = {
      id: crypto.randomUUID(),
      role: "assistant",
      text: "",
    };
    const chat = {
      id: selected ?? crypto.randomUUID(),
      title:
        active?.title ??
        (text.replace(/\s+/g, " ").slice(0, 64) || "Consulta con imágenes"),
      updatedAt: performance.timeOrigin + event.timeStamp,
      messages: [...conversationMessages, reply],
      spaceId: active ? active.spaceId ?? defaultSpace.id : draftSpace,
    };
    const controller = new AbortController();
    stream.current = controller;
    follow.current = true;
    revealSpace(chat.spaceId);
    setSelected(chat.id);
    setDraft("");
    setImages([]);
    setError("");
    setPending(true);
    updateChat(chat);
    persist({ ...chat, messages: conversationMessages });
    let answer = "";
    let usage: TokenUsage | undefined;
    let sources: SourcePreview[] | undefined;
    let frame = 0;
    const withReply = () => ({
      ...chat,
      messages:
        answer || usage || sources?.length
          ? [
              ...conversationMessages,
              { ...reply, text: answer, usage, sources },
            ]
          : conversationMessages,
    });
    try {
      await streamReply(
        requestMessages,
        settings,
        controller.signal,
        (chunk) => {
          answer += chunk;
          if (!frame)
            frame = requestAnimationFrame(() => {
              frame = 0;
              updateChat(withReply());
            });
        },
        (value) => {
          usage = value;
        },
        (value) => {
          sources = value;
        },
      );
      if (!answer) setError("El modelo devolvió una respuesta vacía.");
    } catch (cause) {
      if (!controller.signal.aborted)
        setError(
          cause instanceof Error
            ? cause.message
            : "No se pudo enviar el mensaje.",
        );
    } finally {
      if (frame) cancelAnimationFrame(frame);
      const saved = withReply();
      updateChat(saved);
      persist(saved);
      stream.current = null;
      setPending(false);
    }
  }

  return (
    <div
      className="ada"
      data-theme={appearance.theme}
      style={
        {
          "--table-header": appearance.tableHeader,
          "--table-border": appearance.tableBorder,
          "--table-ink": tableTextColor(appearance.tableHeader),
        } as CSSProperties
      }
    >
      <link
        rel="stylesheet"
        href={api + "/vendor/katex/katex.min.css"}
        precedence="default"
      />
      {drawer && (
        <button
          type="button"
          className="drawer-backdrop"
          aria-label="Cerrar historial"
          onClick={() => setDrawer(false)}
        />
      )}
      <aside
        className={drawer ? "sidebar open" : "sidebar"}
        aria-label="Historial"
      >
        <button
          type="button"
          className="brand"
          aria-label="ADA, volver al chat"
          disabled={fileBusy}
          onClick={() => {
            setSection("chat");
            setDrawer(false);
          }}
        >
          <img src="/ada/banner.png" alt="" />
        </button>
        <button
          className="new-chat"
          disabled={busy}
          onClick={() => newChat()}
        >
          <span aria-hidden="true">＋</span> Nuevo chat
        </button>
        <Link href="./minutas" asChild>
          <a className="new-chat sidebar-minutes"><span aria-hidden="true">▤</span> Minutas</a>
        </Link>
        <input
          hidden
          ref={backupPicker}
          type="file"
          accept="application/json,.json"
          onChange={restore}
        />
        <button
          className="import-chat"
          type="button"
          disabled={!ready || pending || fileBusy}
          onClick={() => backupPicker.current?.click()}
        >
          Importar conversación
        </button>
        <div className="history-heading">
          <h2>Espacios</h2>
          <div className="space-actions">
            <button type="button" disabled={!ready || busy} onClick={() => editSpace()}>Crear espacio</button>
            <button type="button" disabled={busy || (!selecting && !history.length)} aria-pressed={selecting}
              onClick={() => { setSelecting(!selecting); setChecked([]); setMoveTarget(""); }}>
              {selecting ? "Cancelar" : "Seleccionar"}
            </button>
          </div>
        </div>
        {selecting && (
          <div className="bulk-tools">
            <label>
              <input
                type="checkbox"
                disabled={busy || !history.length}
                checked={
                  !!history.length &&
                  checked.length === history.length
                }
                onChange={(event) =>
                  setChecked(
                    event.target.checked
                      ? history.map((chat) => chat.id)
                      : [],
                  )
                }
              />{" "}
              Todos ({checked.length})
            </label>
            <button
              type="button"
              disabled={busy || !checked.length}
              onClick={() =>
                beginDelete(
                  history.filter((chat) => checked.includes(chat.id)),
                )
              }
            >
              Borrar
            </button>
            {folders.length > 1 && (
              <>
                <select
                  aria-label="Espacio de destino"
                  value={moveTarget}
                  disabled={busy || !checked.length}
                  onChange={(event) => setMoveTarget(event.target.value)}
                >
                  <option value="">Mover a…</option>
                  {moveOptions.map((folder) => (
                      <option key={folder.id} value={folder.id}>
                        {folder.name}
                      </option>
                    ))}
                </select>
                <button
                  type="button"
                  disabled={busy || !moveOptions.some(folder => folder.id === moveTarget)}
                  onClick={() => void moveSelection()}
                >
                  Mover
                </button>
              </>
            )}
          </div>
        )}
        <ChatTree folders={folders} history={history} expanded={expandedSpaces} selected={selected}
          checked={checked} selecting={selecting} busy={busy}
          toggleSpace={id => setExpandedSpaces(previous => previous.includes(id)
            ? previous.filter(space => space !== id) : [...previous, id])}
          newChat={newChat} rename={editSpace} openChat={open}
          checkChat={(id, enabled) => setChecked(previous => enabled ? [...previous, id] : previous.filter(item => item !== id))}
          removeChat={chat => beginDelete([chat])}
          moveChat={(id, destination) => { void moveChats([id], destination); }} />
        <label className="sidebar-language">
          Idioma de respuesta{" "}
          <select
            value={settings.language}
            onChange={(event) =>
              changeSettings({
                ...settings,
                language: event.target.value as Language,
              })
            }
          >
            {Object.entries(personality.languages).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <button
          className="sidebar-settings-button"
          type="button"
          onClick={() => settingsDialog.current?.showModal()}
        >
          Configuración
        </button>
      </aside>
      <dialog
        className="chat-dialog settings-dialog"
        ref={settingsDialog}
        aria-labelledby="settings-title"
      >
        <header className="dialog-header">
          <h2 id="settings-title">Configuración</h2>
          <button
            type="button"
            aria-label="Cerrar configuración"
            onClick={() => settingsDialog.current?.close()}
          >
            ×
          </button>
        </header>
        <div className="settings-layout">
          <nav aria-label="Secciones de configuración">
            {(["personality", "appearance"] as const).map((item) => (
              <button
                key={item}
                type="button"
                aria-current={settingsSection === item ? "page" : undefined}
                onClick={() => setSettingsSection(item)}
              >
                {settingsSections[item]}
              </button>
            ))}
          </nav>
          {settingsSection === "personality" ? (
            <PersonalityPanel settings={settings} change={changeSettings} />
          ) : (
            <AppearancePanel settings={settings} change={changeSettings} />
          )}
        </div>
        {storageError && (
          <p className="error settings-error" role="alert">
            {storageError}
          </p>
        )}
      </dialog>
      <dialog
        className="chat-dialog"
        ref={deleteDialog}
        aria-labelledby="delete-title"
        onCancel={(event) => {
          if (fileBusy) event.preventDefault();
        }}
      >
        <form onSubmit={confirmDelete}>
          <h2 id="delete-title">
            {deleteTargets.length === 1
              ? "Borrar conversación"
              : `Borrar ${deleteTargets.length} conversaciones`}
          </h2>
          <p>Se borrarán de este navegador las siguientes conversaciones:</p>
          <ul className="delete-list">
            {deleteTargets.map((chat) => (
              <li key={chat.id}>{chat.title}</li>
            ))}
          </ul>
          {dialogError && (
            <p className="error" role="alert">
              {dialogError}
            </p>
          )}
          <div className="dialog-actions">
            <button
              type="button"
              disabled={fileBusy}
              onClick={() => deleteDialog.current?.close()}
            >
              Cancelar
            </button>
            <button className="danger-button" type="submit" disabled={busy}>
              Borrar
            </button>
          </div>
        </form>
      </dialog>
      <dialog
        className="chat-dialog"
        ref={spaceDialog}
        aria-labelledby="space-title"
        onCancel={(event) => {
          if (fileBusy) event.preventDefault();
        }}
      >
        <form onSubmit={submitSpace}>
          <h2 id="space-title">
            {editingSpace ? "Renombrar espacio" : "Nuevo espacio"}
          </h2>
          <label className="space-name">
            Nombre{" "}
            <input
              value={spaceName}
              maxLength={45}
              required
              onChange={(event) => setSpaceName(event.target.value)}
            />
          </label>
          {dialogError && (
            <p className="error" role="alert">
              {dialogError}
            </p>
          )}
          <div className="dialog-actions">
            <button
              type="button"
              disabled={fileBusy}
              onClick={() => spaceDialog.current?.close()}
            >
              Cancelar
            </button>
            <button
              className="send"
              type="submit"
              disabled={busy || !spaceName.trim()}
            >
              {editingSpace ? "Guardar nombre" : "Crear espacio"}
            </button>
          </div>
        </form>
      </dialog>
      <main className="workspace">
        <header className="topbar">
          <button
            type="button"
            className="drawer-toggle"
            aria-expanded={drawer}
            aria-label="Abrir historial"
            onClick={() => setDrawer(!drawer)}
          >
            ☰
          </button>
          <strong>
            {section === "chat" ? (active?.title ?? "Nuevo chat") : "Consumo"}
          </strong>
          <div className="topbar-actions">
            {section === "chat" && active && !pending && (
              <details className="export-menu" ref={exportMenu}>
                <summary aria-disabled={fileBusy}>Exportar</summary>
                <div className="export-options">
                  <button
                    disabled={fileBusy}
                    type="button"
                    onClick={() => void exportChat("pdf")}
                  >
                    Guardar como PDF
                  </button>
                  <button
                    disabled={fileBusy}
                    type="button"
                    onClick={() => void exportChat("word")}
                  >
                    Word (.docx)
                  </button>
                  <button
                    disabled={fileBusy}
                    type="button"
                    onClick={() => void exportChat("json")}
                  >
                    Respaldo JSON
                  </button>
                </div>
              </details>
            )}
            <button
              type="button"
              className="usage-link"
              aria-pressed={section === "usage"}
              disabled={fileBusy}
              onClick={() => setSection(section === "usage" ? "chat" : "usage")}
            >
              Consumo
            </button>
            {provider && <span className="provider">{provider}</span>}
          </div>
        </header>
        {section === "usage" && <UsagePanel history={history} />}
        {section !== "chat" && storageError && (
          <p className="error settings-error" role="alert">
            {storageError}
          </p>
        )}
        {section === "chat" && (
          <>
            <div
              className="viewport"
              ref={viewport}
              onScroll={(event) => {
                const view = event.currentTarget;
                follow.current =
                  view.scrollHeight - view.scrollTop - view.clientHeight < 96;
              }}
            >
              {messages.length ? (
                <div className="transcript">
                  {active && (
                    <div className="print-heading">
                      <img src="/ada/banner.png" alt="ADA" />
                      <h1>{active.title}</h1>
                      <p>{date.format(active.updatedAt)}</p>
                    </div>
                  )}
                  {messages.map((message, index) => {
                    const streaming =
                      pending &&
                      index === messages.length - 1 &&
                      message.role === "assistant";
                    return (
                      <article
                        key={message.id}
                        className={streaming ? "assistant is-streaming" : message.role}
                        data-message={message.id}
                      >
                        {message.role === "assistant" ? (
                          <>
                            <div className="speaker">
                              <img src="/ada/icon.png" alt="" /> ADA
                            </div>
                            {message.text ? (
                              <Answer
                                text={message.text}
                                pending={streaming}
                                api={api}
                                appearance={appearance}
                              />
                            ) : (
                              <p className="waiting">
                                {streaming
                                  ? "Preparando respuesta…"
                                  : "El proveedor registró uso sin devolver texto."}
                              </p>
                            )}
                            {!!message.sources?.length && (
                              <SourcePreviews sources={message.sources} />
                            )}
                          </>
                        ) : (
                          <div className="user-bubble">
                            {message.text && <div>{message.text}</div>}
                            {message.images?.map((image, index) => (
                              <img
                                key={index}
                                src={image}
                                alt={`Imagen adjunta ${index + 1}`}
                              />
                            ))}
                          </div>
                        )}
                      </article>
                    );
                  })}
                </div>
              ) : (
                <section className="welcome" key={welcomeRevision}>
                  <img className="hero-mark" src="/ada/banner.png" alt="ADA" />
                  <h1>¿En qué te ayudo hoy?</h1>
                  <div className="prompts">
                    {prompts.map(([label, value]) => (
                      <button
                        key={label}
                        onClick={() => {
                          setDraft(value);
                          input.current?.focus();
                        }}
                      >
                        {label} <span aria-hidden="true">↗</span>
                      </button>
                    ))}
                  </div>
                </section>
              )}
            </div>
            <div className="composer-area">
              <div className="chat-options">
                <span>
                  {tokens.calls
                    ? `${formatTokens.format(tokens.input + tokens.output)} tokens en esta conversación (${formatTokens.format(tokens.input)} entrada / ${formatTokens.format(tokens.output)} salida)`
                    : "Sin consumo registrado"}
                </span>
              </div>
              {(error || storageError) && (
                <p className="error" role="alert">
                  {[error, storageError].filter(Boolean).join(" ")}
                </p>
              )}
              <form className="composer" onSubmit={send}>
                {images.length > 0 && (
                  <div className="attachments">
                    {images.map((image, index) => (
                      <div key={index}>
                        <img src={image} alt={`Adjunto ${index + 1}`} />
                        <button
                          type="button"
                          aria-label={`Quitar adjunto ${index + 1}`}
                          onClick={() =>
                            setImages((previous) =>
                              previous.filter((_, i) => i !== index),
                            )
                          }
                        >
                          ×
                        </button>
                      </div>
                    ))}
                  </div>
                )}
                <textarea
                  ref={input}
                  value={draft}
                  rows={2}
                  aria-label="Mensaje"
                  placeholder="Escribe tu mensaje…"
                  onChange={(event) => setDraft(event.target.value)}
                  onKeyDown={(event) => {
                    if (
                      event.key === "Enter" &&
                      !event.shiftKey &&
                      !event.nativeEvent.isComposing
                    ) {
                      event.preventDefault();
                      event.currentTarget.form?.requestSubmit();
                    }
                  }}
                />
                <div className="composer-actions">
                  <input
                    hidden
                    ref={picker}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif"
                    multiple
                    onChange={attach}
                  />
                  <button
                    type="button"
                    className="attach"
                    onClick={() => picker.current?.click()}
                  >
                    ＋ Adjuntar imagen
                  </button>
                  {pending ? (
                    <button
                      key="stop"
                      type="button"
                      className="send"
                      onClick={() => stream.current?.abort()}
                    >
                      Detener
                    </button>
                  ) : (
                    <button
                      key="send"
                      type="submit"
                      className="send"
                      disabled={
                        !ready || fileBusy || (!draft.trim() && !images.length)
                      }
                    >
                      Enviar <span aria-hidden="true">↑</span>
                    </button>
                  )}
                </div>
              </form>
              <p
                className="token-estimate"
                title="Estimación por longitud. El proveedor cuenta también el historial, las instrucciones, las fuentes y los adjuntos."
              >
                ≈ {formatTokens.format(estimatedTokens)} tokens de entrada en tu
                texto{images.length ? " · sin contar imágenes" : ""}
              </p>
            </div>
          </>
        )}
      </main>
    </div>
  );
}
