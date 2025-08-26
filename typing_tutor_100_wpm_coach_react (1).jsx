import React, { useEffect, useMemo, useRef, useState } from "react";

export default function TypingTutor() {
  const [mode, setMode] = useState("course");
  const [showKeyboard, setShowKeyboard] = useState(true);
  const [strictCase, setStrictCase] = useState(false);
  const [cursorBlink, setCursorBlink] = useState(true);
  const [goalWPM, setGoalWPM] = useState(() => loadNumber("goalWPM", 100));
  const [targetTime, setTargetTime] = useState(60);
  const [lessonId, setLessonId] = useState(() => loadText("lessonId", "L0"));
  const [text, setText] = useState("");
  const [typed, setTyped] = useState("");
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [endedAt, setEndedAt] = useState<number | null>(null);
  const [idx, setIdx] = useState(0);
  const [errors, setErrors] = useState<number[]>([]);
  const [keyStats, setKeyStats] = useState<Record<string, { hits: number; misses: number }>>(() => loadKeyStats());
  const [sessions, setSessions] = useState<any[]>(() => loadSessions());
  const [processLog, setProcessLog] = useState<any[]>(() => loadProcess());
  const [activeProcId, setActiveProcId] = useState<string | null>(null);
  const [theme, setTheme] = useState(() => loadText("theme", "dark"));
  const inputRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", theme === "dark");
    saveText("theme", theme);
  }, [theme]);
  useEffect(() => saveNumber("goalWPM", goalWPM), [goalWPM]);
  useEffect(() => saveText("lessonId", lessonId), [lessonId]);
  useEffect(() => { try { runSelfTests(); } catch {} }, []);

  const lessons = useMemo(() => buildLessons(), []);
  const currentLesson = lessons.find((l) => l.id === lessonId) || lessons[0];

  useEffect(() => {
    resetAll(currentLesson.generator);
  }, [lessonId, mode]);

  function newProcId() {
    return "S" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  function resetAll(gen?: () => string) {
    const base = gen ? gen() : defaultText();
    setText(base);
    setTyped("");
    setStartedAt(null);
    setEndedAt(null);
    setIdx(0);
    setErrors([]);
    const id = newProcId();
    setActiveProcId(id);
    const rec = { id, ts: Date.now(), mode, lessonId, targetTime, text: base, events: [], summary: null };
    setProcessLog((prev) => {
      const next = [rec, ...prev].slice(0, 50);
      saveProcess(next);
      return next;
    });
  }

  function logEvent(payload: { key: string; expected: string; correct: boolean }) {
    if (!activeProcId) return;
    const t = startedAt ? Math.max(0, Math.round(perf() - startedAt)) : 0;
    const ev = { t, key: payload.key, expected: payload.expected, correct: payload.correct };
    setProcessLog((prev) => {
      const next = prev.map((r) => (r.id === activeProcId ? { ...r, events: r.events.concat([ev]).slice(-10000) } : r));
      saveProcess(next);
      return next;
    });
  }

  function finalizeProcess(summary: any) {
    if (!activeProcId) return;
    setProcessLog((prev) => {
      const next = prev.map((r) => (r.id === activeProcId ? { ...r, summary } : r));
      saveProcess(next);
      return next;
    });
  }

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Tab") { e.preventDefault(); resetAll(currentLesson.generator); return; }
      if (!startedAt && isTypable(e)) setStartedAt(perf());
      if (endedAt) return;
      const expected = text[idx] ?? "";
      if (e.key === "Backspace") {
        if (idx > 0) {
          setIdx(idx - 1);
          setTyped((t) => t.slice(0, -1));
          setErrors((er) => er.filter((pos) => pos !== idx - 1));
        }
        return;
      }
      if (!isTypable(e)) return;
      if (e.code === "Space" || e.key === " ") e.preventDefault();
      const expCmp = strictCase ? expected : (expected || "").toLowerCase();
      const isCorrect = normalizeKey(e.key) === normalizeKey(expCmp);
      const ch = e.key === "Enter" ? "\n" : (e.key.length === 1 ? e.key : "");
      if (ch) setTyped((t) => t + ch);
      setIdx(idx + 1);
      if (!isCorrect) setErrors((er) => [...er, idx]);
      updateKeyStats(setKeyStats, expCmp, isCorrect);
      logEvent({ key: ch || e.key, expected, correct: isCorrect });
      if (mode !== "test" && idx + 1 >= text.length) {
        setEndedAt(perf());
        pushSession();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [idx, text, strictCase, mode, endedAt, startedAt, activeProcId]);

  useEffect(() => {
    if (mode !== "test") return;
    if (!startedAt) return;
    const id = setInterval(() => {
      const elapsed = (perf() - startedAt) / 1000;
      if (elapsed >= targetTime && !endedAt) {
        setEndedAt(perf());
        pushSession();
      }
    }, 50);
    return () => clearInterval(id);
  }, [mode, startedAt, endedAt, targetTime, text, typed]);

  function pushSession() {
    const s = summarizeSession({ text, typed, startedAt, endedAt, errors });
    const next = [s, ...sessions].slice(0, 200);
    setSessions(next);
    saveSessions(next);
    finalizeProcess(s);
  }

  const elapsedMs = useMemo(() => {
    if (!startedAt) return 0;
    const end = endedAt ?? perf();
    return Math.max(0, end - startedAt);
  }, [startedAt, endedAt, idx]);

  const grossWPM = useMemo(() => {
    const chars = typed.length;
    return calcWPM(chars, elapsedMs);
  }, [typed.length, elapsedMs]);

  const accuracy = useMemo(() => {
    const typedCount = typed.length || 1;
    return 100 * (1 - errors.length / typedCount);
  }, [typed.length, errors.length]);

  const adjustedWPM = Math.max(0, grossWPM * (accuracy / 100));
  const progressPct = (idx / Math.max(1, text.length)) * 100;

  const nextChar = text[idx] || "";
  const keyForNext = mapCharToKey(nextChar);

  useEffect(() => { inputRef.current?.focus(); }, [idx]);

  return (
    <div ref={inputRef} tabIndex={0} className={`min-h-screen ${theme === "dark" ? "bg-neutral-950 text-neutral-100" : "bg-neutral-50 text-neutral-900"}`}>
      <header className="sticky top-0 z-10 backdrop-blur bg-black/20 border-b border-white/10">
        <div className="max-w-6xl mx-auto px-4 py-3 flex items-center gap-3">
          <Logo />
          <nav className="flex gap-1 text-sm">
            <Tab active={mode === "course"} onClick={() => setMode("course")} label="Course" />
            <Tab active={mode === "practice"} onClick={() => setMode("practice")} label="Practice" />
            <Tab active={mode === "custom"} onClick={() => setMode("custom")} label="Custom" />
            <Tab active={mode === "test"} onClick={() => setMode("test")} label="1‑Min Test" />
            <Tab active={mode === "coach"} onClick={() => setMode("coach")} label="100 WPM Plan" />
            <Tab active={mode === "stats"} onClick={() => setMode("stats")} label="Progress" />
            <Tab active={mode === "process"} onClick={() => setMode("process")} label="Process" />
          </nav>
          <div className="ml-auto flex items-center gap-2">
            <div className="hidden sm:flex items-center gap-2 text-xs opacity-80">
              <span>Goal</span>
              <input type="range" min={20} max={180} value={goalWPM} onChange={(e) => setGoalWPM(parseInt((e.target as HTMLInputElement).value))} />
              <span className="w-10 text-right">{goalWPM} WPM</span>
            </div>
            <button className="px-2 py-1 rounded-lg bg-white/10 hover:bg-white/15" onClick={() => setTheme(theme === "dark" ? "light" : "dark")}>{theme === "dark" ? "🌙" : "☀️"}</button>
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto p-4">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 sm:gap-3 mb-4">
          <Metric label="WPM (gross)" value={grossWPM.toFixed(1)} sub={`/ ${goalWPM}`} highlight={grossWPM >= goalWPM} />
          <Metric label="WPM (adj)" value={adjustedWPM.toFixed(1)} />
          <Metric label="Accuracy" value={isFinite(accuracy) ? accuracy.toFixed(1) + "%" : "—"} />
          <Metric label="Time" value={formatTime(elapsedMs)} />
        </div>
        <div className="w-full h-2 rounded bg-white/10 overflow-hidden mb-4"><div style={{ width: `${progressPct}%`}} className={`h-full ${progressPct >= 100 ? "bg-lime-500" : "bg-sky-500"}`}/></div>

        {mode === "course" && (
          <section className="grid lg:grid-cols-[280px,1fr] gap-4">
            <aside className="space-y-2">
              <h2 className="text-sm font-semibold opacity-80">Guided Course</h2>
              <div className="space-y-2">
                {lessons.map((l) => (
                  <button key={l.id} onClick={() => setLessonId(l.id)} className={`w-full text-left px-3 py-2 rounded-xl border ${lessonId === l.id ? "bg-sky-500/15 border-sky-500/40" : "border-white/10 hover:bg-white/5"}`}>
                    <div className="text-sm font-semibold">{l.title}</div>
                    <div className="text-xs opacity-70">{l.subtitle}</div>
                  </button>
                ))}
              </div>
              <div className="mt-3 space-y-2">
                <Toggle label="Show keyboard" checked={showKeyboard} onChange={setShowKeyboard} />
                <Toggle label="Strict case" checked={strictCase} onChange={setStrictCase} />
                <Toggle label="Blinking caret" checked={cursorBlink} onChange={setCursorBlink} />
                <button className="w-full px-3 py-2 rounded-xl bg-white/10 hover:bg-white/20" onClick={() => resetAll(currentLesson.generator)}>↻ Restart (Tab)</button>
              </div>
            </aside>
            <PracticeArea {...{ text, typed, idx, errors, nextChar, cursorBlink }} onRestart={() => resetAll(currentLesson.generator)} />
          </section>
        )}

        {mode === "practice" && (
          <section className="grid lg:grid-cols-[320px,1fr] gap-4">
            <aside className="space-y-3">
              <h2 className="text-sm font-semibold opacity-80">Practice Presets</h2>
              <div className="grid grid-cols-2 gap-2">
                <Pill label="Home Row" onClick={() => resetAll(() => genLessonFromCharset("asdf jkl;"))} />
                <Pill label="Top Row" onClick={() => resetAll(() => genLessonFromCharset("qwertyuiop"))} />
                <Pill label="Bottom Row" onClick={() => resetAll(() => genLessonFromCharset("zxcvbnm"))} />
                <Pill label="Numbers" onClick={() => resetAll(() => genLessonFromCharset("1234567890"))} />
                <Pill label="Punctuation" onClick={() => resetAll(() => genLessonFromCharset(".,;:'\"-!?()"))} />
                <Pill label="Code Symbols" onClick={() => resetAll(() => genFromTokens(["{}", "[]", "()", "=>", ";", "!=", "===", "&&", "||", "++"]))} />
                <Pill label="Common Words" onClick={() => resetAll(() => genWords(60))} />
                <Pill label="Pangrams" onClick={() => resetAll(genPangrams)} />
              </div>
              <div className="space-y-2">
                <h3 className="text-xs opacity-70">Options</h3>
                <Toggle label="Show keyboard" checked={showKeyboard} onChange={setShowKeyboard} />
                <Toggle label="Strict case" checked={strictCase} onChange={setStrictCase} />
                <button className="w-full px-3 py-2 rounded-xl bg-white/10 hover:bg-white/20" onClick={() => resetAll()}>↻ Restart (Tab)</button>
              </div>
            </aside>
            <PracticeArea {...{ text, typed, idx, errors, nextChar, cursorBlink }} onRestart={() => resetAll()} />
          </section>
        )}

        {mode === "custom" && (
          <section className="grid lg:grid-cols-[360px,1fr] gap-4">
            <aside className="space-y-2">
              <h2 className="text-sm font-semibold opacity-80">Your Text</h2>
              <textarea
                className="w-full h-40 rounded-xl p-3 bg-white/5 border border-white/10 focus:outline-none focus:ring-2 focus:ring-sky-500"
                placeholder="Paste or type any text here…"
                value={text}
                onChange={(e) => { setText((e.target as HTMLTextAreaElement).value); setTyped(""); setIdx(0); setErrors([]); setStartedAt(null); setEndedAt(null); }}
              />
              <div className="flex gap-2 text-sm">
                <button className="px-3 py-2 rounded-xl bg-white/10 hover:bg-white/20" onClick={() => resetAll(() => text || defaultText())}>Use Above</button>
                <button className="px-3 py-2 rounded-xl bg-white/10 hover:bg-white/20" onClick={() => setText(sampleParagraph)}>Load Sample</button>
              </div>
              <div className="space-y-2 pt-2">
                <Toggle label="Show keyboard" checked={showKeyboard} onChange={setShowKeyboard} />
                <Toggle label="Strict case" checked={strictCase} onChange={setStrictCase} />
                <button className="w-full px-3 py-2 rounded-xl bg-white/10 hover:bg-white/20" onClick={() => resetAll()}>↻ Restart (Tab)</button>
              </div>
            </aside>
            <PracticeArea {...{ text, typed, idx, errors, nextChar, cursorBlink }} onRestart={() => resetAll()} />
          </section>
        )}

        {mode === "test" && (
          <section className="grid lg:grid-cols-[320px,1fr] gap-4">
            <aside className="space-y-3">
              <h2 className="text-sm font-semibold opacity-80">1‑Minute Test</h2>
              <div className="text-sm opacity-80">Type as fast and accurately as you can until the timer ends.</div>
              <div className="flex items-center gap-2">
                <span className="text-xs opacity-70 w-24">Duration</span>
                <input type="range" min={15} max={180} step={15} value={targetTime} onChange={(e) => setTargetTime(parseInt((e.target as HTMLInputElement).value))} />
                <span className="text-xs w-10 text-right">{targetTime}s</span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <Pill label="Words" onClick={() => resetAll(() => genWords(120))} />
                <Pill label="Pangrams" onClick={() => resetAll(genPangrams)} />
                <Pill label="Letters" onClick={() => resetAll(() => genLessonFromCharset("abcdefghijklmnopqrstuvwxyz"))} />
                <Pill label="Numbers" onClick={() => resetAll(() => genLessonFromCharset("1234567890"))} />
              </div>
              <div className="space-y-2">
                <Toggle label="Show keyboard" checked={showKeyboard} onChange={setShowKeyboard} />
                <Toggle label="Strict case" checked={strictCase} onChange={setStrictCase} />
                <button className="w-full px-3 py-2 rounded-xl bg-white/10 hover:bg-white/20" onClick={() => resetAll()}>↻ Restart (Tab)</button>
              </div>
            </aside>
            <PracticeArea {...{ text, typed, idx, errors, nextChar, cursorBlink, timer: targetTime, startedAt, endedAt }} onRestart={() => resetAll()} />
          </section>
        )}

        {mode === "coach" && (
          <CoachPanel />
        )}

        {mode === "stats" && (
          <StatsPanel sessions={sessions} onClear={() => { setSessions([]); saveSessions([]); }} keyStats={keyStats} showKeyboard={showKeyboard} nextKey={keyForNext} />
        )}

        {mode === "process" && (
          <ProcessPanel processLog={processLog} onClear={() => { setProcessLog([]); saveProcess([]); }} />
        )}

        {showKeyboard && (
          <section className="mt-6">
            <Keyboard nextKey={keyForNext} keyStats={keyStats} />
          </section>
        )}

        <footer className="mt-10 pb-10 text-xs opacity-70 text-center">
          Tip: Press <kbd className="px-1 py-0.5 rounded bg-white/10">Tab</kbd> to restart the current exercise. Use <span className="font-mono">Backspace</span> to correct mistakes.
        </footer>
      </main>
    </div>
  );
}

