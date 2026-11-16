import { getOverview } from "@/lib/attendance";
import { isAdmin } from "@/lib/auth";
import { googleConfigured } from "@/lib/config";

export async function GET() {
  if (!(await isAdmin())) return Response.json({ message: "Not signed in." }, { status: 401 });
  try {
    const overview = await getOverview();
    return Response.json({
      ...overview,
      sheetUrl: googleConfigured()
        ? `https://docs.google.com/spreadsheets/d/${process.env.GOOGLE_SHEET_ID}`
        : null,
    });
  } catch (err) {
    console.error("overview failed", err);
    return Response.json(
      { message: "Couldn't read the attendance sheet. Check the Google Sheets settings." },
      { status: 503 },
    );
  }
}
