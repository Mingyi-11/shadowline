"use client";

import { useEffect, useMemo, useRef, useState } from "react";

type Sentence = { text: string; start: number; end: number; confidence: number; done?: boolean };
type StudyProject = {
  id: string; title: string; createdAt: number; updatedAt: number; lastOpenedAt: number;
  audioName: string; pdfName: string; duration: number; sentences: Sentence[];
  status: "ready" | "processing"; audioUrl?: string;
};
type WordNote = { word: string; note: string; example: string; projectIds: string[]; learned?: boolean; definition?: string; phonetic?: string; audio?: string };
type Screen = "library" | "create" | "reader" | "vocab" | "settings";

const DB_NAME = "shadowline-local";
const DB_VERSION = 1;
const PROJECTS = "projects";
const FILES = "files";
const WORDS = "words";

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(PROJECTS)) db.createObjectStore(PROJECTS, { keyPath: "id" });
      if (!db.objectStoreNames.contains(FILES)) db.createObjectStore(FILES);
      if (!db.objectStoreNames.contains(WORDS)) db.createObjectStore(WORDS, { keyPath: "word" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function dbPut(store: string, value: unknown, key?: IDBValidKey) {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(store, "readwrite");
    key === undefined ? tx.objectStore(store).put(value) : tx.objectStore(store).put(value, key);
    tx.oncomplete = () => resolve(); tx.onerror = () => reject(tx.error);
  });
  db.close();
}
async function dbGet<T>(store: string, key: IDBValidKey): Promise<T | undefined> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const request = db.transaction(store).objectStore(store).get(key);
    request.onsuccess = () => { resolve(request.result as T); db.close(); };
    request.onerror = () => reject(request.error);
  });
}
async function dbAll<T>(store: string): Promise<T[]> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const request = db.transaction(store).objectStore(store).getAll();
    request.onsuccess = () => { resolve(request.result as T[]); db.close(); };
    request.onerror = () => reject(request.error);
  });
}
async function dbDelete(store: string, key: IDBValidKey) {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(store, "readwrite"); tx.objectStore(store).delete(key);
    tx.oncomplete = () => resolve(); tx.onerror = () => reject(tx.error);
  });
  db.close();
}

