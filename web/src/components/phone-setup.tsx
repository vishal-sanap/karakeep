import { IOS_SHORTCUT_URL } from "@/lib/phone";

/** "Save from your phone": one-tap sharing on iPhone (Shortcut) and Android (installed app). */
export function PhoneSetup({ origin }: { origin: string }) {
  const shareUrl = `${origin}/share?url=`;
  return (
    <>
      <p className="lede">
        Share a link from any app and it&apos;s saved in one tap. You stay signed in, so there&apos;s nothing to set up
        beyond adding it once.
      </p>
      <div className="space-y-2">
        <h3 className="text-ui font-semibold">iPhone</h3>
        {IOS_SHORTCUT_URL ? (
          <>
            <a href={IOS_SHORTCUT_URL} className="btn inline-block">
              Add “Save to unfold” to Shortcuts
            </a>
            <p className="text-meta text-pencil">
              Then share any link and pick Save to unfold. Sign in to unfold in Safari once.
            </p>
          </>
        ) : (
          <ol className="list-decimal space-y-1 pl-5 text-ui text-pencil">
            <li>Sign in to unfold in Safari.</li>
            <li>
              In Shortcuts, make a new shortcut called <span className="text-ink">Save to unfold</span>. In its
              details, turn on Show in Share Sheet.
            </li>
            <li>
              Add <span className="text-ink">URL Encode</span> (input: Shortcut Input), then{" "}
              <span className="text-ink">Open URLs</span> with{" "}
              <code className="break-all rounded bg-sheet px-1 text-ink">{shareUrl}</code> followed by the encoded
              text.
            </li>
            <li>Share any link and pick Save to unfold.</li>
          </ol>
        )}
      </div>
      <div className="space-y-1">
        <h3 className="text-ui font-semibold">Android</h3>
        <p className="text-ui text-pencil">
          In Chrome, open unfold and choose Add to Home screen (or Install app). unfold then appears when you share a
          link.
        </p>
      </div>
    </>
  );
}
