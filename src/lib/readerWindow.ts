// The pop-out reader: a second app window (label "reader") that shows only the reader and tells
// the main window when reading changed something, so Library, History and Manga Details refresh.
import { emitTo } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";

export const READER_WINDOW = "reader";

export interface ReaderRequest {
  mangaId: number;
  chapterId: number;
  page: number;
}

/** Payload of `reader:changed`: progress, read state, bookmarks or tracking changed. */
export interface ReaderChanged {
  mangaId?: number;
  tracking?: boolean;
  /** Only the download queue changed. */
  downloads?: boolean;
}

function currentLabel(): string {
  try {
    return getCurrentWindow().label;
  } catch {
    return "main"; // plain browser (vite without Tauri)
  }
}

export const IS_POPOUT = currentLabel() === READER_WINDOW;

declare global {
  interface Window {
    __READER_REQUEST__?: ReaderRequest;
  }
}

/** From the pop-out: tell the main window to refresh what this entry shows. */
export function notifyMain(payload: ReaderChanged) {
  if (!IS_POPOUT) return;
  void emitTo("main", "reader:changed", payload).catch(() => {});
}

/** From the pop-out: hand the chapter back to the main window's reader. */
export function dockToMain(request: ReaderRequest) {
  return emitTo("main", "reader:dock", request).catch(() => {});
}