const clock = (n: number) => `${Math.floor(n / 60)}:${Math.floor(n % 60).toString().padStart(2, "0")}`;
const splitSentences = (text: string) => text.replace(/\s+/g, " ").trim().match(/[^.!?。！？]+[.!?。！？”’"]*/g)?.map(x => x.trim()).filter(x => x.length > 2) || [];
const wordsIn = (s: string) => (s.match(/[A-Za-z]+(?:[’'-][A-Za-z]+)*/g) || []).length;
const uid = () => crypto.randomUUID();

function proportionalTimes(lines: string[], duration: number): Sentence[] {
  const total = lines.reduce((n, s) => n + Math.max(2, wordsIn(s)), 0);
  let elapsed = 0;
  return lines.map(text => {
    const start = elapsed;
    elapsed += duration * Math.max(2, wordsIn(text)) / total;
    return { text, start, end: elapsed, confidence: .45 };
  });
}

function alignWithChunks(lines: string[], chunks: { text: string; timestamp: [number, number] }[], duration: number): Sentence[] {
  if (!chunks?.length) return proportionalTimes(lines, duration);
  const normalized = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
  const words = chunks.flatMap(chunk => normalized(chunk.text).split(" ").filter(Boolean).map(word => ({ word, start: chunk.timestamp[0], end: chunk.timestamp[1] })));
  let cursor = 0;
  return lines.map((text, i) => {
    const target = normalized(text).split(" ").filter(Boolean);
    let best = cursor;
    let bestScore = -1;
    for (let pos = cursor; pos < Math.min(words.length, cursor + target.length + 18); pos++) {
      const sample = words.slice(pos, pos + target.length).map(w => w.word);
      const hits = target.filter((w, x) => sample.slice(Math.max(0, x - 2), x + 3).includes(w)).length;
      if (hits > bestScore) { bestScore = hits; best = pos; }
    }
    const start = words[best]?.start ?? (i ? 0 : 0);
    const endIndex = Math.min(words.length - 1, best + Math.max(1, target.length) - 1);
    const end = words[endIndex]?.end ?? duration;
    cursor = Math.min(words.length, endIndex + 1);
    return { text, start: Math.max(0, start - .08), end: Math.min(duration, Math.max(start + .4, end + .12)), confidence: Math.min(.98, Math.max(.35, bestScore / Math.max(1, target.length))) };
  });
}

export default function Home() {
  const audioRef = useRef<HTMLAudioElement>(null);
  const stopAt = useRef<number | null>(null);
  const fileAudio = useRef<HTMLInputElement>(null);
  const filePdf = useRef<HTMLInputElement>(null);
  const [screen, setScreen] = useState<Screen>("library");
  const [projects, setProjects] = useState<StudyProject[]>([]);
  const [words, setWords] = useState<WordNote[]>([]);
  const [project, setProject] = useState<StudyProject | null>(null);
  const [audioUrl, setAudioUrl] = useState("");
  const [active, setActive] = useState<number | null>(null);
  const [current, setCurrent] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [selectedWord, setSelectedWord] = useState("");
  const [wordDraft, setWordDraft] = useState<WordNote | null>(null);
  const [querying, setQuerying] = useState(false);
  const [queryError, setQueryError] = useState("");
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState("recent");
  const [title, setTitle] = useState("");
  const [audioFile, setAudioFile] = useState<File | null>(null);
  const [pdfFile, setPdfFile] = useState<File | null>(null);
  const [extracted, setExtracted] = useState("");
  const [stage, setStage] = useState(0);
  const [status, setStatus] = useState("");
  const [toast, setToast] = useState("");

  const flash = (message: string) => { setToast(message); setTimeout(() => setToast(""), 2200); };
  const refresh = async () => {
    setProjects(await dbAll<StudyProject>(PROJECTS));
    setWords(await dbAll<WordNote>(WORDS));
  };

  useEffect(() => { (async () => {
    await openDb();
    const list = await dbAll<StudyProject>(PROJECTS);
    setProjects(list); setWords(await dbAll<WordNote>(WORDS));
  })(); }, []);

  const openProject = async (item: StudyProject) => {
    if (audioUrl.startsWith("blob:")) URL.revokeObjectURL(audioUrl);
    let url = item.audioUrl || "";
    if (!url) { const blob = await dbGet<Blob>(FILES, `${item.id}:audio`); if (blob) url = URL.createObjectURL(blob); }
    const updated = { ...item, lastOpenedAt: Date.now() };
    await dbPut(PROJECTS, updated);
    setProject(updated); setAudioUrl(url); setActive(null); setCurrent(0); setScreen("reader");
  };

  const removeProject = async (item: StudyProject) => {
    if (!confirm(`确定删除“${item.title}”吗？音频、PDF、时间调整和学习进度都会从本机删除。`)) return;
    await Promise.all([dbDelete(PROJECTS, item.id), dbDelete(FILES, `${item.id}:audio`), dbDelete(FILES, `${item.id}:pdf`)]);
    for (const word of words) {
      const ids = word.projectIds.filter(id => id !== item.id);
      ids.length ? await dbPut(WORDS, { ...word, projectIds: ids }) : await dbDelete(WORDS, word.word);
    }
    await refresh(); flash("学习项目已删除");
  };

  const extractPdf = async (file: File) => {
    setStatus("正在本机提取 PDF 文字…"); setStage(18);
    const pdfjs = await import(/* @vite-ignore */ "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.10.38/pdf.min.mjs");
    pdfjs.GlobalWorkerOptions.workerSrc = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.10.38/pdf.worker.min.mjs";
    const doc = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
    const pages: string[] = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const content = await (await doc.getPage(i)).getTextContent();
      pages.push(content.items.map((x: { str?: string }) => x.str || "").join(" "));
      setStage(18 + Math.round(i / doc.numPages * 24));
    }
    return pages.join("\n").replace(/Page \d+ of \d+/gi, "").replace(/\s+/g, " ").trim();
  };

  const decodeMono16k = async (file: File) => {
    const ctx = new AudioContext();
    const decoded = await ctx.decodeAudioData(await file.arrayBuffer());
    const offline = new OfflineAudioContext(1, Math.ceil(decoded.duration * 16000), 16000);
    const source = offline.createBufferSource(); source.buffer = decoded; source.connect(offline.destination); source.start();
    const rendered = await offline.startRendering(); await ctx.close();
    return { samples: rendered.getChannelData(0).slice(), duration: decoded.duration };
  };

  const transcribe = (samples: Float32Array): Promise<{ text: string; chunks: { text: string; timestamp: [number, number] }[] }> => new Promise((resolve, reject) => {
    const worker = new Worker("/transcribe-worker.js", { type: "module" });
    worker.onmessage = (e) => {
      if (e.data.type === "progress") { setStatus(e.data.message); setStage(45 + Math.round(e.data.progress * .42)); }
      if (e.data.type === "complete") { resolve(e.data.result); worker.terminate(); }
      if (e.data.type === "error") { reject(new Error(e.data.message)); worker.terminate(); }
    };
    worker.onerror = () => reject(new Error("本地识别模型加载失败"));
    worker.postMessage({ samples }, [samples.buffer]);
  });

  const createProject = async () => {
    if (!audioFile || !pdfFile) return flash("请同时选择音频和 PDF");
    try {
      setStage(5); setStatus("正在准备学习项目…");
      const text = extracted || await extractPdf(pdfFile); setExtracted(text);
      const lines = splitSentences(text);
      if (!lines.length) throw new Error("没有从 PDF 中识别到可用正文");
      setStage(44); setStatus("正在解码音频…");
      const { samples, duration } = await decodeMono16k(audioFile);
      let sentences: Sentence[];
      try {
        const result = await transcribe(samples);
        sentences = alignWithChunks(lines, result.chunks, duration);
      } catch {
        sentences = proportionalTimes(lines, duration);
        flash("模型暂时不可用，已先按句长生成时间，可在跟读页微调");
      }
      setStage(93); setStatus("正在保存到本机…");
      const id = uid();
      const item: StudyProject = { id, title: title.trim() || pdfFile.name.replace(/\.pdf$/i, ""), createdAt: Date.now(), updatedAt: Date.now(), lastOpenedAt: Date.now(), audioName: audioFile.name, pdfName: pdfFile.name, duration, sentences, status: "ready" };
      await Promise.all([dbPut(PROJECTS, item), dbPut(FILES, audioFile, `${id}:audio`), dbPut(FILES, pdfFile, `${id}:pdf`)]);
      setStage(100); await refresh(); await openProject(item);
      setAudioFile(null); setPdfFile(null); setExtracted(""); setTitle(""); setStatus("");
    } catch (error) { setStatus(""); setStage(0); flash(error instanceof Error ? error.message : "创建失败，请重试"); }
  };

  const saveProject = async (next: StudyProject) => {
    setProject(next); await dbPut(PROJECTS, { ...next, updatedAt: Date.now() }); setProjects(p => p.map(x => x.id === next.id ? next : x));
  };
  const playLine = (i: number) => {
    if (!audioRef.current || !project) return;
    audioRef.current.currentTime = project.sentences[i].start; stopAt.current = project.sentences[i].end;
    setActive(i); audioRef.current.play();
  };
  const nudge = async (field: "start" | "end", amount: number) => {
    if (!project || active === null) return;
    const sentences = [...project.sentences]; const s = { ...sentences[active] };
    s[field] = Math.max(field === "start" ? (sentences[active - 1]?.start || 0) : s.start + .1, Math.min(s[field] + amount, field === "end" ? project.duration : s.end - .1));
    sentences[active] = s; await saveProject({ ...project, sentences }); flash(`${field === "start" ? "起点" : "终点"}已调整`);
  };
  const chooseWord = (raw: string) => {
    const word = raw.toLowerCase().replace(/^[^a-z]+|[^a-z'-]+$/g, ""); if (!word) return;
    const existing = words.find(x => x.word === word);
    setSelectedWord(word); setWordDraft(existing || { word, note: "", example: "", projectIds: project ? [project.id] : [] }); setQueryError("");
  };
  const saveWord = async () => {
    if (!wordDraft) return;
    const next = { ...wordDraft, projectIds: Array.from(new Set([...wordDraft.projectIds, ...(project ? [project.id] : [])])) };
    await dbPut(WORDS, next); await refresh(); setWordDraft(next); flash("已保存到生词本");
  };
  const lookup = async () => {
    if (!wordDraft) return; setQuerying(true); setQueryError("");
    try {
      const response = await fetch(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(wordDraft.word)}`);
      if (!response.ok) throw new Error();
      const [entry] = await response.json();
      const meaning = entry.meanings?.[0];
      const definition = meaning ? `${meaning.partOfSpeech || ""} · ${meaning.definitions?.[0]?.definition || ""}` : "暂无释义";
      const phonetic = entry.phonetic || entry.phonetics?.find((x: { text?: string }) => x.text)?.text || "";
      const audio = entry.phonetics?.find((x: { audio?: string }) => x.audio)?.audio || "";
      setWordDraft({ ...wordDraft, definition, phonetic, audio });
    } catch { setQueryError("没有查到结果，请检查网络或稍后重试。"); }
    finally { setQuerying(false); }
  };

  const exportData = async () => {
    const fileRows: Record<string, { type: string; data: string }> = {};
    for (const p of projects) for (const kind of ["audio", "pdf"]) {
      const blob = await dbGet<Blob>(FILES, `${p.id}:${kind}`); if (!blob) continue;
      fileRows[`${p.id}:${kind}`] = { type: blob.type, data: await new Promise<string>(r => { const reader = new FileReader(); reader.onload = () => r(String(reader.result)); reader.readAsDataURL(blob); }) };
    }
    const blob = new Blob([JSON.stringify({ version: 1, projects, words, files: fileRows })], { type: "application/json" });
    const link = document.createElement("a"); link.href = URL.createObjectURL(blob); link.download = `shadowline-backup-${new Date().toISOString().slice(0, 10)}.json`; link.click(); URL.revokeObjectURL(link.href);
  };
  const importData = async (file: File) => {
    const data = JSON.parse(await file.text());
    if (data.version !== 1 || !Array.isArray(data.projects)) throw new Error("备份格式不正确");
    for (const p of data.projects) await dbPut(PROJECTS, p);
    for (const w of data.words || []) await dbPut(WORDS, w);
    for (const [key, value] of Object.entries(data.files || {}) as [string, { type: string; data: string }][]) {
      const blob = await fetch(value.data).then(r => r.blob()); await dbPut(FILES, blob, key);
    }
    await refresh(); flash("备份已导入");
  };

  const filtered = useMemo(() => [...projects].filter(p => p.title.toLowerCase().includes(search.toLowerCase())).sort((a, b) => sort === "created" ? b.createdAt - a.createdAt : sort === "progress" ? b.sentences.filter(s => s.done).length / b.sentences.length - a.sentences.filter(s => s.done).length / a.sentences.length : b.lastOpenedAt - a.lastOpenedAt), [projects, search, sort]);
  const nav = (next: Screen) => { setScreen(next); if (next !== "reader") { audioRef.current?.pause(); setProject(null); } };

  return (
    <main className="app-shell">
      <header className="topbar">
        <button className="brand" onClick={() => nav("library")}><span>Shadow</span>Line</button>
        <nav>
          <button className={screen === "library" ? "on" : ""} onClick={() => nav("library")}>学习项目</button>
          <button className={screen === "vocab" ? "on" : ""} onClick={() => nav("vocab")}>生词本</button>
          <button className={screen === "settings" ? "on" : ""} onClick={() => nav("settings")}>本地数据</button>
        </nav>
        <div className="local-badge"><i /> 本地模式</div>
      </header>

      {screen === "library" && <section className="library page">
        <div className="page-title">
          <div><p className="eyebrow">YOUR STUDY LIBRARY</p><h1>我的学习项目</h1><p>每一段声音，都值得慢下来听清楚。</p></div>
          <button className="primary" onClick={() => setScreen("create")}>＋ 新建学习项目</button>
        </div>
        <div className="library-tools">
          <label className="search">⌕ <input value={search} onChange={e => setSearch(e.target.value)} placeholder="搜索学习项目…" /></label>
          <select value={sort} onChange={e => setSort(e.target.value)}><option value="recent">最近学习</option><option value="created">最近创建</option><option value="progress">学习进度</option></select>
        </div>
        <div className="project-grid">
          {filtered.map((item, i) => {
            const done = item.sentences.filter(s => s.done).length, percent = Math.round(done / item.sentences.length * 100);
            return <article className="project-card" key={item.id}>
              <div className={`cover tone-${i % 4}`}><span>{String(i + 1).padStart(2, "0")}</span><b>{item.title.slice(0, 1).toUpperCase()}</b><small>{clock(item.duration)}</small></div>
              <div className="card-body">
                <p className="card-kicker">{item.audioName}</p><h2>{item.title}</h2>
                <div className="meta"><span>{item.sentences.length} 句</span><span>{words.filter(w => w.projectIds.includes(item.id)).length} 个生词</span></div>
                <div className="progress"><i style={{ width: `${percent}%` }} /></div>
                <div className="card-bottom"><span>{percent}% 已完成</span><button onClick={() => openProject(item)}>{percent ? "继续学习" : "开始学习"} →</button></div>
                <div className="card-actions"><button onClick={async () => { const name = prompt("新的学习项目名称", item.title); if (name?.trim()) { await dbPut(PROJECTS, { ...item, title: name.trim() }); refresh(); } }}>重命名</button><button onClick={() => removeProject(item)}>删除</button></div>
              </div>
            </article>;
          })}
        </div>
      </section>}

      {screen === "create" && <section className="create-page page">
        <button className="back" onClick={() => nav("library")}>← 返回学习项目</button>
        <div className="create-head"><p className="eyebrow">NEW STUDY PROJECT</p><h1>创建学习项目</h1><p>选择一份英语音频和对应 PDF，处理只在你的设备上进行。</p></div>
        <div className="create-grid">
          <div className="form-card">
            <label className="field">学习项目名称<input value={title} onChange={e => setTitle(e.target.value)} placeholder="不填写则使用 PDF 文件名" /></label>
            <div className="upload-grid">
              <button className={`dropzone ${audioFile ? "ready" : ""}`} onClick={() => fileAudio.current?.click()}><b>♪</b><strong>{audioFile?.name || "选择英语音频"}</strong><span>MP3、M4A、WAV</span></button>
              <button className={`dropzone ${pdfFile ? "ready" : ""}`} onClick={() => filePdf.current?.click()}><b>文</b><strong>{pdfFile?.name || "选择对应文字稿"}</strong><span>PDF 文件</span></button>
              <input ref={fileAudio} hidden type="file" accept="audio/*" onChange={e => setAudioFile(e.target.files?.[0] || null)} />
              <input ref={filePdf} hidden type="file" accept="application/pdf" onChange={e => setPdfFile(e.target.files?.[0] || null)} />
            </div>
            {extracted && <label className="field">确认提取的正文<textarea value={extracted} onChange={e => setExtracted(e.target.value)} rows={9} /></label>}
            <button className="primary wide" disabled={!audioFile || !pdfFile || !!status} onClick={async () => {
              if (!pdfFile) return;
              if (!extracted) { try { setExtracted(await extractPdf(pdfFile)); setStatus(""); setStage(0); } catch { setStatus(""); flash("PDF 提取失败，请更换文件"); } }
              else createProject();
            }}>{extracted ? "开始本地识别并创建" : "提取 PDF 正文"}</button>
          </div>
          <aside className="privacy-card"><span>LOCAL FIRST</span><h3>材料留在你的设备上</h3><p>音频、PDF、识别文本和学习记录都保存在当前浏览器中。</p><ul><li>浏览器内提取 PDF</li><li>本地模型识别音频</li><li>无需账号与云端空间</li></ul></aside>
        </div>
        {status && <div className="process"><div><strong>{status}</strong><span>{stage}%</span></div><i><b style={{ width: `${stage}%` }} /></i><small>{stage < 45 ? "正在准备材料" : stage < 90 ? "首次使用需要下载本地模型，请保持页面打开" : "即将完成"}</small></div>}
      </section>}

      {screen === "reader" && project && <section className="reader-page">
        <div className="reader-top"><button className="back" onClick={() => nav("library")}>← 所有学习项目</button><div><p className="eyebrow">NOW STUDYING</p><h1>{project.title}</h1></div><span>{project.sentences.filter(s => s.done).length}/{project.sentences.length} 句完成</span></div>
        <div className="reader-layout">
          <section className="reader-paper">
            <audio ref={audioRef} src={audioUrl} onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onTimeUpdate={e => { setCurrent(e.currentTarget.currentTime); if (stopAt.current && e.currentTarget.currentTime >= stopAt.current) { e.currentTarget.pause(); stopAt.current = null; } }} />
            <div className="audio-card"><button className="main-play" onClick={() => audioRef.current?.paused ? audioRef.current.play() : audioRef.current?.pause()}>{playing ? "Ⅱ" : "▶"}</button><div><div><span>{playing ? "正在播放" : active === null ? "选择一句开始" : "轮到你跟读"}</span><span>{clock(current)} / {clock(project.duration)}</span></div><input type="range" min="0" max={project.duration} step=".1" value={current} onChange={e => { if (audioRef.current) audioRef.current.currentTime = Number(e.target.value); stopAt.current = null; setCurrent(Number(e.target.value)); }} /></div><button className="speed" onClick={() => { if (!audioRef.current) return; audioRef.current.playbackRate = audioRef.current.playbackRate === 1 ? .8 : audioRef.current.playbackRate === .8 ? 1.2 : 1; flash(`${audioRef.current.playbackRate}× 速度`); }}>速度</button></div>
            <div className="transcript-head"><div><p className="eyebrow">TRANSCRIPT</p><h2>逐句精听</h2></div><span>点击句子播放 · 点击单词记笔记</span></div>
            <article className="transcript" onMouseUp={() => { const x = window.getSelection()?.toString().trim() || ""; if (/^[A-Za-z]+(?:[’'-][A-Za-z]+)?$/.test(x)) chooseWord(x); }}>
              {project.sentences.map((sentence, i) => <button key={i} className={`sentence ${active === i ? "active" : ""} ${sentence.done ? "done" : ""}`} onClick={e => { const target = e.target as HTMLElement; if (target.dataset.word) { e.stopPropagation(); chooseWord(target.dataset.word); } else playLine(i); }}>
                <span className="line-no">{String(i + 1).padStart(2, "0")}</span><span className="sentence-copy">{sentence.text.split(/(\s+)/).map((part, n) => { const key = part.toLowerCase().replace(/^[^a-z]+|[^a-z'-]+$/g, ""); const known = words.some(w => w.word === key); return key ? <span key={n} data-word={key} className={known ? "known" : ""}>{part}</span> : part; })}</span><span className="line-end"><small>{clock(sentence.start)}</small><i title={`对齐可信度 ${Math.round(sentence.confidence * 100)}%`} className={sentence.confidence < .55 ? "low" : ""} /></span>
              </button>)}
            </article>
          </section>
          <aside className="notebook">
            <div className="notebook-title"><span>VOCABULARY</span><strong>生词笔记</strong></div>
            {wordDraft ? <div className="note-editor">
              <h3>{selectedWord}</h3>
              {wordDraft.phonetic && <p className="phonetic">{wordDraft.phonetic} {wordDraft.audio && <button onClick={() => new Audio(wordDraft.audio).play()}>▶ 发音</button>}</p>}
              {wordDraft.definition && <div className="definition">{wordDraft.definition}</div>}
              {queryError && <p className="error">{queryError}</p>}
              <button className="lookup" onClick={lookup} disabled={querying}>{querying ? "查询中…" : wordDraft.definition ? "更新释义" : "查释义"}</button>
              <label>我的笔记<textarea value={wordDraft.note} onChange={e => setWordDraft({ ...wordDraft, note: e.target.value })} placeholder="释义、发音或容易混淆的地方…" /></label>
              <label>我的例句<textarea value={wordDraft.example} onChange={e => setWordDraft({ ...wordDraft, example: e.target.value })} placeholder={`试着用 ${selectedWord} 写一句话…`} /></label>
              <button className="save" onClick={saveWord}>保存到生词本</button>
            </div> : <div className="empty-note"><div>ab</div><h3>点词成册</h3><p>点击正文中的单词，或用鼠标选中一个词，就能写笔记和查释义。</p></div>}
          </aside>
        </div>
        {active !== null && <div className="practice-bar"><div><span>当前句 {active + 1}</span><strong>{playing ? "正在听…" : "轮到你跟读"}</strong></div><button onClick={() => nudge("start", -.25)}>起点 −</button><button onClick={() => nudge("start", .25)}>起点 +</button><button className="bar-play" onClick={() => audioRef.current?.paused ? audioRef.current.play() : audioRef.current?.pause()}>{playing ? "暂停" : "继续"}</button><button onClick={() => nudge("end", -.25)}>终点 −</button><button onClick={() => nudge("end", .25)}>终点 +</button><button onClick={async () => { const sentences = [...project.sentences]; sentences[active] = { ...sentences[active], done: !sentences[active].done }; await saveProject({ ...project, sentences }); }}>{project.sentences[active].done ? "取消完成" : "标为完成"}</button><button onClick={() => playLine(active)}>↻ 重播</button></div>}
      </section>}

      {screen === "vocab" && <section className="vocab-page page">
        <div className="page-title"><div><p className="eyebrow">VOCABULARY</p><h1>总生词本</h1><p>从每个学习项目里收集，再回到原句中复习。</p></div><span className="count">{words.length} 个词</span></div>
        {words.length ? <div className="vocab-layout"><div className="vocab-list">{words.map(w => <button className={selectedWord === w.word ? "on" : ""} key={w.word} onClick={() => chooseWord(w.word)}><strong>{w.word}</strong><span>{w.definition || w.note || "尚未添加释义"}</span><small>来自 {w.projectIds.length} 个学习项目</small></button>)}</div><aside className="vocab-detail">{wordDraft ? <><h2>{wordDraft.word}</h2><p className="phonetic">{wordDraft.phonetic || "尚未查询音标"}</p>{wordDraft.definition && <div className="definition">{wordDraft.definition}</div>}<button className="lookup" onClick={lookup} disabled={querying}>{querying ? "查询中…" : wordDraft.definition ? "更新释义" : "查释义"}</button><label>我的笔记<textarea value={wordDraft.note} onChange={e => setWordDraft({ ...wordDraft, note: e.target.value })} /></label><label>我的例句<textarea value={wordDraft.example} onChange={e => setWordDraft({ ...wordDraft, example: e.target.value })} /></label><button className="save" onClick={saveWord}>保存修改</button><button className="text-danger" onClick={async () => { await dbDelete(WORDS, wordDraft.word); setWordDraft(null); setSelectedWord(""); refresh(); }}>移出生词本</button></> : <p>选择一个生词查看详情。</p>}</aside></div> : <div className="blank-state"><b>ab</b><h2>生词本还是空的</h2><p>进入学习项目，点击不认识的单词即可收藏。</p><button className="primary" onClick={() => nav("library")}>选择学习项目</button></div>}
      </section>}

      {screen === "settings" && <section className="settings-page page">
        <div className="page-title"><div><p className="eyebrow">LOCAL DATA</p><h1>本地数据</h1><p>备份、恢复和管理保存在当前浏览器中的学习内容。</p></div></div>
        <div className="settings-grid"><article><b>⇩</b><h2>导出完整备份</h2><p>包含学习项目、音频、PDF、时间调整、生词和学习进度。大文件导出可能需要一些时间。</p><button className="primary" onClick={exportData}>导出备份</button></article><article><b>⇧</b><h2>导入备份</h2><p>从 ShadowLine 备份文件恢复数据。同名项目会按内部编号更新。</p><label className="import-button">选择备份文件<input hidden type="file" accept=".json" onChange={async e => { const f = e.target.files?.[0]; if (f) try { await importData(f); } catch { flash("备份导入失败"); } }} /></label></article><article><b>◎</b><h2>本地模型</h2><p>语音模型在首次识别时下载并由浏览器缓存。清理浏览器站点数据可释放模型空间。</p><span className="status-good">按需下载 · 本机运行</span></article></div>
        <div className="privacy-note"><strong>你的材料不会上传到 ShadowLine 服务器。</strong><p>“查释义”是唯一的按需联网功能，只会发送当前查询的单词。</p></div>
      </section>}
      {toast && <div className="toast">{toast}</div>}
    </main>
  );
}