function Logo() {
  return (
    <div className="flex items-center gap-2 select-none">
      <div className="h-7 w-7 rounded-xl bg-gradient-to-br from-sky-500 to-lime-500 grid place-items-center font-bold">T</div>
      <div className="font-semibold tracking-tight">Typing Tutor</div>
      <span className="text-xs opacity-70 ml-1">100 WPM Coach</span>
    </div>
  );
}

function Tab({ active, onClick, label }: { active: boolean; onClick: () => void; label: string }) {
  return (
    <button onClick={onClick} className={`px-3 py-1.5 rounded-xl text-xs font-semibold border ${active ? "bg-white/10 border-white/20" : "border-transparent hover:bg-white/5"}`}>{label}</button>
  );
}

function Metric({ label, value, sub, highlight }: { label: string; value: string; sub?: string; highlight?: boolean }) {
  return (
    <div className={`rounded-xl p-3 border ${highlight ? "border-lime-500/40 bg-lime-500/10" : "border-white/10 bg-white/5"}`}>
      <div className="text-xs opacity-70 mb-1">{label}</div>
      <div className="text-2xl font-bold tabular-nums">{value}{sub ? <span className="text-sm opacity-60 ml-1">{sub}</span> : null}</div>
    </div>
  );
}

function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex items-center justify-between px-3 py-2 rounded-xl border border-white/10 bg-white/5 cursor-pointer select-none">
      <span className="text-sm">{label}</span>
      <input type="checkbox" className="h-4 w-4" checked={checked} onChange={(e) => onChange((e.target as HTMLInputElement).checked)} />
    </label>
  );
}

