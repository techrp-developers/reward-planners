import { FiDownload } from "react-icons/fi";

type Props = {
  sheet: string;
  rows: Record<string, string | number>[];
};

export function ExcelDownload({ sheet, rows }: Props) {
  async function download() {
    const XLSX = await import("xlsx");
    const workbook = XLSX.utils.book_new();
    const worksheet = XLSX.utils.json_to_sheet(rows);
    worksheet["!cols"] = Object.keys(rows[0]).map(() => ({ wch: 25 }));
    XLSX.utils.book_append_sheet(workbook, worksheet, sheet);
    XLSX.writeFile(workbook, sheet + ".xlsx");
  }

  return (
    <button
      type="button"
      disabled={!rows.length}
      onClick={download}
      className="flex items-center gap-2 rounded-xl border border-emerald-700 px-5 py-3 font-bold text-emerald-700 hover:bg-emerald-50 disabled:opacity-50"
    >
      <FiDownload /> Download Excel
    </button>
  );
}
