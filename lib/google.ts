/** Authenticated calls to Google APIs as the service account. */
import { JWT } from "google-auth-library";

export class GoogleApiError extends Error {
  constructor(
    public status: number | undefined,
    message: string,
  ) {
    super(message);
  }
}

let client: JWT | null = null;

function jwt(): JWT {
  if (!client) {
    client = new JWT({
      email: process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL,
      key: (process.env.GOOGLE_PRIVATE_KEY || "").replace(/\\n/g, "\n"),
      scopes: ["https://www.googleapis.com/auth/spreadsheets", "https://www.googleapis.com/auth/drive"],
    });
  }
  return client;
}

/** Request with retries on rate limits and transient server errors. */
export async function google<T>(method: string, url: string, data?: unknown): Promise<T> {
  let last: GoogleApiError | null = null;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const res = await jwt().request<T>({ method, url, data });
      return res.data;
    } catch (err) {
      const e = err as { response?: { status?: number; data?: { error?: { message?: string } } }; status?: number; message?: string };
      const status = e.response?.status ?? e.status;
      last = new GoogleApiError(status, e.response?.data?.error?.message || e.message || "Google API request failed");
      if (status === 429 || (status !== undefined && status >= 500)) {
        await new Promise((r) => setTimeout(r, 600 * 2 ** attempt + Math.random() * 300));
        continue;
      }
      throw last;
    }
  }
  throw last;
}

export const SHEETS = "https://sheets.googleapis.com/v4/spreadsheets";
export const DRIVE = "https://www.googleapis.com/drive/v3/files";
