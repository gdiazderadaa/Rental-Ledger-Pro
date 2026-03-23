import XLSX from "xlsx";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const filePath = path.resolve(__dirname, "../../attached_assets/Reservas_Airbnb_Booking_1774280293823.xlsx");

const workbook = XLSX.readFile(filePath);
console.log("Sheets:", workbook.SheetNames);

for (const sheetName of workbook.SheetNames) {
  console.log(`\n=== Sheet: ${sheetName} ===`);
  const sheet = workbook.Sheets[sheetName];
  const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: null }) as unknown[][];
  const first10 = rows.slice(0, 10);
  for (const row of first10) {
    console.log(JSON.stringify(row));
  }
}
