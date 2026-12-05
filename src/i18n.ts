import { MIHON_STRINGS, type MKey, type MPKey } from "./i18n.mihon.generated";
import type { Language } from "./types/manga";

export type { MKey, MPKey };

const en = {
  trackingSynced: "Tracker progress updated",
  downloadQueued: "Added to download queue",
  trackingUnsupported: "Tracking is available for entries from Suwayomi sources (installed extensions). Local and MangaDex entries can't be tracked.",
  waitingForBrowser: "Finish logging in in your browser. This window updates when it's done.",
  pasteCallbackHint: "If the browser couldn't return to the app, paste the address it ended on:",
  pasteCallback: "Paste callback URL",
  suwayomiOffline: "Suwayomi-Server is not reachable. Trackers are provided by it.",
  copiedToClipboard: "Copied to clipboard",
  noWebUrl: "This entry has no web page",
  backupCreated: "Backup created",
  backupRestored: "Backup restored",
  databaseCleared: "Entries removed",
  serverSection: "Suwayomi-Server",
  themeDarkTeal: "Dark Teal",
  // Primary Navigation (Mihon official strings)
  library: "Library",
  updates: "Updates",
  history: "History",
  browse: "Browse",
  more: "More",

  // Library
  importFolder: "Import Local Folder",
  importing: "Importing…",
  search: "Search",
  searchLibrary: "Search library…",
  all: "All",
  newCategory: "New category",
  addCategory: "Add",
  emptyLibrary: "Your library is empty",
  emptyLibraryHint: "Import a folder with manga chapters (folders, .cbz or .zip) or browse online sources.",
  noResults: "No results found",
  unread: "unread",
  filter: "Filter",
  sort: "Sort",
  unreadOnly: "Unread",
  sortAlpha: "Alphabetically",
  sortUnread: "Unread count",
  sortAdded: "Date added",
  refreshLibrary: "Update library",
  openRandom: "Open random entry",

  // Manga Detail & Reader
  startReading: "Start reading",
  continueReading: "Continue reading",
  chapters: "Chapters",
  chapter: "Chapter",
  noChapters: "No chapters",
  addToLibrary: "Add to library",
  inLibrary: "In library",
  categories: "Categories",
  editCategories: "Edit categories",
  back: "Back",
  page: "Page",
  webtoon: "Webtoon",
  rtl: "RTL",
  ltr: "LTR",
  fitWidth: "Fit width",
  fitHeight: "Fit height",
  fitOriginal: "Original",
  fullscreen: "Fullscreen",
  prevChapter: "Previous chapter",
  nextChapter: "Next chapter",
  loading: "Loading…",
  shortcuts: "Shortcuts: ← → navigate · Space next · F fullscreen · H toggle controls · Esc close",
  status0: "Unknown",
  status1: "Ongoing",
  status2: "Completed",
  status3: "Licensed",
  status4: "Publishing finished",
  status5: "Cancelled",
  status6: "On hiatus",
  bookmark: "Bookmark",
  markRead: "Mark as read",
  markUnread: "Mark as unread",

  // Updates
  noUpdates: "No recent updates",
  lastUpdatedPrefix: "Library last updated:",
  never: "Never",
  justNow: "Just now",
  minutesAgo: "m ago",
  hoursAgo: "h ago",
  daysAgo: "d ago",
  today: "Today",
  yesterday: "Yesterday",
  downloadAll: "Download all",
  groupByDate: "Group by date",

  // History
  noHistory: "Nothing read recently",
  clearHistory: "Clear history",
  clearHistoryConfirm: "Are you sure? All history will be lost.",
  cancel: "Cancel",
  confirm: "OK",
  delete: "Delete",

  // Browse (Sources, Extensions, Migrate)
  sources: "Sources",
  extensions: "Extensions",
  migrate: "Migrate",
  localSource: "Local source",
  pinned: "Pinned",
  hasResults: "Has results",
  latest: "Latest",
  popular: "Popular",
  globalSearch: "Global search",
  sourcesFilter: "Sources filter",
  installed: "Installed",
  mixed: "Mixed",
  nsfw18: "18+",
  extensionStores: "Extension stores",
  addExtensionStore: "Add extension store",
  storeIndexUrl: "Store index URL",
  storeIndexHint: "Paste a Mihon index.pb or legacy index.min.json repository URL (e.g. Keiyoushi).",
  noExtensionStores: "No extension stores added",
  add: "Add",
  copiedUrl: "Copied URL to clipboard",
  selectSourceMigrate: "Select a source to migrate from",
  noMigrateSources: "No sources in library to migrate",
  suwayomiRequired: "Connect a local Suwayomi-Server in Settings → Browse to install and run .apk extensions.",
  suwayomiConnected: "Suwayomi-Server connected",
  suwayomiDisconnected: "Suwayomi-Server disconnected",
  uninstall: "Uninstall",
  install: "Install",
  update: "Update",

  // More & Sub-screens
  downloadedOnly: "Downloaded only",
  downloadedOnlySummary: "Filters all entries in your library",
  incognitoMode: "Incognito mode",
  incognitoModeSummary: "Pauses reading history",
  downloadQueue: "Download queue",
  noDownloads: "No downloads",
  clearQueue: "Clear queue",
  emptyCategoriesHint: "You have no categories. Tap the plus button to create one for organizing your library.",
  rename: "Rename",
  statistics: "Statistics",
  dataAndStorage: "Data and storage",
  settings: "Settings",
  supportUs: "Support Us",
  about: "About",
  help: "Help",

  // Settings categories (exact Mihon strings)
  prefAppearance: "Appearance",
  prefAppearanceSummary: "Theme, date & time format",
  prefLibrary: "Library",
  prefLibrarySummary: "Categories, global update, chapter swipe",
  prefReader: "Reader",
  prefReaderSummary: "Reading mode, display, navigation",
  prefDownloads: "Downloads",
  prefDownloadsSummary: "Automatic download, download ahead",
  prefTracking: "Tracking",
  prefTrackingSummary: "One-way progress sync, enhanced sync",
  prefBrowse: "Browse",
  prefBrowseSummary: "Sources, extensions, global search",
  prefBackupSummary: "Manual & automatic backups, storage space",
  prefSecurity: "Security and privacy",
  prefSecuritySummary: "App lock, secure screen",
  prefAdvanced: "Advanced",
  prefAdvancedSummary: "Dump crash logs, battery optimizations",

  // Settings details
  language: "Language",
  readerMode: "Default reader mode",
  fitMode: "Default fit mode",
  suwayomiServerUrl: "Suwayomi-Server URL",
  testConnection: "Test connection",
  save: "Save",
  clearImageCache: "Clear image cache",
  cacheCleared: "Image cache cleared",
  inLibraryTotal: "In library",
  chaptersRead: "Chapters read",
  chaptersUnread: "Chapters unread",
  totalReadTime: "Read duration",
  localManga: "Local entries",
} as const;

