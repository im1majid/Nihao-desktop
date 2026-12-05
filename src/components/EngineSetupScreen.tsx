import { AlertCircle, Loader2, RotateCw } from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "../lib/tauri";
import { useAppStore } from "../store/useAppStore";
import type { EngineStatus } from "../types/manga";
import MihonLogo from "./MihonLogo";

const TEXT = {
  en: {
    title: "Setting up Mihon Desktop",
    subtitle: "One-time setup: downloading the manga engine (Suwayomi-Server and a Java runtime, about 230 MB).",
    download: "Downloading manga engine…",
    extract: "Installing Java runtime…",
    verify: "Verifying files…",
    failed: "Engine setup failed",
    hint: "Check your internet connection and try again. Files already downloaded are kept.",
    retry: "Retry",
  },
  ar: {
    title: "إعداد Mihon Desktop",
    subtitle: "إعداد لمرة واحدة: تنزيل محرك المانجا (Suwayomi-Server وبيئة Java، حوالي 230 ميجابايت).",
    download: "جارٍ تنزيل محرك المانجا…",
    extract: "جارٍ تثبيت بيئة Java…",
    verify: "جارٍ التحقق من الملفات…",
    failed: "فشل إعداد المحرك",
    hint: "تحقق من اتصالك بالإنترنت ثم أعد المحاولة. الملفات التي نُزّلت تبقى محفوظة.",
    retry: "إعادة المحاولة",
  },
} as const;

const mb = (n: number) => (n / 1_048_576).toFixed(1);

/** Full-window first-run setup: shown only while the engine is being downloaded and installed. */
export default function EngineSetupScreen() {
  const language = useAppStore((s) => s.language);
  const tx = TEXT[language === "ar" ? "ar" : "en"];
  const [engine, setEngine] = useState<EngineStatus | null>(null);
  const [retrying, setRetrying] = useState(false);

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      try {
        const s = await api.getEngineStatus();
        if (!active) return;
        setEngine(s);
        if (s.status === "ready" || s.status === "error") return;
        timer = setTimeout(() => void poll(), s.status === "setup" ? 400 : 1000);
      } catch {
        if (active) timer = setTimeout(() => void poll(), 1500);
      }
    };
    void poll();
    return () => {
      active = false;
      if (timer) clearTimeout(timer);
    };
  }, []);

  if (!engine || (engine.status !== "setup" && engine.status !== "setup_error" && !retrying)) return null;

  const failed = engine.status === "setup_error" && !retrying;
  const stage = engine.stage ?? "download";
  const pct = Math.round(engine.progress ?? 0);
  const label = stage === "extract" ? tx.extract : stage === "verify" ? tx.verify : tx.download;

  const retry = async () => {
    setRetrying(true);
    try {
      await api.retryEngineSetup();
      // Wait for the backend to leave the error state before showing progress again.
      for (let i = 0; i < 20; i++) {
        const s = await api.getEngineStatus();
        setEngine(s);
        if (s.status !== "setup_error") break;
        await new Promise((r) => setTimeout(r, 250));
      }
    } finally {
      setRetrying(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-m-bg">
      <div className="flex w-full max-w-md flex-col items-center px-8 text-center">
        <MihonLogo className="size-20 text-m-primary" />
        <h1 className="mt-6 text-xl font-semibold text-m-text">{tx.title}</h1>
        <p className="mt-2 text-sm text-m-muted">{tx.subtitle}</p>

        {failed ? (
          <div className="mt-8 w-full rounded-2xl bg-m-high p-5">
            <div className="flex items-center justify-center gap-2 font-medium text-m-error">
              <AlertCircle className="size-5" />
              {tx.failed}
            </div>
            {engine.message && <p className="mt-2 select-text break-words text-xs text-m-muted">{engine.message}</p>}
            <p className="mt-3 text-sm text-m-muted">{tx.hint}</p>
            <button
              onClick={() => void retry()}
              className="mt-4 inline-flex items-center gap-2 rounded-full bg-m-primary px-5 py-2 text-sm font-medium text-m-on-primary transition hover:opacity-90"
            >
              <RotateCw className="size-4" />
              {tx.retry}
            </button>
          </div>
        ) : (
          <div className="mt-8 w-full">
            <div className="flex items-center justify-between text-sm text-m-text">
              <span className="flex items-center gap-2">
                <Loader2 className="size-4 animate-spin text-m-primary" />
                {label}
              </span>
              <span className="tabular-nums text-m-primary">{pct}%</span>
            </div>
            <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-m-high">
              <div
                className="h-full rounded-full bg-m-primary transition-[width] duration-300"
                style={{ width: `${pct}%` }}
              />
            </div>
            {stage === "download" && engine.totalBytes ? (
              <p className="mt-2 text-xs tabular-nums text-m-muted" dir="ltr">
                {mb(engine.doneBytes ?? 0)} / {mb(engine.totalBytes)} MB
              </p>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
}
