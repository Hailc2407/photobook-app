import type { Book } from "../data/types";
import { packProject, useBook } from "../store/useBook";

const slug = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/gi, "d").replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").toLowerCase() || "photobook";

/** Save the whole book as one .photobook file through the browser's download. */
export async function downloadPack(book: Pick<Book, "id" | "title">, withOriginals: boolean) {
  if (withOriginals) await useBook.getState().askRead();
  const blob = await packProject(useBook.getState().projectId ?? book.id, withOriginals);
  const url = URL.createObjectURL(blob), a = document.createElement("a");
  a.href = url; a.download = `${slug(book.title)}-${new Date().toISOString().slice(0, 10)}.photobook`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