export type TKey = keyof typeof en;

const ar: Record<TKey, string> = {
  trackingSynced: "تم تحديث التقدم في المتتبعات",
  downloadQueued: "أضيفت إلى قائمة التنزيل",
  trackingUnsupported: "التتبع متاح للعناصر من مصادر Suwayomi (الامتدادات المثبتة). لا يمكن تتبع العناصر المحلية وعناصر MangaDex.",
  waitingForBrowser: "أكمل تسجيل الدخول في المتصفح. ستتحدث هذه النافذة عند الانتهاء.",
  pasteCallbackHint: "إذا لم يستطع المتصفح العودة إلى التطبيق، الصق العنوان الذي انتهى إليه:",
  pasteCallback: "لصق رابط العودة",
  suwayomiOffline: "تعذر الوصول إلى Suwayomi-Server، وهو الذي يوفر المتتبعات.",
  copiedToClipboard: "تم النسخ",
  noWebUrl: "لا توجد صفحة ويب لهذا العنصر",
  backupCreated: "تم إنشاء النسخة الاحتياطية",
  backupRestored: "تمت استعادة النسخة الاحتياطية",
  databaseCleared: "تمت إزالة العناصر",
  serverSection: "Suwayomi-Server",
  themeDarkTeal: "الأزرق المخضر الداكن",
  // Primary Navigation (Mihon official Arabic strings)
  library: "المكتبة",
  updates: "التحديثات",
  history: "السجل",
  browse: "تصفَّح",
  more: "المزيد",

  // Library
  importFolder: "استيراد مجلد محلي",
  importing: "جارٍ الاستيراد…",
  search: "بحث",
  searchLibrary: "ابحث في المكتبة…",
  all: "الكل",
  newCategory: "فئة جديدة",
  addCategory: "إضافة",
  emptyLibrary: "مكتبتك فارغة",
  emptyLibraryHint: "استورد مجلداً يحتوي على فصول مانجا (مجلدات أو .cbz أو .zip) أو تصفح المصادر.",
  noResults: "لا توجد نتائج",
  unread: "غير مقروء",
  filter: "فرز بحسب",
  sort: "ترتيب",
  unreadOnly: "غير مقروء فقط",
  sortAlpha: "أبجدياً",
  sortUnread: "عدد غير المقروء",
  sortAdded: "تاريخ الإضافة",
  refreshLibrary: "تحديث المكتبة",
  openRandom: "فتح عمل عشوائي",

  // Manga Detail & Reader
  startReading: "ابدأ القراءة",
  continueReading: "تابع القراءة",
  chapters: "الفصول",
  chapter: "الفصل",
  noChapters: "لا توجد فصول",
  addToLibrary: "إضافة إلى المكتبة",
  inLibrary: "في المكتبة",
  categories: "الفئات",
  editCategories: "تعديل الفئات",
  back: "رجوع",
  page: "صفحة",
  webtoon: "ويبتون",
  rtl: "يمين←يسار",
  ltr: "يسار←يمين",
  fitWidth: "ملاءمة العرض",
  fitHeight: "ملاءمة الارتفاع",
  fitOriginal: "الحجم الأصلي",
  fullscreen: "ملء الشاشة",
  prevChapter: "الفصل السابق",
  nextChapter: "الفصل التالي",
  loading: "جارٍ التحميل…",
  shortcuts: "الاختصارات: ← → تنقل · مسافة التالي · F ملء الشاشة · H إظهار/إخفاء · Esc إغلاق",
  status0: "غير معروف",
  status1: "مستمر",
  status2: "مكتمل",
  status3: "مرخّص",
  status4: "انتهى النشر",
  status5: "ملغى",
  status6: "متوقف مؤقتاً",
  bookmark: "علامة",
  markRead: "تعيين كمقروء",
  markUnread: "تعيين كغير مقروء",

  // Updates
  noUpdates: "لا توجد تحديثات حديثة",
  lastUpdatedPrefix: "آخر تحديث للمكتبة:",
  never: "أبداً",
  justNow: "الآن",
  minutesAgo: "د مضت",
  hoursAgo: "س مضت",
  daysAgo: "ي مضت",
  today: "اليوم",
  yesterday: "أمس",
  downloadAll: "تنزيل الكل",
  groupByDate: "تجميع حسب التاريخ",

  // History
  noHistory: "لم تقرأ شيئاً مؤخراً",
  clearHistory: "مسح السجل",
  clearHistoryConfirm: "أمتأكِّد؟ سوف يُحذف التاريخ.",
  cancel: "إلغاء",
  confirm: "موافق",
  delete: "حذف",

  // Browse
  sources: "المصادر",
  extensions: "الإضافات",
  migrate: "نقل",
  localSource: "مصدر محلِّي",
  pinned: "المثبتة",
  hasResults: "وُجدت نتائج",
  latest: "الأحدث",
  popular: "شائع",
  globalSearch: "بحث شامل",
  sourcesFilter: "تصفية المصادر",
  installed: "تم التثبيت",
  mixed: "مختلط",
  nsfw18: "18+",
  extensionStores: "متاجر الإضافات",
  addExtensionStore: "إضافة متجر إضافات",
  storeIndexUrl: "رابط فهرس المتجر",
  storeIndexHint: "الصق رابط مستودع Mihon بصيغة index.pb أو index.min.json (مثل Keiyoushi).",
  noExtensionStores: "لم تتم إضافة متاجر إضافات",
  add: "أضف",
  copiedUrl: "تم نسخ الرابط",
  selectSourceMigrate: "اختيار مصدر للنقل من",
  noMigrateSources: "لا توجد مصادر في المكتبة للنقل",
  suwayomiRequired: "قم بتوصيل Suwayomi-Server في الإعدادات ← تصفّح لتثبيت وتشغيل إضافات .apk.",
  suwayomiConnected: "تم الاتصال بـ Suwayomi-Server",
  suwayomiDisconnected: "Suwayomi-Server غير متصل",
  uninstall: "إلغاء التثبيت",
  install: "تثبيت",
  update: "تحديث",

  // More & Sub-screens
  downloadedOnly: "المُنزل فقط",
  downloadedOnlySummary: "تصفية جميع الإدخالات في مكتبتك",
  incognitoMode: "الوضع المخفي",
  incognitoModeSummary: "إيقاف سجل القراءة",
  downloadQueue: "قائمة التنزيلات",
  noDownloads: "لا توجد تنزيلات",
  clearQueue: "مسح القائمة",
  emptyCategoriesHint: "ليست لديك أيّة فئات، اضغط زر اﻹضافة لإنشاء واحدة لتنظيم مكتبتك.",
  rename: "إعادة تسمية",
  statistics: "إحصائيات",
  dataAndStorage: "البيانات والتخزين",
  settings: "اﻹعدادات",
  supportUs: "إدعمنا",
  about: "حول التطبيق",
  help: "المساعدة",

  // Settings categories
  prefAppearance: "المظهر",
  prefAppearanceSummary: "مظهر، التاريخ والوقت",
  prefLibrary: "المكتبة",
  prefLibrarySummary: "الفئات، التحديث الشامل، تمرير الفصول",
  prefReader: "القارئ",
  prefReaderSummary: "وضع القراءة، العرض، التنقل",
  prefDownloads: "التنزيلات",
  prefDownloadsSummary: "التحميل التلقائي، التحميل مقدما",
  prefTracking: "التتبع",
  prefTrackingSummary: "مزامنة التقدم أحادية الاتجاه، مزامنة محسّنة",
  prefBrowse: "تصفَّح",
  prefBrowseSummary: "المصادر، الامتدادات، البحث الشامل",
  prefBackupSummary: "النسخ الاحتياطي اليدوي والآلي وحيِّز التخزين",
  prefSecurity: "الأمان و الخصوصية",
  prefSecuritySummary: "قفل التطبيق، شاشة آمنة",
  prefAdvanced: "اﻹعدادات المتقدمة",
  prefAdvancedSummary: "تفريغ سجلات الأعطال وتحسينات البطارية",

  // Settings details
  language: "اللغة",
  readerMode: "وضع القراءة الافتراضي",
  fitMode: "وضع الملاءمة الافتراضي",
  suwayomiServerUrl: "رابط Suwayomi-Server",
  testConnection: "اختبار الاتصال",
  save: "حفظ",
  clearImageCache: "مسح ذاكرة الصور المؤقتة",
  cacheCleared: "تم مسح ذاكرة الصور المؤقتة",
  inLibraryTotal: "في المكتبة",
  chaptersRead: "فصول مقروءة",
  chaptersUnread: "فصول غير مقروءة",
  totalReadTime: "مدة القراءة",
  localManga: "عناصر محلية",
};

