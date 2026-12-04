import { FolderPlus, Loader2, Plus, Search } from "lucide-react";
import { useMemo, useState } from "react";
import MangaCard from "../components/MangaCard";
import { useAppStore, useT } from "../store/useAppStore";

export default function LibraryPage() {
  const t = useT();
  const { library, categories, selectedCategoryId, searchQuery, loading } = useAppStore();
  const { setCategory, setSearch, importFolder, createCategory, openManga } = useAppStore();
  const [adding, setAdding] = useState(false);
  const [newName, setNewName] = useState("");

  // Instant client-side filtering: no round trip per keystroke.
  const visible = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return library.filter(
      (m) =>
        (selectedCategoryId === null || m.categoryIds.includes(selectedCategoryId)) &&
        (!q || m.title.toLowerCase().includes(q)),
    );
  }, [library, selectedCategoryId, searchQuery]);

  const userCategories = categories.filter((c) => c.id > 0);

  const submitCategory = async () => {
    const name = newName.trim();
    if (name) await createCategory(name);
    setNewName("");
    setAdding(false);
  };

  const tab = (active: boolean) =>
    `shrink-0 rounded-full px-3.5 py-1.5 text-sm transition-colors ${
      active ? "bg-indigo-500 text-white" : "bg-white/5 text-zinc-300 hover:bg-white/10"
    }`;

  return (
    <div className="flex h-full flex-col">
      <header className="flex items-center gap-3 border-b border-white/5 px-6 py-3">
        <div className="relative max-w-md flex-1">
          <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-zinc-500" />
          <input
            value={searchQuery}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t("search")}
            className="w-full rounded-lg border border-white/5 bg-[#12151c] py-2 pe-3 ps-9 text-sm outline-none select-text placeholder:text-zinc-600 focus:border-indigo-400/50"
          />
        </div>
        <button
          onClick={importFolder}
          disabled={loading}
          className="ms-auto flex items-center gap-2 rounded-lg bg-indigo-500 px-4 py-2 text-sm font-medium text-white transition hover:bg-indigo-400 disabled:opacity-60"
        >
          {loading ? <Loader2 className="size-4 animate-spin" /> : <FolderPlus className="size-4" />}
          {loading ? t("importing") : t("importFolder")}
        </button>
      </header>

      <div className="flex items-center gap-2 overflow-x-auto px-6 py-3">
        <button className={tab(selectedCategoryId === null)} onClick={() => setCategory(null)}>
          {t("all")}
        </button>
        {userCategories.map((c) => (
          <button key={c.id} className={tab(selectedCategoryId === c.id)} onClick={() => setCategory(c.id)}>
            {c.name}
          </button>
        ))}
        {adding ? (
          <input
            autoFocus
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void submitCategory();
              if (e.key === "Escape") setAdding(false);
            }}
            onBlur={() => void submitCategory()}
            placeholder={t("newCategory")}
            className="w-40 rounded-full border border-indigo-400/50 bg-[#12151c] px-3 py-1.5 text-sm outline-none select-text"
          />
        ) : (
          <button onClick={() => setAdding(true)} className="rounded-full p-1.5 text-zinc-400 hover:bg-white/10" title={t("newCategory")}>
            <Plus className="size-4" />
          </button>
        )}
      </div>

      <div className="flex-1 overflow-y-auto px-6 pb-6">
        {library.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-center">
            <p className="text-lg text-zinc-300">{t("emptyLibrary")}</p>
            <p className="text-sm text-zinc-500">{t("emptyLibraryHint")}</p>
          </div>
        ) : visible.length === 0 ? (
          <p className="pt-16 text-center text-zinc-500">{t("noResults")}</p>
        ) : (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-4">
            {visible.map((m) => (
              <MangaCard key={m.id} manga={m} onOpen={openManga} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

