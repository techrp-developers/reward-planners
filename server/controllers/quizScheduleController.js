const model = require("../models/quizScheduleModel");
const { RULES } = require("../app/games/v1/quizPolicy");
const { istNow } = require("../app/games/v1/quizSchedule");

const OPTION_COUNT = 4;

const isDate = (value) =>
  /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) &&
  new Date(`${value}T00:00:00Z`).toISOString().startsWith(value);

const text = (value) => (typeof value === "string" ? value.trim() : "");

// Returns { error } or the cleaned values ready to store.
function validate(body = {}) {
  const status = body.status;
  if (!["draft", "published"].includes(status)) return { error: "Choose draft or scheduled" };

  const startTime = text(body.start_time);
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(startTime)) return { error: "Enter a valid start time" };

  const input = Array.isArray(body.questions) ? body.questions : [];
  if (input.length < 1 || input.length > RULES.questionCount) {
    return { error: `Add 1 to ${RULES.questionCount} questions` };
  }
  if (status === "published" && input.length !== RULES.questionCount) {
    return { error: `A scheduled quiz needs exactly ${RULES.questionCount} questions. Save it as a draft until then.` };
  }

  const questions = [];
  for (const [index, item] of input.entries()) {
    const label = `Question ${index + 1}`;
    const question = text(item?.question);
    if (question.length < 3 || question.length > 500) return { error: `${label} must be 3 to 500 characters` };
    const options = Array.isArray(item.options) ? item.options.map(text) : [];
    if (options.length !== OPTION_COUNT || options.some((option) => !option || option.length > 200)) {
      return { error: `${label} needs ${OPTION_COUNT} options of up to 200 characters` };
    }
    if (new Set(options.map((option) => option.toLowerCase())).size !== OPTION_COUNT) {
      return { error: `${label} has repeated options` };
    }
    const correctIndex = item.correct_index;
    if (!Number.isInteger(correctIndex) || correctIndex < 0 || correctIndex >= OPTION_COUNT) {
      return { error: `Mark the correct answer for question ${index + 1}` };
    }
    questions.push({ question, options, correctIndex });
  }
  return { status, startTime: `${startTime}:00`, questions };
}

// Past quizzes are a record of what players saw, so they are read-only.
function editableDate(req, res) {
  const { date } = req.params;
  if (!isDate(date)) {
    res.status(400).json({ success: false, message: "Invalid date" });
    return null;
  }
  if (date < istNow().date) {
    res.status(409).json({ success: false, message: "Past quizzes cannot be changed" });
    return null;
  }
  return date;
}

exports.validate = validate;

exports.list = async (req, res, next) => {
  if (req.query.view === "upcoming") {
    try {
      const items = await model.listUpcoming(istNow().date);
      return res.json({
        success: true,
        data: {
          drafts: items.filter((item) => item.status === "draft"),
          scheduled: items.filter((item) => item.status === "published"),
          now: istNow(),
        },
      });
    } catch (error) {
      return next(error);
    }
  }
  const month = String(req.query.month || istNow().date.slice(0, 7));
  if (!isDate(`${month}-01`)) return res.status(400).json({ success: false, message: "Invalid month" });
  const [year, number] = month.split("-").map(Number);
  const to = new Date(Date.UTC(year, number, 1)).toISOString().slice(0, 10);
  try {
    const schedules = await model.list(`${month}-01`, to);
    return res.json({ success: true, data: { schedules, now: istNow(), question_count: RULES.questionCount } });
  } catch (error) {
    return next(error);
  }
};

exports.save = async (req, res, next) => {
  const date = editableDate(req, res);
  if (!date) return;
  const values = validate(req.body);
  if (values.error) return res.status(400).json({ success: false, message: values.error });
  try {
    await model.save({ date, ...values, userId: req.user.user_id });
    return res.json({ success: true, message: values.status === "published" ? "Quiz scheduled" : "Draft saved" });
  } catch (error) {
    return next(error);
  }
};

exports.remove = async (req, res, next) => {
  const date = editableDate(req, res);
  if (!date) return;
  try {
    return (await model.remove(date))
      ? res.json({ success: true, message: "Quiz removed" })
      : res.status(404).json({ success: false, message: "No quiz on this date" });
  } catch (error) {
    return next(error);
  }
};

// Moves a quiz (draft or scheduled) to another date without retyping it.
exports.move = async (req, res, next) => {
  const from = editableDate(req, res);
  if (!from) return;
  const to = String(req.body?.to_date || "");
  const now = istNow();
  if (!isDate(to)) return res.status(400).json({ success: false, message: "Choose a valid new date" });
  if (to === from) return res.status(400).json({ success: false, message: "Choose a different date" });
  if (to < now.date) return res.status(409).json({ success: false, message: "Choose today or a future date" });
  try {
    const quiz = await model.find(from);
    if (!quiz) return res.status(404).json({ success: false, message: "No quiz on this date" });
    const started = (date) => date === now.date && `${String(quiz.start_time).slice(0, 5)}:00` <= now.time;
    if (quiz.status === "published" && started(from)) {
      return res.status(409).json({ success: false, message: "A live quiz cannot be moved" });
    }
    if (quiz.status === "published" && started(to)) {
      return res.status(409).json({ success: false, message: "That start time has already passed today. Pick a later date." });
    }
    await model.move(from, to, req.user.user_id);
    return res.json({ success: true, message: "Quiz moved" });
  } catch (error) {
    if (error.code === "ER_DUP_ENTRY") {
      return res.status(409).json({ success: false, message: "A quiz already exists on that date" });
    }
    return next(error);
  }
};
