"use client";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { deleteAction, updateDiscoveryAction } from "@/app/actions";

type Props = { id: string; title: string | null; whyNote: string | null; tags: string[] };

/** Edit and Delete on the item page. Collapsed to two quiet actions until used. */
export function ItemEditor({ id, title, whyNote, tags }: Props) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  if (!open) {
    return (
      <div className="flex gap-4">
        <button type="button" onClick={() => setOpen(true)} className="action">
          Edit
        </button>
        <button
          type="button"
          disabled={pending}
          onClick={() =>
            confirm("Delete this item?") &&
            start(async () => {
              await deleteAction(id);
              router.push("/");
            })
          }
          className="action hover:text-stamp"
        >
          {pending ? "Deleting…" : "Delete"}
        </button>
      </div>
    );
  }

  return (
    <form
      className="max-w-prose space-y-3 rounded-xl border border-rule bg-sheet p-4"
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        start(async () => {
          const r = await updateDiscoveryAction(id, {
            title: String(f.get("title") ?? ""),
            whyNote: String(f.get("why") ?? ""),
            tags: String(f.get("tags") ?? "").split(","),
          });
          if (r.error) return setError(r.error);
          setError(null);
          setOpen(false);
          router.refresh();
        });
      }}
    >
      <label className="block space-y-1">
        <span className="text-meta text-pencil">Title</span>
        <input name="title" defaultValue={title ?? ""} maxLength={300} className="field" autoFocus />
      </label>
      <label className="block space-y-1">
        <span className="text-meta text-pencil">Why you saved it</span>
        <textarea name="why" defaultValue={whyNote ?? ""} maxLength={500} rows={2} className="field" />
      </label>
      <label className="block space-y-1">
        <span className="text-meta text-pencil">Tags, separated by commas</span>
        <input name="tags" defaultValue={tags.join(", ")} className="field" autoCapitalize="none" />
      </label>
      {error && (
        <p role="alert" className="text-ui text-stamp">
          {error}
        </p>
      )}
      <div className="flex gap-3">
        <button type="submit" disabled={pending} className="btn">
          {pending ? "Saving…" : "Save"}
        </button>
        <button type="button" onClick={() => setOpen(false)} className="btn-quiet">
          Cancel
        </button>
      </div>
    </form>
  );
}
