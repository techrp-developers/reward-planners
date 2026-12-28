import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import EmployeeActions from "./EmployeeActions";

const post = vi.hoisted(() => vi.fn());
const writeFile = vi.hoisted(() => vi.fn());
vi.mock("../../../common/api/api", () => ({ api: { post } }));
vi.mock("xlsx", async importOriginal => ({ ...await importOriginal<typeof import("xlsx")>(), writeFile }));

afterEach(() => { cleanup(); vi.clearAllMocks(); });

function open(action: string, fixedCompanyId?: string) {
  const onAdded = vi.fn();
  render(<EmployeeActions companies={[{ company_id: 7, company_name: "Acme" }]}
    fixedCompanyId={fixedCompanyId} onAdded={onAdded} />);
  fireEvent.click(screen.getByText(action));
  return { onAdded, dialog: within(screen.getByRole("dialog")) };
}

describe("RM employee actions", () => {
  it("downloads empty templates with matching headers", () => {
    const { dialog } = open("Bulk Import");
    fireEvent.click(dialog.getByText("Download Excel template"));
    fireEvent.click(dialog.getByText("Download CSV template"));
    expect(writeFile.mock.calls.map(call => call[1])).toEqual(["employee-import-template.xlsx", "employee-import-template.csv"]);
    for (const [book] of writeFile.mock.calls) {
      expect(book.Sheets.Employees).toMatchObject({ A1: { v: "name" }, B1: { v: "email" }, "!ref": "A1:L1" });
    }
  });

  it("imports into the fixed company and reports skipped rows", async () => {
    post.mockResolvedValueOnce({ data: { data: { created_count: 1, skipped_count: 1, skipped: [{ row: 3, reason: "Duplicate" }] } } });
    const { dialog, onAdded } = open("Bulk Import", "7");
    expect((dialog.getByRole("combobox") as HTMLSelectElement).disabled).toBe(true);
    const file = new File(["name,email\nA,a@example.com"], "staff.csv");
    const input = dialog.getByLabelText(/Choose employee file/);
    const user = (await import("@testing-library/user-event")).default.setup();
    await user.upload(input, file);
    fireEvent.submit(screen.getByRole("dialog"));
    await dialog.findByText("Row 3: Duplicate");
    expect(post.mock.calls[0][0]).toBe("/manager/employee-directory/employees/import");
    expect(post.mock.calls[0][1].get("company_id")).toBe("7");
    expect(post.mock.calls[0][1].get("file").name).toBe("staff.csv");
    expect(onAdded).toHaveBeenCalledOnce();
  });

  it("adds an employee manually to the selected company", async () => {
    post.mockResolvedValueOnce({});
    const { dialog, onAdded } = open("Add Employee");
    fireEvent.change(dialog.getByRole("combobox"), { target: { value: "7" } });
    for (const [label, value] of [["Employee name", "A"], ["Email", "a@example.com"], ["Phone", "0123456789"], ["Date of birth", "1990-01-01"]]) {
      fireEvent.change(dialog.getByLabelText(label + " *"), { target: { value } });
    }
    fireEvent.click(dialog.getByRole("button", { name: "Add Employee" }));
    await vi.waitFor(() => expect(onAdded).toHaveBeenCalledOnce());
    expect(post).toHaveBeenCalledWith("/manager/employee-directory/employees", expect.objectContaining({ company_id: "7", phone: "0123456789" }));
  });
});

