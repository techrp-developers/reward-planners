// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import QuizScheduler from "./QuizScheduler";

const mocks = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn(), fire: vi.fn() }));
vi.mock("../../../../common/api/api", () => ({ api: { get: mocks.get, put: mocks.put, delete: vi.fn() } }));
vi.mock("sweetalert2", () => ({ default: { fire: mocks.fire } }));

afterEach(cleanup);

test("explains what is missing, then schedules a complete quiz for the selected date", async () => {
  const today = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
  mocks.get.mockResolvedValue({ data: { data: { schedules: [], now: { date: today, time: "10:00:00" }, question_count: 5 } } });
  mocks.put.mockResolvedValue({ data: { message: "Quiz scheduled" } });
  render(<QuizScheduler />);

  fireEvent.click(await screen.findByRole("button", { name: "Schedule quiz" }));
  expect(mocks.fire).toHaveBeenLastCalledWith("Check the quiz", "Question 1: write the question (at least 3 characters).", "warning");
  expect(mocks.put).not.toHaveBeenCalled();

  for (let n = 1; n <= 5; n++) {
    fireEvent.change(screen.getByLabelText(`Question ${n}`), { target: { value: `Daily question ${n}?` } });
    for (let option = 1; option <= 4; option++) {
      fireEvent.change(screen.getByLabelText(`Question ${n}: option ${option}`), { target: { value: `Answer ${option}` } });
    }
    fireEvent.click(screen.getByLabelText(`Question ${n}: option 2 is correct`));
  }
  fireEvent.click(screen.getByRole("button", { name: "Schedule quiz" }));

  await waitFor(() => expect(mocks.put).toHaveBeenCalledTimes(1));
  const [url, payload] = mocks.put.mock.calls[0];
  expect(url).toBe(`/quiz-schedules/${today}`);
  expect(payload.status).toBe("published");
  expect(payload.questions).toHaveLength(5);
  expect(payload.questions[0].correct_index).toBe(1);
});
