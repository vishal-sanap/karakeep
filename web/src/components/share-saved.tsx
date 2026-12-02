"use client";
import Link from "next/link";
import { useState, useTransition } from "react";
import { updateWhyAction } from "@/app/actions";

/** Shown after a one-tap share: it's saved; adding why is optional. */
export function ShareSaved({ id, url, existed, whyNote }: { id: string; url: string; existed: boolean; whyNote: string | null }) {
  const host = new URL(url).hostname.replace(/^www\./, "");
  const [why, setWhy] = useState(whyNote ?? "");
  const [noted, setNoted] = useState(false);
  const [pending, start] = useTransition();

  return (
    <div className="space-y-5">
      <div className="space-y-1">
        <h1 className="page-title">{existed ? "Already saved" : "Saved"}</h1>
        <p className="text-ui text-pencil">
          {host}
          {existed ? " was already in your library." : ". Title and summary arrive in about a minute."}
        </p>
      </div>

      <form
        className="space-y-2"
        onSubmit={(e) => {
          e.preventDefault();
          start(async () => {
            await updateWhyAction(id, why);
            setNoted(true);
          });
        }}
      >
        <label htmlFor="why" className="text-meta text-pencil">
          Why you saved it (optional)
        </label>
        <div className="flex gap-2">
          <input
            id="why"
            value={why}
            maxLength={500}
            onChange={(e) => {
              setWhy(e.target.value);
              setNoted(false);
            }}
            enterKeyHint="done"
            className="field font-serif italic text-pen"
          />
          <button type="submit" disabled={pending || !why.trim() || noted} className="btn-quiet shrink-0">
            {pending ? "Saving…" : noted ? "Noted" : "Add"}
          </button>
        </div>
      </form>

      <p className="text-meta text-pencil">
        You can go back to where you were. <Link href={`/d/${id}`} className="link">Open in unfold</Link>
      </p>
    </div>
  );
}
