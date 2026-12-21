import { siteDescription, siteName } from "@/lib/shared";
import { source } from "@/lib/source";

export const revalidate = false;

export function GET() {
  const lines = [`# ${siteName}`, "", `> ${siteDescription}`, ""];
  for (const page of source.getPages()) {
    lines.push(
      `- [${page.data.title}](${page.url}): ${page.data.description ?? ""}`
    );
  }
  return new Response(lines.join("\n"), {
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
}