function Pill({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button onClick={onClick} className="px-3 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-sm">{label}</button>
  );
}

function PracticeArea({ text, typed, idx, errors, nextChar, cursorBlink, onRestart, timer, startedAt, endedAt }: any) {
  const timeLeft = useMemo(() => {
    if (!timer || !startedAt) return null;
    const left = Math.max(0, timer - (endedAt ? (endedAt - startedAt) / 1000 : (perf() - startedAt) / 1000));
    return Math.ceil(left);
  }, [timer, startedAt, endedAt, idx]);

  return (
    <div className="rounded-2xl border border-white/10 bg-white/5 p-4">
      <div className="flex items-center justify-between mb-3">
        <div className="text-sm opacity-70">Focus on accuracy first; speed follows.</div>
        <div className="flex items-center gap-2">
          {typeof timeLeft === "number" && (
            <div className={`px-2 py-1 rounded-lg text-xs font-semibold ${timeLeft <= 5 ? "bg-rose-500/20" : "bg-white/10"}`}>⏱ {timeLeft}s</div>
          )}
          <button className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-sm" onClick={onRestart}>Restart</button>
        </div>
      </div>
      <div className="relative rounded-xl p-4 bg-black/30 min-h-[180px] font-mono text-[15px] leading-7 selection:bg-sky-500/30">
        <RenderText text={text} typed={typed} idx={idx} errors={errors} nextChar={nextChar} cursorBlink={cursorBlink} />
      </div>
      <div className="mt-3 text-xs opacity-70">
        Shortcuts: <kbd className="px-1 py-0.5 rounded bg-white/10">Tab</kbd> restart · <span className="font-mono">Backspace</span> correct · Paste your own text in Custom mode.
      </div>
    </div>
  );
}

