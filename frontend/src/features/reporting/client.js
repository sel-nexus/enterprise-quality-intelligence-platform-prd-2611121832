/** Use the real credentialed reporting boundary; never expose server storage paths. */
import { http } from "../../api/http";
export const categories = [
  "executive",
  "segment",
  "application",
  "release",
  "test-repository",
  "execution",
  "automation",
  "defect",
  "governance",
  "post-deployment",
  "adoption",
  "ai-impact",
  "demand-capacity",
];
/** Request a finite page and preserve source filters. */
export function reports(category, filters, signal) {
  return http(`/reports/${category}?${new URLSearchParams(filters)}`, {
    authenticated: true,
    signal,
  });
}
/** Queue a real durable export under the current session CSRF proof. */
export function submit(body) {
  return http("/exports", { method: "POST", body, authenticated: true });
}
/** Read owned status; authority changes are server errors, not successful empty results. */
export function status(id) {
  return http(`/exports/${encodeURIComponent(id)}`, { authenticated: true });
}
/** Download authenticated bytes into a temporary object URL and revoke it after the click. */
export async function download(job) {
  let response;
  try {
    response = await fetch(
      `${import.meta.env.VITE_API_BASE ?? "/api/v1"}/exports/${encodeURIComponent(job.id)}/download`,
      { credentials: "include" },
    );
  } catch {
    throw new Error("Cannot reach EQIP. Try download again.");
  }
  if (!response.ok) {
    if (response.status === 401)
      window.dispatchEvent(new Event("eqip:session-expired"));
    const data = await response.json().catch(() => null);
    throw new Error(data?.error?.message ?? "Download failed.");
  }
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = job.filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