const dict: Record<Language, Record<TKey, string>> = { en, ar };

export function t(lang: Language, key: TKey): string {
  return dict[lang][key];
}

type Arg = string | number;

/** Fills Android-style placeholders: %s, %d, %1$s, %2$d, %.1f. */
function formatAndroid(template: string, args: Arg[]): string {
  let next = 0;
  return template.replace(/%(?:(\d+)\$)?(\.\d+)?([sdf%])/g, (whole, pos: string | undefined, _p, kind: string) => {
    if (kind === "%") return "%";
    const v = args[pos ? Number(pos) - 1 : next++];
    return v === undefined ? whole : String(v);
  });
}

/** A Mihon string from _ref (see scripts/gen-mihon-i18n.py). */
export function mt(lang: Language, key: MKey, ...args: Arg[]): string {
  const s = (MIHON_STRINGS[lang].strings as Record<string, string>)[key] ?? (MIHON_STRINGS.en.strings as Record<string, string>)[key] ?? key;
  return formatAndroid(s, args);
}

/** A Mihon plural; the count is also the first placeholder unless other args are given. */
export function mpt(lang: Language, key: MPKey, count: number, ...args: Arg[]): string {
  const forms = ((MIHON_STRINGS[lang].plurals as Record<string, Record<string, string>>)[key] ??
    (MIHON_STRINGS.en.plurals as Record<string, Record<string, string>>)[key]) as Record<string, string> | undefined;
  if (!forms) return String(count);
  const category = new Intl.PluralRules(lang).select(count);
  const template = forms[category] ?? forms.other ?? forms.one ?? "";
  return formatAndroid(template, args.length ? args : [count]);
}
