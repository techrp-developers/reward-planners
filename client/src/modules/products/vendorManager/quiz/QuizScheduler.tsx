import { useCallback, useEffect, useRef, useState } from "react";
import axios from "axios";
import Swal from "sweetalert2";
import { FiChevronLeft, FiChevronRight, FiRefreshCw, FiTrash2 } from "react-icons/fi";
import { api } from "../../../../common/api/api";
import { confirmDialog } from "../../../../common/utils/confirmDialog";

interface Question {
  question: string;
  options: string[];
  correct_index: number | null;
}

interface Schedule {
  quiz_date: string;
  start_time: string;
  status: "draft" | "published";
  questions: Question[];
}

interface Upcoming {
  quiz_date: string;
  start_time: string;
  status: "draft" | "published";
  question_count: number;
}

type Tab = "calendar" | "draft" | "scheduled";

// Server clock in India time; quiz dates and start times are all IST.
interface Now {
  date: string;
  time: string;
}

const OPTION_COUNT = 4;
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

const clientNow = (): Now => {
  const value = new Date(Date.now() + 330 * 60000).toISOString();
  return { date: value.slice(0, 10), time: value.slice(11, 19) };
};

const blankQuestion = (): Question => ({ question: "", options: Array(OPTION_COUNT).fill(""), correct_index: null });

const formatDate = (date: string, options: Intl.DateTimeFormatOptions) =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString("en-IN", { ...options, timeZone: "UTC" });

const shiftMonth = (month: string, step: number) => {
  const [year, number] = month.split("-").map(Number);
  return new Date(Date.UTC(year, number - 1 + step, 1)).toISOString().slice(0, 7);
};

function stateOf(schedule: Schedule, now: Now) {
  if (schedule.status === "draft") return { label: "Draft", tone: "bg-amber-50 text-amber-700" };
  if (schedule.quiz_date < now.date) return { label: "Ended", tone: "bg-slate-100 text-slate-600" };
  if (schedule.quiz_date === now.date && `${schedule.start_time}:00` <= now.time) return { label: "Live", tone: "bg-emerald-50 text-emerald-700" };
  return { label: "Scheduled", tone: "bg-purple-50 text-purple-700" };
}

const errorMessage = (error: unknown) =>
  (axios.isAxiosError(error) && error.response?.data?.message) || "Something went wrong. Please try again.";

const inputClass = "w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800 outline-none focus:border-purple-400 disabled:bg-slate-50 disabled:text-slate-500";

interface EditorProps {
  date: string;
  schedule?: Schedule;
  now: Now;
  questionCount: number;
  onDirty: () => void;
  onChanged: () => Promise<void>;
}

