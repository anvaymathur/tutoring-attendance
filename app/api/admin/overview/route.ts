import { getOverview } from "@/lib/attendance";
import { isAdmin } from "@/lib/auth";
import { driveApiHelp } from "@/lib/sheetconfig";
import { sheetState } from "@/lib/sheetstate";
import { NoSheetError } from "@/lib/store";

export async function GET() {
  if (!(await isAdmin())) return Response.json({ message: "Not signed in." }, { status: 401 });
  let sheet;
  try {
    sheet = await sheetState();
  } catch (err) {
    console.error("sheet lookup failed", err);
    return Response.json({ message: driveApiHelp(err) ?? "Couldn't reach Google. Check the Google settings." }, { status: 503 });
  }
  try {
    return Response.json({ ...(await getOverview()), sheet });
  } catch (err) {
    if (err instanceof NoSheetError) return Response.json({ needsSheet: true, sheet });
    console.error("overview failed", err);
    return Response.json(
      { message: "Couldn't read the attendance sheet. Check that it's still shared with the app.", sheet },
      { status: 503 },
    );
  }
}
