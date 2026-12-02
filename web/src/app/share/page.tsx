import { headers } from "next/headers";
import { sessionUserId } from "@/lib/auth";
import { capture, CaptureError } from "@/lib/capture";
import { extractUrl } from "@/lib/url";
import { ShareForm } from "@/components/share-form";
import { ShareSaved } from "@/components/share-saved";

export const dynamic = "force-dynamic";

/**
 * Share entry point: the Android share target (app/manifest.ts) and the iPhone Shortcut,
 * which opens /share?url=… in Safari. Android usually puts the link in `text`, sometimes in
 * `url`; title may also hold it.
 *
 * When the request didn't come from another website (Sec-Fetch-Site "none": opened by the
 * Shortcut, the share sheet or typed; or "same-origin"), the link is saved straight away, so
 * sharing is one tap. A link from another site gets a Save button instead, so a page can't
 * quietly add things to your library.
 */
export default async function SharePage({
  searchParams,
}: {
  searchParams: Promise<{ url?: string; text?: string; title?: string }>;
}) {
  const { url, text, title } = await searchParams;
  const found = extractUrl(url, text, title);
  const site = (await headers()).get("sec-fetch-site");
  const trusted = site === "none" || site === "same-origin";

  let error: string | null = null;
  if (found && trusted) {
    const userId = await sessionUserId();
    if (userId) {
      try {
        const d = await capture(userId, { url: found });
        return (
          <div className="mx-auto mt-8 max-w-md">
            <ShareSaved id={d.id} url={found} existed={!d.created} whyNote={d.why_note ?? null} />
          </div>
        );
      } catch (err) {
        error = err instanceof CaptureError ? err.message : "Couldn't save that link. Try again.";
        if (!(err instanceof CaptureError)) console.error("[share]", err);
      }
    }
  }

  return (
    <div className="mx-auto mt-8 max-w-md space-y-4">
      <h1 className="page-title">Save to unfold</h1>
      {title && <p className="font-serif text-ui text-pencil">{title}</p>}
      {error && <p className="text-ui text-stamp">{error}</p>}
      <ShareForm url={found ?? ""} />
    </div>
  );
}