function RenderText({ text, typed, idx, errors, nextChar, cursorBlink }: any) {
  const errSet = useMemo(() => new Set(errors), [errors]);
  const before = text.slice(0, idx);
  const after = text.slice(idx + 1);
  return (
    <div className="whitespace-pre-wrap break-words">
      <span className="text-neutral-400">
        {before.split("").map((ch: string, i: number) => (
          <span key={i} className={errSet.has(i) ? "text-rose-400/90" : "text-lime-400/90"}>{ch}</span>
        ))}
      </span>
      <span className={`relative inline-block ${nextChar === "\n" ? "bg-sky-500/20" : "underline decoration-dotted"}`}>
        <span className="text-sky-300">{nextChar || " "}</span>
        <span className={`absolute -left-0.5 -top-0.5 w-0.5 h-5 ${cursorBlink ? "animate-pulse" : ""} bg-sky-400/70`}></span>
      </span>
      <span className="text-neutral-500">{after}</span>
    </div>
  );
}

function Keyboard({ nextKey, keyStats }: { nextKey: string; keyStats: Record<string, { hits: number; misses: number }> }) {
  const rows = [
    ["Esc","F1","F2","F3","F4","F5","F6","F7","F8","F9","F10","F11","F12"],
    ["~","1","2","3","4","5","6","7","8","9","0","-","=","Backspace"],
    ["Tab","Q","W","E","R","T","Y","U","I","O","P","[","]","\\"],
    ["Caps","A","S","D","F","G","H","J","K","L",";","'","Enter"],
    ["Shift","Z","X","C","V","B","N","M",",",".","/","Shift"],
    ["Ctrl","Win","Alt","Space","Alt","Win","Menu","Ctrl"],
  ];

  function cellClass(label: string) {
    const base = "keycap px-3 py-3 rounded-xl text-center border border-black/40 dark:border-black/60 select-none text-[12px] sm:text-xs font-medium shadow-[0_2px_0_0_rgba(0,0,0,0.6),0_10px_18px_rgba(0,0,0,0.5)]";
    const normalizedLabel = label === "Enter" ? "\n" : (label.length === 1 ? label.toLowerCase() : label);
    const hot = normalizedLabel === normalizeKey(nextKey) || (label === "Space" && nextKey === " ");
    let size = "";
    if (label === "Backspace") size = "col-span-2";
    else if (label === "Tab") size = "col-span-2";
    else if (label === "Caps") size = "col-span-2";
    else if (label === "Enter") size = "col-span-2";
    else if (label === "Shift" && rows[4].indexOf(label) === 0) size = "col-span-3";
    else if (label === "Shift") size = "col-span-2";
    else if (label === "Space") size = "col-span-7";

    let acc = 0, tot = 0;
    const statKey = normalizeKey(label.length === 1 ? label : (label === "Enter" ? "\n" : label));
    const stat = keyStats[statKey] || keyStats[(label.toLowerCase ? label.toLowerCase() : label) as string];
    if (stat) { acc = stat.hits; tot = stat.hits + stat.misses; }
    const pct = tot ? Math.round((acc / tot) * 100) : null;
    const heat = pct === null ? "" : pct >= 95 ? "outline outline-1 outline-lime-500/50" : pct >= 85 ? "outline outline-1 outline-amber-500/50" : "outline outline-1 outline-rose-500/50";

    return `${base} ${hot ? "ring-2 ring-sky-400/70" : "ring-0"} ${size} ${heat}`;
  }

  return (
    <div className="kb-case rounded-3xl p-3 sm:p-4 border border-black/60 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]">
      <div className="kb-plate rounded-2xl p-3 sm:p-4">
        <div className="text-sm opacity-70 mb-2">Virtual Keyboard</div>
        <div className="grid gap-2">
          {rows.map((r, ri) => (
            <div key={ri} className="grid grid-cols-15 gap-2">
              {r.map((label, i) => {
                const normalizedLabel = label === "Enter" ? "\n" : (label.length === 1 ? label.toLowerCase() : label);
                const hot = normalizedLabel === normalizeKey(nextKey) || (label === "Space" && nextKey === " ");
                return (
                  <div key={i} className={cellClass(label)} data-pressed={hot ? "true" : "false"}>
                    <div className="pointer-events-none select-none leading-none tracking-wide">{label}</div>
                    <KeyPct stat={keyStats[normalizeKey(label.length === 1 ? label : (label === "Enter" ? "\n" : label))] || keyStats[(label.toLowerCase ? label.toLowerCase() : label) as string]} />
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function KeyPct({ stat }: { stat?: { hits: number; misses: number } }) {
  if (!stat) return <div className="h-1"/>;
  const tot = stat.hits + stat.misses;
  if (tot === 0) return <div className="h-1"/>;
  const pct = Math.round((stat.hits / tot) * 100);
  return <div className="text-[10px] opacity-60 mt-1">{pct}%</div>;
}

function StatsPanel({ sessions, onClear, keyStats, showKeyboard, nextKey }: any) {
  const bestAdj = sessions.reduce((m: number, s: any) => Math.max(m, s.adjustedWPM), 0);
  const avgAdj = sessions.length ? Math.round(sessions.reduce((a: number, b: any) => a + b.adjustedWPM, 0) / sessions.length) : 0;
  return (
    <section className="grid lg:grid-cols-[360px,1fr] gap-4">
      <aside className="space-y-2">
        <div className="rounded-2xl border border-white/10 bg-white/5 p-3">
          <div className="text-sm font-semibold mb-2">Overview</div>
          <div className="grid grid-cols-2 gap-2">
            <Metric label="Best adj WPM" value={bestAdj.toFixed(1)} />
            <Metric label="Avg adj WPM" value={avgAdj.toString()} />
          </div>
          <button className="mt-3 w-full px-3 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-sm" onClick={onClear}>Clear History</button>
        </div>
        {showKeyboard && (
          <div>
            <Keyboard nextKey={nextKey} keyStats={keyStats} />
          </div>
        )}
      </aside>
      <div className="space-y-3">
        <div className="text-sm font-semibold">Recent Sessions</div>
        <div className="grid gap-2">
          {sessions.length === 0 && (
            <div className="text-sm opacity-70">No sessions yet. Do a 1‑minute test or complete a lesson to see your stats here.</div>
          )}
          {sessions.map((s: any, i: number) => (
            <div key={i} className="rounded-xl border border-white/10 bg-white/5 p-3 grid sm:grid-cols-5 gap-2 text-sm">
              <div><div className="opacity-60 text-xs">Date</div><div>{new Date(s.ts).toLocaleString()}</div></div>
              <div><div className="opacity-60 text-xs">Gross WPM</div><div className="tabular-nums">{s.grossWPM.toFixed(1)}</div></div>
              <div><div className="opacity-60 text-xs">Adj WPM</div><div className="tabular-nums">{s.adjustedWPM.toFixed(1)}</div></div>
              <div><div className="opacity-60 text-xs">Accuracy</div><div className="tabular-nums">{s.accuracy.toFixed(1)}%</div></div>
              <div><div className="opacity-60 text-xs">Chars</div><div className="tabular-nums">{s.typedChars}</div></div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

function ProcessPanel({ processLog, onClear }: { processLog: any[]; onClear: () => void }) {
  const [openId, setOpenId] = useState<string | null>(null);
  const dataUri = useMemo(() => {
    try { return "data:application/json;charset=utf-8," + encodeURIComponent(JSON.stringify(processLog)); } catch { return "data:application/json;charset=utf-8,%5B%5D"; }
  }, [processLog]);
  return (
    <section className="space-y-3">
      <div className="flex items-center gap-2">
        <a className="px-3 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-sm" href={dataUri} download="typing-process.json">Export JSON</a>
        <button className="px-3 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-sm" onClick={onClear}>Clear Process</button>
      </div>
      <div className="grid gap-2">
        {processLog.length === 0 && <div className="text-sm opacity-70">No process data yet. Do any exercise to record keystrokes.</div>}
        {processLog.map((r) => (
          <div key={r.id} className="rounded-xl border border-white/10 bg-white/5 p-3 text-sm">
            <div className="grid sm:grid-cols-6 gap-2 items-center">
              <div><div className="opacity-60 text-xs">Start</div><div>{new Date(r.ts).toLocaleString()}</div></div>
              <div><div className="opacity-60 text-xs">Mode</div><div className="tabular-nums">{r.mode}</div></div>
              <div><div className="opacity-60 text-xs">Lesson</div><div className="tabular-nums">{r.lessonId}</div></div>
              <div><div className="opacity-60 text-xs">Events</div><div className="tabular-nums">{r.events.length}</div></div>
              <div><div className="opacity-60 text-xs">Adj WPM</div><div className="tabular-nums">{r.summary ? r.summary.adjustedWPM.toFixed(1) : "—"}</div></div>
              <div className="text-right"><button className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20" onClick={() => setOpenId(openId === r.id ? null : r.id)}>{openId === r.id ? "Hide" : "View"}</button></div>
            </div>
            {openId === r.id && (
              <div className="mt-3 rounded-lg bg-black/30 p-2 font-mono text-xs max-h-64 overflow-auto whitespace-pre-wrap">
                {r.events.slice(0, 500).map((e: any, i: number) => (
                  <div key={i}>t={e.t}ms key={e.key === "\n" ? "\\n" : e.key} exp={e.expected === "\n" ? "\\n" : e.expected} ok={e.correct ? 1 : 0}</div>
                ))}
                {r.events.length > 500 && <div>…</div>}
              </div>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}

function CoachPanel() {
  return (
    <section className="rounded-2xl border border-white/10 bg-white/5 p-4">
      <h2 className="text-lg font-bold mb-1">100 WPM Plan (from 10 WPM → 100 WPM)</h2>
      <p className="text-sm opacity-80 mb-4">Follow this structure. Most people hit 60–80 WPM in 4–6 weeks; 100 WPM may take 8–12+ weeks with daily focused practice.</p>
      <div className="grid md:grid-cols-3 gap-3 text-sm">
        <div className="rounded-xl border border-white/10 bg-black/30 p-3">
          <div className="font-semibold mb-1">Phase 1: Fundamentals (Days 1–7)</div>
          <ul className="list-disc pl-5 space-y-1 opacity-90">
            <li>Posture & hand placement: home row (F & J with bumps).</li>
            <li>Accuracy &gt; speed: target &ge; 97% accuracy.</li>
            <li>Lessons L0–L2, 20‑30 min/day + 1 x 1‑min test.</li>
            <li>Goal: comfortable 20–30 WPM gross.</li>
          </ul>
        </div>
        <div className="rounded-xl border border-white/10 bg-black/30 p-3">
          <div className="font-semibold mb-1">Phase 2: Coverage (Weeks 2–3)</div>
          <ul className="list-disc pl-5 space-y-1 opacity-90">
            <li>Finish L3–L6 (all letters, numbers, punctuation).</li>
            <li>Daily: 15 min drills (weak keys), 10 min random words, 3 x 1‑min tests.</li>
            <li>Goal: 40–60 WPM adj at &ge; 96% accuracy.</li>
          </ul>
        </div>
        <div className="rounded-xl border border-white/10 bg-black/30 p-3">
          <div className="font-semibold mb-1">Phase 3: Speed & Endurance (Weeks 4+)</div>
          <ul className="list-disc pl-5 space-y-1 opacity-90">
            <li>Intervals: 30s fast / 30s easy × 10, 3–4 days/week.</li>
            <li>Endurance: 5‑min and 10‑min pieces at 90% of max speed.</li>
            <li>Daily 1‑min test; review error heatmap and drill worst keys.</li>
            <li>Goal: 80–100 WPM adj at &ge; 95% accuracy.</li>
          </ul>
        </div>
      </div>
      <div className="mt-4 grid md:grid-cols-2 gap-3">
        <div className="rounded-xl border border-white/10 bg-black/30 p-3">
          <div className="font-semibold mb-1">Technique checkpoints</div>
          <ul className="list-disc pl-5 space-y-1 opacity-90">
            <li>Eyes on text; never look at the keyboard (use the on‑screen keyboard only as a hint).</li>
            <li>Relaxed wrists; light, consistent keystrokes.</li>
            <li>Float fingers over home row; return between words.</li>
            <li>Reduce backspaces—trust forward flow and correct next word.</li>
          </ul>
        </div>
        <div className="rounded-xl border border-white/10 bg-black/30 p-3">
          <div className="font-semibold mb-1">Weekly rhythm (example)</div>
          <ul className="list-disc pl-5 space-y-1 opacity-90">
            <li>Mon/Wed/Fri: Intervals + random words + tests</li>
            <li>Tue/Thu: Weak‑key drills + custom text (emails/code)</li>
            <li>Sat: 10‑min endurance + review stats</li>
            <li>Sun: Light session or rest (protect hands)</li>
          </ul>
        </div>
      </div>
    </section>
  );
}

function calcWPM(chars: number, elapsedMs: number) {
  const minutes = elapsedMs / 60000;
  if (minutes <= 0) return 0;
  return (chars / 5) / minutes;
}

function formatTime(ms: number) {
  const s = Math.floor(ms / 1000);
  const mm = Math.floor(s / 60).toString().padStart(2, "0");
  const ss = (s % 60).toString().padStart(2, "0");
  return [mm, ss].join(":");
}

function isTypable(e: KeyboardEvent) {
  if ((e.key || "").length === 1) return true;
  return ["Space", "Enter", "Backspace"].includes(e.code || "") || e.key === "Tab";
}

function normalizeKey(k: string) {
  if (k === " ") return "Space";
  if (k === "Enter") return "\n";
  return k.length === 1 ? k.toLowerCase() : k;
}

function mapCharToKey(ch: string) {
  if (ch === " ") return "Space";
  if (ch === "\n") return "Enter";
  return ch.length === 1 ? ch.toLowerCase() : ch;
}

function defaultText() {
  return genWords(80);
}

function genWords(n: number) {
  const words = COMMON_WORDS as string[];
  const out: string[] = [];
  for (let i = 0; i < n; i++) out.push(words[(Math.random() * words.length) | 0]);
  return out.join(" ");
}

function genPangrams() {
  const list = PANGRAMS as string[];
  return list.join(" \n\n");
}

function genLessonFromCharset(chars: string) {
  const filtered = (COMMON_WORDS as string[]).filter((w) => w.split("").every((c) => c === "'" || c === "-" || chars.includes(c)));
  const bank = filtered.length ? filtered : chars.split("").filter((c) => c.trim().length > 0);
  const words: string[] = [];
  const targetLen = 140;
  while (words.join(" ").length < targetLen) {
    if (filtered.length) {
      words.push(filtered[(Math.random() * filtered.length) | 0]);
    } else {
      const size = 3 + ((Math.random() * 4) | 0);
      let w = "";
      for (let i = 0; i < size; i++) w += bank[(Math.random() * bank.length) | 0];
      words.push(w);
    }
  }
  return words.join(" ");
}

function genFromTokens(tokens: string[]) {
  const words: string[] = [];
  while (words.join(" ").length < 200) {
    words.push(tokens[(Math.random() * tokens.length) | 0]);
  }
  return words.join(" ");
}

const PANGRAMS = [
  "the quick brown fox jumps over a lazy dog",
  "pack my box with five dozen liquor jugs",
  "sphinx of black quartz, judge my vow",
  "how vexingly quick daft zebras jump",
  "waltz, bad nymph, for quick jigs vex",
];

const COMMON_WORDS = (
  "the of and to in is you that it he was for on are as with his they I at be this have from or one had by word but what not all were we when your can said there use an each which she do how their if will up other about out many then them these so some her would make like him into time has look two more write go see number no way could people my than first water been call who oil its now find long down day did get come made may part" +
  " a an am me us our yours mine hers theirs also just even over under again back still while before after above below every most much such few real great small large high low often early late quick slow mind hand work try keep know tell ask want need feel seem leave put mean let help talk turn start might show hear play run move live believe hold bring happen write provide sit stand lose pay meet include continue set learn change lead understand watch follow stop create speak read allow add spend grow open walk win offer remember love consider appear buy wait serve die send expect build stay fall cut reach kill remain push raise pass sell decide return explain hope develop carry break receive agree support hit produce eat cover catch draw choose cause point listen realize place pick wear discuss measure guess finish smile improve sign attend note plan learn type touch focus" 
).split(" ");

const sampleParagraph = `Discipline beats motivation. Build short, consistent sessions. Type with relaxed wrists and a steady rhythm. Watch your error heatmap: drill the keys you miss most. Speed follows accuracy.`;

function loadText(key: string, fallback: string) {
  try { const v = localStorage.getItem(key); return v ?? fallback; } catch { return fallback; }
}
function saveText(key: string, v: string) { try { localStorage.setItem(key, v); } catch {} }
function loadNumber(key: string, fallback: number) {
  try { const v = localStorage.getItem(key); return v ? Number(v) : fallback; } catch { return fallback; }
}
function saveNumber(key: string, v: number) { try { localStorage.setItem(key, String(v)); } catch {} }

function loadKeyStats() {
  try { const raw = localStorage.getItem("keyStats"); return raw ? JSON.parse(raw) : {}; } catch { return {}; }
}
function saveKeyStats(stats: any) { try { localStorage.setItem("keyStats", JSON.stringify(stats)); } catch {} }

function loadSessions() {
  try { const raw = localStorage.getItem("sessions"); return raw ? JSON.parse(raw) : []; } catch { return []; }
}
function saveSessions(arr: any[]) { try { localStorage.setItem("sessions", JSON.stringify(arr)); } catch {} }

function loadProcess() {
  try { const raw = localStorage.getItem("processLog"); return raw ? JSON.parse(raw) : []; } catch { return []; }
}
function saveProcess(arr: any[]) { try { localStorage.setItem("processLog", JSON.stringify(arr)); } catch {} }

function updateKeyStats(setter: React.Dispatch<React.SetStateAction<Record<string, { hits: number; misses: number }>>>, key: string, correct: boolean) {
  if (!key) return;
  setter((prev) => {
    const k = normalizeKey(key);
    const cur = prev[k] || { hits: 0, misses: 0 };
    const next = { ...prev, [k]: { hits: cur.hits + (correct ? 1 : 0), misses: cur.misses + (correct ? 0 : 1) } };
    saveKeyStats(next);
    return next;
  });
}

function summarizeSession({ text, typed, startedAt, endedAt, errors }: any) {
  const elapsed = (endedAt && startedAt) ? (endedAt - startedAt) : 0;
  const gross = calcWPM(typed.length, elapsed);
  const acc = typed.length ? (1 - errors.length / typed.length) * 100 : 0;
  const adj = Math.max(0, gross * (acc / 100));
  return { ts: Date.now(), grossWPM: gross, adjustedWPM: adj, accuracy: acc, typedChars: typed.length, durationMs: elapsed };
}

function buildLessons() {
  return [
    { id: "L0", title: "L0 • Intro: F & J", subtitle: "Home row anchors", generator: () => genLessonFromCharset("fj ") },
    { id: "L1", title: "L1 • Home Row", subtitle: "asdf jkl;", generator: () => genLessonFromCharset("asdf jkl; ") },
    { id: "L2", title: "L2 • Home Words", subtitle: "common short words", generator: () => genLessonFromCharset("asdf jkl; g h ") },
    { id: "L3", title: "L3 • Top Row", subtitle: "qwertyuiop", generator: () => genLessonFromCharset("qwertyuiop ") },
    { id: "L4", title: "L4 • Bottom Row", subtitle: "zxcvbnm", generator: () => genLessonFromCharset("zxcvbnm ") },
    { id: "L5", title: "L5 • Numbers", subtitle: "1234567890", generator: () => genLessonFromCharset("1234567890 ") },
    { id: "L6", title: "L6 • Punctuation", subtitle: ".,;'\"-!?()", generator: () => genLessonFromCharset(".,;'\"-!?() ") },
    { id: "L7", title: "L7 • Mixed Words", subtitle: "high‑frequency words", generator: () => genWords(120) },
  ];
}

function perf() { return performance.now(); }

function runSelfTests() {
  console.groupCollapsed("TypingTutor self-tests");
  console.assert(formatTime(0) === "00:00", "formatTime(0)");
  console.assert(formatTime(59999) === "00:59", "formatTime(59999)");
  console.assert(formatTime(60000) === "01:00", "formatTime(60000)");
  console.assert(formatTime(61000) === "01:01", "formatTime(61000)");
  console.assert(formatTime(3599999) === "59:59", "formatTime(3599999)");
  console.assert(Math.abs(calcWPM(250, 60000) - 50) < 1e-9, "calcWPM basic");
  console.assert(calcWPM(0, 60000) === 0, "calcWPM zero chars");
  console.assert(normalizeKey(" ") === "Space", "normalize space");
  console.assert(normalizeKey("Enter") === "\n", "normalize enter");
  console.assert(normalizeKey("\n") === "\n", "normalize newline char");
  console.assert(normalizeKey("A") === "a", "normalize letter");
  console.assert(mapCharToKey("\n") === "Enter", "map newline");
  console.assert(mapCharToKey(" ") === "Space", "map space");
  console.assert(mapCharToKey("a") === "a", "map letter");
  console.assert(genPangrams().includes("\n\n"), "pangrams separator");
  console.assert(genWords(5).split(" ").length >= 5, "genWords count");
  console.assert(Array.isArray(loadProcess()), "process array");
  console.assert(mapCharToKey("\\") === "\\", "map backslash");
  console.groupEnd();
}

if (typeof document !== 'undefined') {
  const style = document.createElement('style');
  style.innerHTML = `.grid-cols-15{grid-template-columns:repeat(15,minmax(0,1fr))}
  .kb-case{background:linear-gradient(180deg,#0b0b0b,#0f172a)}
  .dark .kb-case{background:linear-gradient(180deg,#030712,#0b0f1a)}
  .kb-plate{background:linear-gradient(180deg,rgba(255,255,255,.04),rgba(255,255,255,.02));box-shadow:inset 0 1px 0 rgba(255,255,255,.06),0 20px 40px rgba(0,0,0,.45)}
  .keycap{position:relative;user-select:none;background:linear-gradient(180deg,#f1f5f9,#d1d5db);}
  .dark .keycap{background:linear-gradient(180deg,#404040,#171717)}
  .keycap::before{content:"";position:absolute;left:6px;right:6px;top:5px;bottom:6px;border-radius:10px;background:linear-gradient(180deg,rgba(255,255,255,.18),rgba(255,255,255,0));pointer-events:none}
  .keycap[data-pressed="true"]{transform:translateY(2px);box-shadow:inset 0 4px 10px rgba(0,0,0,.45),0 1px 0 rgba(0,0,0,.6)}
  `;
  document.head.appendChild(style);
}