function QuizEditor({ date, schedule, now, questionCount, onDirty, onChanged }: EditorProps) {
  const [startTime, setStartTime] = useState(schedule?.start_time ?? "00:00");
  const [questions, setQuestions] = useState<Question[]>(() =>
    Array.from({ length: questionCount }, (_, index) => schedule?.questions[index] ?? blankQuestion()));
  const [busy, setBusy] = useState(false);
  const readOnly = date < now.date;
  const state = schedule ? stateOf(schedule, now) : null;
  const isBlank = (item: Question) => !item.question.trim() && item.options.every((option) => !option.trim());
  const filled = questions.filter((item) => !isBlank(item)).length;

  const update = (index: number, change: Partial<Question>) => {
    onDirty();
    setQuestions((current) => current.map((item, i) => (i === index ? { ...item, ...change } : item)));
  };

  // First problem found, numbered the way the manager sees the questions.
  const problem = (status: Schedule["status"]) => {
    if (!startTime) return "Choose a start time.";
    for (const [index, item] of questions.entries()) {
      if (status === "draft" && isBlank(item)) continue;
      const name = `Question ${index + 1}`;
      const options = item.options.map((option) => option.trim());
      if (item.question.trim().length < 3) return `${name}: write the question (at least 3 characters).`;
      if (options.some((option) => !option)) return `${name}: fill in all ${OPTION_COUNT} options.`;
      if (new Set(options.map((option) => option.toLowerCase())).size !== OPTION_COUNT) return `${name}: options must be different.`;
      if (item.correct_index === null) return `${name}: select the correct answer.`;
    }
    return filled ? null : "Add at least one question.";
  };

  const save = async (status: Schedule["status"]) => {
    const message = problem(status);
    if (message) {
      await Swal.fire("Check the quiz", message, "warning");
      return;
    }
    try {
      setBusy(true);
      const response = await api.put(`/quiz-schedules/${date}`, {
        status,
        start_time: startTime,
        questions: questions.filter((item) => !isBlank(item)),
      });
      await Swal.fire({ icon: "success", title: response.data?.message || "Saved", timer: 1500, showConfirmButton: false });
      await onChanged();
    } catch (error) {
      await Swal.fire("Save failed", errorMessage(error), "error");
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    const confirmed = await confirmDialog({ title: "Delete this quiz?", text: formatDate(date, { dateStyle: "long" }), confirmButtonText: "Delete", confirmButtonColor: "#DC2626" });
    if (!confirmed) return;
    try {
      setBusy(true);
      await api.delete(`/quiz-schedules/${date}`);
      await onChanged();
    } catch (error) {
      await Swal.fire("Delete failed", errorMessage(error), "error");
    } finally {
      setBusy(false);
    }
  };

  return <section aria-label="Quiz editor" className="rounded-xl border border-purple-100 bg-white">
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-4">
      <div>
        <h2 className="text-lg font-semibold text-slate-900">{formatDate(date, { weekday: "long", day: "numeric", month: "long", year: "numeric" })}</h2>
        <p className="mt-0.5 text-sm text-slate-500">{readOnly ? "Past dates are read-only." : `${filled} of ${questionCount} questions added`}</p>
      </div>
      {state && <span className={`rounded-full px-3 py-1 text-xs font-semibold ${state.tone}`}>{state.label}</span>}
    </div>

    {readOnly && !schedule ? <p className="px-5 py-12 text-center text-sm text-slate-400">No quiz was scheduled on this date.</p> : <>
      <fieldset disabled={readOnly || busy} className="space-y-5 p-5">
        <div>
          <label htmlFor="quiz-start" className="mb-1 block text-sm font-medium text-slate-700">Start time (IST)</label>
          <input id="quiz-start" type="time" value={startTime} onChange={(event) => { onDirty(); setStartTime(event.target.value); }} className={`${inputClass} max-w-40`} />
          <p className="mt-1 text-xs text-slate-500">The quiz is available from this time until midnight.</p>
        </div>

        {questions.map((item, index) => <div key={index} className="rounded-lg border border-slate-200 p-4">
          <label htmlFor={`quiz-question-${index}`} className="mb-1 block text-sm font-semibold text-slate-800">Question {index + 1}</label>
          <textarea id={`quiz-question-${index}`} value={item.question} maxLength={500} rows={2} onChange={(event) => update(index, { question: event.target.value })} placeholder="Type the question" className={`${inputClass} resize-none`} />
          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            {item.options.map((option, optionIndex) => <div key={optionIndex} className={`flex items-center gap-2 rounded-lg border p-1.5 pl-3 ${item.correct_index === optionIndex ? "border-emerald-300 bg-emerald-50" : "border-slate-200"}`}>
              <input type="radio" name={`quiz-answer-${index}`} checked={item.correct_index === optionIndex} onChange={() => update(index, { correct_index: optionIndex })} aria-label={`Question ${index + 1}: option ${optionIndex + 1} is correct`} className="h-4 w-4 shrink-0 accent-emerald-600" />
              <input value={option} maxLength={200} onChange={(event) => update(index, { options: item.options.map((value, i) => (i === optionIndex ? event.target.value : value)) })} placeholder={`Option ${optionIndex + 1}`} aria-label={`Question ${index + 1}: option ${optionIndex + 1}`} className={inputClass} />
            </div>)}
          </div>
        </div>)}
        <p className="text-xs text-slate-500">Select the circle next to the correct answer.</p>
      </fieldset>

      {!readOnly && <div className="flex flex-wrap items-center gap-3 border-t border-slate-100 px-5 py-4">
        <button type="button" disabled={busy} onClick={() => void save("published")} className="rounded-lg bg-[#852BAF] px-4 py-2.5 text-sm font-medium text-white hover:bg-[#702393] disabled:opacity-60">{schedule?.status === "published" ? "Update quiz" : "Schedule quiz"}</button>
        <button type="button" disabled={busy} onClick={() => void save("draft")} className="rounded-lg border border-slate-200 px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60">{schedule?.status === "published" ? "Move to draft" : "Save draft"}</button>
        {schedule && <button type="button" disabled={busy} onClick={() => void remove()} className="ml-auto inline-flex items-center gap-2 rounded-lg px-3 py-2.5 text-sm text-red-600 hover:bg-red-50"><FiTrash2 /> Delete</button>}
      </div>}
    </>}
  </section>;
}

interface UpcomingListProps {
  items: Upcoming[];
  kind: "draft" | "scheduled";
  now: Now;
  questionCount: number;
  onOpen: (date: string) => void;
  onMoved: () => Promise<void>;
}

// Every draft or scheduled quiz from today on, with a quick way to change its date.
function UpcomingList({ items, kind, now, questionCount, onOpen, onMoved }: UpcomingListProps) {
  const [moving, setMoving] = useState<string | null>(null);
  const [target, setTarget] = useState("");
  const [busy, setBusy] = useState(false);

  const move = async (from: string) => {
    if (!target) {
      await Swal.fire("Choose a date", "Pick the new date for this quiz.", "warning");
      return;
    }
    try {
      setBusy(true);
      await api.post(`/quiz-schedules/${from}/move`, { to_date: target });
      await Swal.fire({ icon: "success", title: "Quiz moved", text: formatDate(target, { dateStyle: "long" }), timer: 1500, showConfirmButton: false });
      setMoving(null);
      setTarget("");
      await onMoved();
    } catch (error) {
      await Swal.fire("Could not move quiz", errorMessage(error), "error");
    } finally {
      setBusy(false);
    }
  };

  if (!items.length) {
    return <div className="rounded-xl border border-purple-100 bg-white p-12 text-center text-sm text-slate-500">
      {kind === "draft" ? "No drafts. Quizzes saved as a draft appear here." : "No upcoming scheduled quizzes."}
    </div>;
  }

  return <ul aria-label={kind === "draft" ? "Drafts" : "Scheduled quizzes"} className="divide-y divide-slate-100 rounded-xl border border-purple-100 bg-white">
    {items.map((item) => {
      const live = item.status === "published" && item.quiz_date === now.date && `${item.start_time}:00` <= now.time;
      return <li key={item.quiz_date} className="flex flex-wrap items-center gap-3 px-5 py-4">
        <div className="min-w-48 flex-1">
          <p className="font-semibold text-slate-900">{formatDate(item.quiz_date, { weekday: "short", day: "numeric", month: "long", year: "numeric" })}</p>
          <p className="text-sm text-slate-500">{item.start_time} IST · {item.question_count} of {questionCount} questions{live ? " · Live now" : ""}</p>
        </div>
        {moving === item.quiz_date ? <>
          <input type="date" aria-label="New date" min={now.date} value={target} onChange={(event) => setTarget(event.target.value)} className={`${inputClass} max-w-44`} />
          <button type="button" disabled={busy} onClick={() => void move(item.quiz_date)} className="rounded-lg bg-[#852BAF] px-3 py-2 text-sm font-medium text-white hover:bg-[#702393] disabled:opacity-60">Move here</button>
          <button type="button" disabled={busy} onClick={() => { setMoving(null); setTarget(""); }} className="rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50">Cancel</button>
        </> : <>
          <button type="button" onClick={() => onOpen(item.quiz_date)} className="rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50">Open</button>
          {!live && <button type="button" onClick={() => { setMoving(item.quiz_date); setTarget(""); }} className="rounded-lg border border-purple-200 px-3 py-2 text-sm font-medium text-[#852BAF] hover:bg-purple-50">Change date</button>}
        </>}
      </li>;
    })}
  </ul>;
}

export default function QuizScheduler() {
  const [now, setNow] = useState<Now>(clientNow);
  const [month, setMonth] = useState(() => clientNow().date.slice(0, 7));
  const [selected, setSelected] = useState(() => clientNow().date);
  const [schedules, setSchedules] = useState<Schedule[]>([]);
  const [questionCount, setQuestionCount] = useState(5);
  // Which month `schedules` belongs to; the editor waits until it matches.
  const [loadedMonth, setLoadedMonth] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [version, setVersion] = useState(0);
  const [tab, setTab] = useState<Tab>("calendar");
  const [upcoming, setUpcoming] = useState<{ drafts: Upcoming[]; scheduled: Upcoming[] }>({ drafts: [], scheduled: [] });
  const dirty = useRef(false);
  const latestRequest = useRef(0);

  const load = useCallback(async () => {
    const request = ++latestRequest.current;
    setFailed(false);
    try {
      const response = await api.get("/quiz-schedules", { params: { month } });
      if (request !== latestRequest.current) return;
      setSchedules(response.data.data.schedules);
      setNow(response.data.data.now);
      setQuestionCount(response.data.data.question_count);
      setLoadedMonth(month);
      // Remounts the editor so it shows what the server now holds.
      setVersion((value) => value + 1);
      // Tab lists cover every month, so they refresh whenever anything changes.
      api.get("/quiz-schedules", { params: { view: "upcoming" } })
        .then((result) => {
          if (request !== latestRequest.current) return;
          setUpcoming({ drafts: result.data?.data?.drafts ?? [], scheduled: result.data?.data?.scheduled ?? [] });
        })
        .catch(() => undefined);
    } catch {
      if (request === latestRequest.current) setFailed(true);
    }
  }, [month]);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => { if (dirty.current) event.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, []);

  const leaveEditor = async () => {
    if (dirty.current && !(await confirmDialog({ title: "Discard unsaved changes?", confirmButtonText: "Discard" }))) return false;
    dirty.current = false;
    return true;
  };

  const selectDate = async (date: string) => {
    if (date !== selected && (await leaveEditor())) setSelected(date);
  };

  const openMonth = async (next: string) => {
    if (!next || next === month || !(await leaveEditor())) return;
    setLoadedMonth(null);
    setMonth(next);
    setSelected(next === now.date.slice(0, 7) ? now.date : `${next}-01`);
  };

  const openFromList = async (date: string) => {
    if (!(await leaveEditor())) return;
    if (date.slice(0, 7) !== month) {
      setLoadedMonth(null);
      setMonth(date.slice(0, 7));
    }
    setSelected(date);
    setTab("calendar");
  };

  const switchTab = async (next: Tab) => {
    if (next !== tab && (await leaveEditor())) setTab(next);
  };

  const [year, monthNumber] = month.split("-").map(Number);
  const leadingBlanks = new Date(Date.UTC(year, monthNumber - 1, 1)).getUTCDay();
  const dayCount = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
  const byDate = new Map(schedules.map((item) => [item.quiz_date, item]));
  const ready = loadedMonth === month;

  return <div className="space-y-6">
    <header>
      <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Daily quiz</h1>
      <p className="mt-1 text-sm text-slate-500">Add {questionCount} questions for a date and schedule them. Dates without a scheduled quiz use random questions from the general pool.</p>
    </header>

    <div role="tablist" aria-label="Quiz views" className="flex gap-1 border-b border-slate-200">
      {([["calendar", "Calendar", null], ["draft", "Drafts", upcoming.drafts.length], ["scheduled", "Scheduled", upcoming.scheduled.length]] as const).map(([key, label, count]) =>
        <button key={key} type="button" role="tab" aria-selected={tab === key} onClick={() => void switchTab(key)} className={`-mb-px border-b-2 px-4 py-2.5 text-sm font-medium ${tab === key ? "border-[#852BAF] text-[#852BAF]" : "border-transparent text-slate-500 hover:text-slate-800"}`}>
          {label}{count !== null && <span className="ml-2 rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-600">{count}</span>}
        </button>)}
    </div>

    {tab !== "calendar" && <UpcomingList kind={tab} items={tab === "draft" ? upcoming.drafts : upcoming.scheduled} now={now} questionCount={questionCount} onOpen={(date) => void openFromList(date)} onMoved={load} />}

    {tab === "calendar" && <div className="grid items-start gap-6 xl:grid-cols-[380px_1fr]">
      <section aria-label="Quiz calendar" className="rounded-xl border border-purple-100 bg-white p-4 xl:sticky xl:top-20">
        <div className="mb-3 flex items-center justify-between gap-2">
          <button type="button" onClick={() => void openMonth(shiftMonth(month, -1))} aria-label="Previous month" className="grid h-9 w-9 place-items-center rounded-lg border border-slate-200 text-slate-600 hover:text-[#852BAF]"><FiChevronLeft /></button>
          <input type="month" value={month} onChange={(event) => void openMonth(event.target.value)} aria-label="Month" className={`${inputClass} max-w-48 text-center font-semibold`} />
          <button type="button" onClick={() => void openMonth(shiftMonth(month, 1))} aria-label="Next month" className="grid h-9 w-9 place-items-center rounded-lg border border-slate-200 text-slate-600 hover:text-[#852BAF]"><FiChevronRight /></button>
        </div>
        <div className="grid grid-cols-7 gap-1 text-center">
          {WEEKDAYS.map((day) => <span key={day} className="py-1 text-xs font-medium text-slate-400">{day}</span>)}
          {Array.from({ length: leadingBlanks }, (_, index) => <span key={`blank-${index}`} />)}
          {Array.from({ length: dayCount }, (_, index) => {
            const date = `${month}-${String(index + 1).padStart(2, "0")}`;
            const schedule = ready ? byDate.get(date) : undefined;
            const state = schedule && stateOf(schedule, now);
            return <button key={date} type="button" onClick={() => void selectDate(date)} aria-pressed={date === selected} aria-label={`${formatDate(date, { dateStyle: "long" })}${state ? `, ${state.label}` : ""}`} className={`flex h-12 flex-col items-center justify-center rounded-lg border text-sm ${date === selected ? "border-[#852BAF] ring-1 ring-[#852BAF]" : date === now.date ? "border-purple-300" : "border-transparent hover:border-purple-200"} ${state ? state.tone : date < now.date ? "text-slate-300" : "text-slate-700"}`}>
              <span className={date === now.date ? "font-bold" : ""}>{index + 1}</span>
              {state && <span className="text-[9px] leading-tight">{state.label}</span>}
            </button>;
          })}
        </div>
        <p className="mt-3 text-xs text-slate-500">Today is {formatDate(now.date, { dateStyle: "medium" })} (IST).</p>
      </section>

      {failed ? <div className="rounded-xl border border-red-100 bg-white p-12 text-center">
        <p className="text-sm text-slate-600">Could not load quizzes.</p>
        <button type="button" onClick={() => void load()} className="mt-3 rounded-lg border border-slate-200 px-4 py-2 text-sm text-slate-700">Try again</button>
      </div> : !ready ? <div className="grid min-h-72 place-items-center rounded-xl border border-purple-100 bg-white"><FiRefreshCw aria-label="Loading" className="animate-spin text-3xl text-[#852BAF]" /></div>
        : <QuizEditor key={`${selected}:${version}`} date={selected} schedule={byDate.get(selected)} now={now} questionCount={questionCount} onDirty={() => { dirty.current = true; }} onChanged={async () => { dirty.current = false; await load(); }} />}
    </div>}
  </div>;
}
