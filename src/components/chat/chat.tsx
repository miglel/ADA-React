import { api, authenticated, identity, logout, scoped, uuid } from '../session';
import { ToolActivity } from "./tool-activity";
import { saveText, saveXlsx, tableGrid } from "./block-download";
import type { ClipboardEvent, ChangeEvent, CSSProperties, FormEvent } from "react";
import { useEffect, useRef, useState } from "react";
import { Link } from "expo-router";
import { Answer } from "./answer";
import { DocumentsPanel } from "./documents";
import { ChatTree } from "./chat-tree";
import "./chat.css";
import {
  exportBackup,
  importConversation,
  isSourcePreview,
  printConversation,
} from "./conversation-file";
import type {
  ChatDocument,
  GeneratedFile,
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
  report: (event: { step?: string; file?: GeneratedFile; fileError?: string; fileOnly?: boolean }) => void,
) {
  const latest = messages.at(-1);
  const refersToImage = /\b(imagen(?:es)?|capturas?|fotos?|pantallas?|diagramas?)\b/i.test(
    (latest?.text || "").normalize("NFD").replace(/\p{Mark}/gu, ""),
  );
  const response = await authenticated(api + "/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      messages: messages.slice(-80).map(({ role, text, images, documents }, index, recent) => ({
        role,
        text,
        images: (index === recent.length - 1 || (refersToImage && !recent.slice(index + 1).some(message => message.images?.length))) ? images : undefined,
        documents: !recent.slice(index + 1).some(message => message.documents?.length) ? documents?.filter(doc => !doc.indexedAs) : undefined,
        indexedFiles: documents?.flatMap(doc => doc.indexedAs ? [doc.indexedAs] : []),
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
        report(event);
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
  const [documents, setDocuments] = useState<ChatDocument[]>([]);
  const attaching = useRef(false);
  const originals = useRef(new Map<ChatDocument, File>());
  const [documentStep, setDocumentStep] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [storageError, setStorageError] = useState("");
  const [ready, setReady] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [provider, setProvider] = useState("");
  const [section, setSection] = useState<"chat" | "usage" | "documents">("chat");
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
  const [showJump, setShowJump] = useState(false);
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
          localStorage.getItem(scoped(preferencesKey)) || "null",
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
    void loadHistory()
      .then(([items, folders]) => {
        if (mounted) {
          setHistory(items);
          setSpaces(
            folders.sort((a, b) => a.name.localeCompare(b.name, "es-MX")),
          );
        }
      })
      .catch(() => {
        if (mounted) setStorageError("No se pudo cargar el historial de la cuenta.");
      })
      .finally(() => {
        if (mounted) setReady(true);
      });
    void authenticated(api + "/api/status")
      .then((response) => response.json())
      .then(({ mode }) => {
        if (mounted)
          setProvider(
            { demo: "Modo demo", azure: "Azure OpenAI", openai: "OpenAI", local: "Qwen3 local" }[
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

  function jumpToLatest() {
    const view = viewport.current;
    follow.current = true;
    if (view) view.scrollTop = view.scrollHeight;
    setShowJump(false);
  }

  useEffect(() => {
    const view = viewport.current;
    const transcript = view?.querySelector(".transcript");
    if (!view || !transcript) {
      setShowJump(false);
      return;
    }
    const observer = new ResizeObserver(() => {
      if (follow.current) view.scrollTop = view.scrollHeight;
      setShowJump(view.scrollHeight - view.scrollTop - view.clientHeight > 48);
    });
    observer.observe(view);
    observer.observe(transcript);
    return () => observer.disconnect();
  }, [selected, section, messages.length]);

  function changeSettings(next: Preferences) {
    setSettings(next);
    try {
      localStorage.setItem(scoped(preferencesKey), JSON.stringify(next));
    } catch {
      setStorageError(
        "No se pudieron guardar las preferencias en la cuenta.",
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
      setStorageError("No se pudo guardar el historial en la cuenta."),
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
    setDocuments([]);
    originals.current.clear();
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
      const space = { id: editingSpace?.id ?? uuid(), name };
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

  async function attachFiles(files: File[]) {
    if (!files.length || attaching.current) return;
    const pictures = files.filter(file => /^image\/(png|jpeg|webp|gif)$/.test(file.type));
    const filesToRead = files.filter(file => !pictures.includes(file));
    if (images.length + pictures.length > 5 || pictures.some(file => file.size > 2 * 1024 * 1024)) {
      setError("Puedes adjuntar hasta cinco imágenes de 2 MB cada una.");
      return;
    }
    if (documents.length + filesToRead.length > 3 || filesToRead.some(file =>
      file.size > 10 * 1024 * 1024 || !/\.(pdf|docx?|txt|md|csv)$/i.test(file.name))) {
      setError("Puedes adjuntar hasta tres documentos PDF, Word, TXT, Markdown o CSV de 10 MB cada uno.");
      return;
    }
    attaching.current = true;
    setFileBusy(true);
    try {
      const attachments = await Promise.all(pictures.map(readImage));
      const extracted: ChatDocument[] = [];
      let available = 12000 - documents.reduce((count, item) => count + item.text.length, 0);
      for (const file of filesToRead) {

        const base64 = (await readImage(file)).split(",")[1];
        const response = await authenticated(api + "/api/chat/document", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: file.name, base64 }),
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "No se pudo leer el documento.");
        const text = data.text.slice(0, available);
        const document = { name: data.name, text, truncated: data.truncated || text.length < data.text.length };
        extracted.push(document);
        if (/\.(pdf|docx|txt|md)$/i.test(file.name)) originals.current.set(document, file);
        available -= text.length;
      }
      setImages(previous => [...previous, ...attachments]);
      setDocuments(previous => [...previous, ...extracted]);
      setError("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudieron leer los adjuntos.");
    } finally {
      attaching.current = false;
      setFileBusy(false);
    }
  }

  async function indexAttachment(document: ChatDocument) {
    const file = originals.current.get(document);
    if (!file || fileBusy || stream.current) return;
    setFileBusy(true);
    setError("");
    const call = async (path: string, options?: RequestInit) => {
      const response = await authenticated(api + "/api/documents" + path, options);
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "No se pudo indexar el adjunto.");
      return data;
    };
    try {
      setDocumentStep(`Subiendo ${file.name} para indexar…`);
      const form = new FormData();
      form.append("file", file);
      const { saved } = await call("/upload", { method: "POST", body: form });
      const job = await call("/index", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ blob_name: saved }) });
      if (job.status !== "skipped") {
        let done = false;
        for (let attempt = 0; attempt < 120; attempt++) {
          const jobs = await call("/jobs");
          const current = jobs.find((entry: { job_id: string }) => entry.job_id === job.job_id);
          if (current?.status === "error") throw new Error(current.error || "La indexación falló.");
          if (current?.status === "done") { done = true; break; }
          setDocumentStep(`Indexando ${saved}… ${current?.progress ?? 0}% ${current?.step || ""}`);
          await new Promise(resolve => setTimeout(resolve, 1500));
        }
        if (!done) throw new Error("La indexación sigue en curso. Consulta el progreso en Archivos.");
      }
      setDocuments(previous => previous.map(item => item === document ? { ...item, text: "", truncated: false, indexedAs: saved } : item));
      originals.current.delete(document);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo indexar el adjunto.");
    } finally {
      setDocumentStep("");
      setFileBusy(false);
    }
  }

  function attach(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = "";
    void attachFiles(files);
  }

  function pasteImages(event: ClipboardEvent<HTMLTextAreaElement>) {
    const files = Array.from(event.clipboardData.files).filter(file => file.type.startsWith("image/"));
    if (!files.length) return;
    if (!event.clipboardData.getData("text/plain")) event.preventDefault();
    void attachFiles(files);
  }

  async function exportReply(message: Message, format: "word" | "xlsx" | "pdf" | "md") {
    const transcript = viewport.current?.querySelector<HTMLElement>(".transcript");
    const article = transcript?.querySelector<HTMLElement>(`[data-message="${message.id}"]`);
    if (!transcript || !article || fileBusy || stream.current) return;
    const title = active?.title || "Respuesta ADA";
    setError("");
    setFileBusy(true);
    try {
      if (format === "md") saveText(message.text, title, "md", "text/markdown");
      else if (format === "word") {
        const { exportWord } = await import("./word-export");
        await exportWord({ id: message.id, title, updatedAt: Date.now(), messages: [message] }, transcript);
      } else if (format === "xlsx") {
        const tables = Array.from(article.querySelectorAll<HTMLTableElement>(".answer table"));
        const grids = tables.map(tableGrid);
        const rows = grids.length ? grids.flatMap((grid, index) => index ? [[], ...grid] : grid) :
          [[{ value: "Respuesta", header: true, rows: 1, columns: 1 }],
           ...message.text.split("\n").filter(Boolean).map(value => [{ value, header: false, rows: 1, columns: 1 }])];
        await saveXlsx(rows, title, { header: appearance.tableHeader,
          headerInk: tableTextColor(appearance.tableHeader), border: appearance.tableBorder });
      } else {
        transcript.dataset.printReply = "";
        article.dataset.printTarget = "";
        try {
          await Promise.allSettled(Array.from(article.querySelectorAll("img"), image => image.decode()));
          printConversation(title);
        } finally {
          delete transcript.dataset.printReply;
          delete article.dataset.printTarget;
        }
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo exportar la respuesta.");
    } finally {
      setFileBusy(false);
    }
  }

  async function send(event: FormEvent) {
    event.preventDefault();
    const text = draft.trim();
    if (!ready || stream.current || fileBusy || (!text && !images.length && !documents.length))
      return;
    const outgoing: Message = {
      id: uuid(),
      role: "user",
      text,
      images,
      documents,
    };
    // A stopped request can leave a user message without a corresponding reply.
    const conversationMessages = [...messages, outgoing];
    const requestMessages = conversationMessages.filter(
      (message) => message.text || message.images?.length || message.documents?.length,
    );
    const reply: Message = {
      id: uuid(),
      role: "assistant",
      text: "",
    };
    const chat = {
      id: selected ?? uuid(),
      title:
        active?.title ??
        (text.replace(/\s+/g, " ").slice(0, 64) || "Consulta con adjuntos"),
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
    setDocuments([]);
    originals.current.clear();
    setError("");
    setPending(true);
    updateChat(chat);
    persist({ ...chat, messages: conversationMessages });
    let answer = "";
    let usage: TokenUsage | undefined;
    let sources: SourcePreview[] | undefined;
    let generatedFile: GeneratedFile | undefined;
    let fileOnly = false;
    let fileFailed = false;
    const steps: string[] = [];
    let frame = 0;
    const withReply = () => ({
      ...chat,
      messages:
        answer || usage || sources?.length || steps.length || generatedFile
          ? [
              ...conversationMessages,
              { ...reply, text: answer, usage, sources, sourcesVerified: !!sources?.length, steps: [...steps], generatedFile, fileOnly },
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
        ({ step, file, fileError, fileOnly: only }) => {
          if (only) fileOnly = true;
          if (step && steps.at(-1) !== step) {
            steps.push(step);
            updateChat(withReply());
          }
          if (file) generatedFile = { name: file.name, path: file.path };
          if (fileError) { fileFailed = true; setError(fileError); }
        },
      );
      if (!answer && !fileFailed) setError("El modelo devolvió una respuesta vacía.");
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
        {identity() === "admin" && provider === "Qwen3 local" && (
          <button type="button" className="new-chat sidebar-minutes"
            aria-pressed={section === "documents"}
            onClick={() => { setSection("documents"); setDrawer(false); }}>
            Archivos
          </button>
        )}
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
        <button className="sidebar-settings-button" style={{overflowWrap: "anywhere"}} onClick={() => void logout()}>
          Cerrar sesión · {identity()}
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
            {section === "chat" ? (active?.title ?? "Nuevo chat") : section === "documents" ? "Archivos" : "Consumo"}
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
        {section === "documents" && <DocumentsPanel api={api} />}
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
                const remaining = view.scrollHeight - view.scrollTop - view.clientHeight;
                follow.current = remaining <= 48;
                setShowJump(!follow.current);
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
                            {!!message.steps?.length && (streaming || !message.fileOnly) &&
                              <ToolActivity steps={message.steps} running={streaming} />}
                            {message.text ? (
                              <Answer
                                text={message.text}
                                pending={streaming}
                                api={api}
                                appearance={appearance}
                              />
                            ) : (streaming && !message.steps?.length) ? (
                              <p className="waiting">
                                {streaming
                                  ? "Preparando respuesta…"
                                  : "El proveedor registró uso sin devolver texto."}
                              </p>
                            ) : null}
                            {message.generatedFile && <div className="chat-generated-file">
                              <a className="generated-file-tag" download={message.generatedFile.name}
                                aria-label={`Descargar ${message.generatedFile.name}`}
                                onClick={async event => {
                                  event.preventDefault();
                                  const link = event.currentTarget;
                                  const response = await authenticated(link.href);
                                  if (!response.ok) return setStorageError("No se pudo descargar el archivo.");
                                  const download = document.createElement("a");
                                  download.href = URL.createObjectURL(await response.blob());
                                  download.download = link.download;
                                  download.click();
                                  setTimeout(() => URL.revokeObjectURL(download.href), 30000);
                                }}
                                href={api + "/api/chat/file?" + new URLSearchParams({ path: message.generatedFile.path })}>
                                <span aria-hidden="true">↓</span> {message.generatedFile.name}
                              </a>
                              {!message.fileOnly && <small>Guardado en {message.generatedFile.path}</small>}
                            </div>}
                            {!streaming && message.text && !message.fileOnly && <details className="reply-export">
                              <summary>Exportar respuesta</summary>
                              <div className="document-actions">
                                {([["word", "Word"], ["xlsx", "Excel"], ["pdf", "Guardar como PDF"], ["md", "Markdown"]] as const)
                                  .map(([format, label]) => <button key={format} type="button" disabled={fileBusy || pending}
                                    onClick={() => void exportReply(message, format)}>{label}</button>)}
                              </div>
                            </details>}
                            {message.sourcesVerified && !!message.sources?.length && (
                              <SourcePreviews sources={message.sources} />
                            )}
                          </>
                        ) : (
                          <div className="user-bubble">
                            {message.text && <div>{message.text}</div>}
                            {message.documents?.map((document, index) =>
                              <p key={index}>{document.name}{document.truncated && " · texto parcial"}</p>)}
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
              {showJump && (
                <button
                  className="jump-latest"
                  type="button"
                  aria-label="Ir al último mensaje"
                  title="Ir al último mensaje"
                  onClick={jumpToLatest}
                >
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                    strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M12 4v16m-7-7 7 7 7-7" />
                  </svg>
                </button>
              )}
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
                {documentStep && <p role="status">{documentStep}</p>}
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
                {!!documents.length && <div className="composer-documents">
                  {documents.map((document, index) => <span key={index}>
                    {document.name}{document.indexedAs ? " · indexado" : document.truncated ? " · texto parcial" : ""}{" "}
                    {identity() === "admin" && provider === "Qwen3 local" && originals.current.has(document) && <>
                      {document.truncated && <small>¿Quieres indexarlo para consultar el documento completo? </small>}
                      <button type="button" disabled={fileBusy || pending}
                        onClick={() => void indexAttachment(document)}>Indexar documento</button>{" "}
                    </>}
                    <button type="button" aria-label={`Quitar ${document.name}`}
                      disabled={fileBusy} onClick={() => { originals.current.delete(document); setDocuments(previous => previous.filter((_, i) => i !== index)); }}>×</button>
                  </span>)}
                </div>}
                <textarea
                  ref={input}
                  onPaste={pasteImages}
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
                    accept="image/png,image/jpeg,image/webp,image/gif,.pdf,.doc,.docx,.txt,.md,.csv"
                    multiple
                    onChange={attach}
                  />
                  <button
                    type="button"
                    className="attach"
                    onClick={() => picker.current?.click()}
                  >
                    ＋ Adjuntar archivos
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
                        !ready || fileBusy || (!draft.trim() && !images.length && !documents.length)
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
